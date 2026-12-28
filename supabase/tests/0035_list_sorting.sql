-- Checks for 20261228140000. Run inside a transaction that rolls back. Synthetic values only.
begin;

do $$
declare
  admin_id uuid := (select id from academy_v2.profiles where role = 'administrator' and is_active order by created_at limit 1);
  day date := (now() at time zone 'Asia/Manila')::date;
  lead uuid[];
  shown jsonb;
  usual jsonb;
  expected jsonb;
begin
  assert admin_id is not null, 'the sample data holds no administrator';
  select array_agg(id order by inquiry_number) into lead from (select id, inquiry_number from academy_v2.inquiries order by inquiry_number limit 3) i;
  assert array_length(lead, 1) = 3, 'the sample data holds fewer than three leads';
  -- An overdue open lead, one for next week, and a won lead with an older date than both.
  update academy_v2.inquiries set follow_up_on = null;
  update academy_v2.inquiries set status = 'new', follow_up_on = day + 7 where id = lead[1];
  update academy_v2.inquiries set status = 'new', follow_up_on = day - 3 where id = lead[2];
  update academy_v2.inquiries set status = 'won', follow_up_on = day - 90 where id = lead[3];
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);

  -- 1. Leads: overdue first, then the next date. A won lead is not urgent, and no row is lost.
  shown := academy_v2.lead_list('', 'all', 'all', 'priority', 'asc', 200, 0);
  usual := academy_v2.lead_list('', 'all', 'all', 'lead', 'desc', 200, 0);
  assert shown #>> '{rows,0,id}' = lead[2]::text and shown #>> '{rows,1,id}' = lead[1]::text, 'the overdue lead is not first';
  assert shown -> 'total' = usual -> 'total' and shown -> 'counts' = usual -> 'counts', 'the order changed the counts of the leads';
  assert jsonb_array_length(shown -> 'rows') = jsonb_array_length(usual -> 'rows'), 'the order changed the rows of the leads';

  -- 2. Quotations: the open one that ends soonest first, closed ones behind every dated open one.
  shown := academy_v2.quotation_list('', 'all', 'priority', 'asc', 200, 0);
  select coalesce(jsonb_agg(q.id order by q.urgent asc nulls last, q.quotation_number desc), '[]'::jsonb) into expected
  from (select id, quotation_number, case when status in ('draft', 'sent') then valid_until end as urgent from academy_v2.quotations order by urgent asc nulls last, quotation_number desc limit 200) q;
  assert (select coalesce(jsonb_agg(r.value -> 'id' order by r.ordinality), '[]'::jsonb) from jsonb_array_elements(shown -> 'rows') with ordinality r) = expected, 'the quotations are not in the order of their end date';

  -- 3. Orders: the active one that starts soonest first.
  shown := academy_v2.order_list('', 'all', 'priority', 'asc', 200, 0);
  select coalesce(jsonb_agg(o.id order by o.urgent asc nulls last, o.order_number desc), '[]'::jsonb) into expected
  from (select id, order_number, case when status not in ('completed', 'cancelled') then requested_start_date end as urgent from academy_v2.orders order by urgent asc nulls last, order_number desc limit 200) o;
  assert (select coalesce(jsonb_agg(r.value -> 'id' order by r.ordinality), '[]'::jsonb) from jsonb_array_elements(shown -> 'rows') with ordinality r) = expected, 'the orders are not in the order of their requested start';

  -- 4. Customers: newest and oldest first. An unknown order still falls back to the name.
  insert into academy_v2.customers(name, created_by, created_at) values ('Aaa Sorting Oldest', admin_id, now() - interval '30 years'), ('Zzz Sorting Newest', admin_id, now() + interval '1 day');
  assert academy_v2.customer_directory('', '', '', false, 'created', 'desc', 1, 0) #>> '{rows,0,name}' = 'Zzz Sorting Newest', 'the newest customer is not first';
  assert academy_v2.customer_directory('', '', '', false, 'created', 'asc', 1, 0) #>> '{rows,0,name}' = 'Aaa Sorting Oldest', 'the oldest customer is not first';
  assert academy_v2.customer_directory('', '', '', false, 'nonsense', 'asc', 200, 0) -> 'rows' = academy_v2.customer_directory('', '', '', false, 'customer', 'asc', 200, 0) -> 'rows', 'an unknown order does not fall back to the name';

  -- 5. Participants: by registration, in both directions.
  for direction in 0..1 loop
    shown := academy_v2.participant_list('', '', 'registered', case direction when 0 then 'desc' else 'asc' end, 200, 0);
    assert not exists (
      select 1 from (select (r.value ->> 'participant_number')::bigint as number, lag((r.value ->> 'participant_number')::bigint) over (order by r.ordinality) as before from jsonb_array_elements(shown -> 'rows') with ordinality r) n
      where n.before is not null and case direction when 0 then n.before < n.number else n.before > n.number end), 'the participants are not in the order of their registration';
  end loop;
end;
$$;

-- 6. Access stays as it was: signed-in people only, with their own rights.
do $$
begin
  assert (select bool_and(not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute') and not p.prosecdef)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'academy_v2' and p.proname in ('lead_list', 'quotation_list', 'order_list', 'customer_directory', 'participant_list')), 'the access to a list function changed';
end;
$$;

rollback;
