-- Wave 14A: one search over the records of the portal.
-- Additive: two functions. The search is SECURITY INVOKER, so every table answers with the rows its read policy gives
-- this person. The participants table is closed to direct reads, so a helper applies the same session rule and
-- gives back the name, number, session and status only.
-- Email addresses and phone numbers are neither searched on participants nor returned.
-- Rollback: drop function academy_v2.global_search(text, integer); drop function academy_v2_private.search_participants(text, bigint, integer);

create or replace function academy_v2_private.search_participants(p_pattern text, p_number bigint, p_limit integer)
returns table(session_id uuid, full_name text, session_number bigint, status text, participant_number bigint, updated_at timestamptz)
language sql stable security definer set search_path to '' as $$
  select s.id, p.full_name, s.session_number, p.status, p.participant_number, p.updated_at
  from academy_v2.participants p join academy_v2.sessions s on s.id = p.session_id
  where case when p_number is not null then p.participant_number = p_number else p.full_name ilike p_pattern or p.certificate_number ilike p_pattern end
    and ((select academy_v2_private.has_role(array['administrator', 'operations']::text[])) or academy_v2_private.can_view_session(s.id))
  order by p.updated_at desc limit greatest(1, least(coalesce(p_limit, 6), 20));
$$;
revoke all on function academy_v2_private.search_participants(text, bigint, integer) from public, anon;
grant execute on function academy_v2_private.search_participants(text, bigint, integer) to authenticated;

create or replace function academy_v2.global_search(p_q text, p_limit integer default 6)
returns json language plpgsql stable security invoker set search_path to '' as $$
declare
  typed text := btrim(regexp_replace(coalesce(p_q, ''), '\s+', ' ', 'g'));
  pattern text;
  prefix text;
  num bigint;
  cap integer := greatest(1, least(coalesce(p_limit, 6), 20));
  answer json;
begin
  if char_length(typed) < 2 and typed !~ '^\d$' then return '[]'::json; end if;
  typed := left(typed, 80);
  pattern := '%' || replace(replace(replace(typed, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  -- "SES-00012", "ses 12" and "12" all name record number 12. A prefix limits the search to its kind.
  if typed ~* '^(INQ|Q|ORD|SES|P|MKT|CMP|RFQ|RFP)[ -]?0*\d{1,12}$' then
    prefix := upper(substring(typed from '^[A-Za-z]+'));
    num := substring(typed from '\d+$')::bigint;
  elsif typed ~ '^\d{1,12}$' then
    num := typed::bigint;
  end if;

  select coalesce(json_agg(row_to_json(hit) order by hit.place, hit.exact desc, hit.recent desc), '[]'::json) into answer
  from (
    (select 1 as place, 'customer' as kind, c.id, c.name as title, concat_ws(' · ', 'SAP ' || c.sap_customer_number, c.email_domain) as detail, c.status, null::bigint as number, null::text as subkind,
        (lower(c.name) = lower(typed) or c.sap_customer_number = typed) as exact, c.updated_at as recent
      from academy_v2.customers c
      where prefix is null and (c.name ilike pattern or c.sap_customer_number ilike pattern or c.email_domain ilike pattern
        or exists (select 1 from academy_v2.contacts k where k.customer_id = c.id and k.is_active and k.full_name ilike pattern))
      order by exact desc, recent desc limit cap)
    union all
    (select 2, 'session', s.id, t.title, to_char(s.starts_at at time zone 'Asia/Manila', 'DD Mon YYYY'), s.status, s.session_number, null, coalesce(s.session_number = num, false), s.starts_at
      from academy_v2.sessions s join academy_v2.courses t on t.id = s.course_id
      where (num is not null and coalesce(prefix, 'SES') = 'SES' and s.session_number = num)
        or (prefix is null and num is null and (t.title ilike pattern or t.code ilike pattern) and s.starts_at >= now() - interval '1 day' and s.status <> 'cancelled')
      order by 9 desc, case when s.starts_at >= now() then s.starts_at end asc nulls last limit cap)
    union all
    (select 3, 'lead', i.id, c.name, left(i.requirement_summary, 120), i.status, i.inquiry_number, null, coalesce(i.inquiry_number = num, false), i.updated_at
      from academy_v2.inquiries i join academy_v2.customers c on c.id = i.customer_id
      where (num is not null and coalesce(prefix, 'INQ') = 'INQ' and i.inquiry_number = num)
        or (prefix is null and num is null and (c.name ilike pattern or i.requirement_summary ilike pattern))
      order by 9 desc, i.updated_at desc limit cap)
    union all
    (select 4, 'quotation', q.id, c.name, null, q.status, q.quotation_number, null, coalesce(q.quotation_number = num, false), q.updated_at
      from academy_v2.quotations q join academy_v2.customers c on c.id = q.customer_id
      where (num is not null and coalesce(prefix, 'Q') = 'Q' and q.quotation_number = num) or (prefix is null and num is null and c.name ilike pattern)
      order by 9 desc, q.updated_at desc limit cap)
    union all
    (select 5, 'order', o.id, c.name, 'Start ' || to_char(o.requested_start_date, 'DD Mon YYYY'), o.status, o.order_number, null, coalesce(o.order_number = num, false), o.updated_at
      from academy_v2.orders o join academy_v2.customers c on c.id = o.customer_id
      where (num is not null and coalesce(prefix, 'ORD') = 'ORD' and o.order_number = num) or (prefix is null and num is null and c.name ilike pattern)
      order by 9 desc, o.updated_at desc limit cap)
    union all
    (select 6, 'participant', p.session_id, p.full_name, format('SES-%s', lpad(p.session_number::text, 5, '0')), p.status, p.participant_number, null, coalesce(p.participant_number = num, false), p.updated_at
      from academy_v2_private.search_participants(pattern, num, cap) p
      where coalesce(prefix, 'P') = 'P')
    union all
    (select 7, 'bid', b.id, c.name, coalesce(b.customer_reference, left(b.scope, 120)), b.status, b.request_number, b.kind, coalesce(b.request_number = num, false), b.updated_at
      from academy_v2.bid_requests b join academy_v2.inquiries i on i.id = b.inquiry_id join academy_v2.customers c on c.id = i.customer_id
      where (num is not null and coalesce(prefix, upper(b.kind)) = upper(b.kind) and b.request_number = num)
        or (prefix is null and num is null and (c.name ilike pattern or b.customer_reference ilike pattern or b.scope ilike pattern))
      order by 9 desc, b.updated_at desc limit cap)
    union all
    (select 8, 'campaign', m.id, m.name, m.code, m.status, m.campaign_number, null, coalesce(m.campaign_number = num, false), m.updated_at
      from academy_v2.campaigns m
      where (num is not null and coalesce(prefix, 'CMP') = 'CMP' and m.campaign_number = num) or (prefix is null and num is null and (m.name ilike pattern or m.code ilike pattern))
      order by 9 desc, m.updated_at desc limit cap)
    union all
    (select 9, 'marketing_request', r.id, r.title, 'Needed ' || to_char(r.needed_by, 'DD Mon YYYY'), r.status, r.request_number, null, coalesce(r.request_number = num, false), r.updated_at
      from academy_v2.marketing_requests r
      where (num is not null and coalesce(prefix, 'MKT') = 'MKT' and r.request_number = num) or (prefix is null and num is null and r.title ilike pattern)
      order by 9 desc, r.updated_at desc limit cap)
  ) hit;
  return answer;
end;
$$;
revoke all on function academy_v2.global_search(text, integer) from public, anon;
grant execute on function academy_v2.global_search(text, integer) to authenticated;
