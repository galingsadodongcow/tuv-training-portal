-- Wave 13D: read the participant list and the sales lists in one answer each.
--
-- Before: the app read list_participants in pages of 1,000 rows, and the database worked out the
-- whole list again for every page. At 10,000 participants the work ran 11 times.
-- Now: one call returns the same rows, in the same order, as one JSON value.
--
-- The same holds for quotations, orders and their lines: the row access rules ran again for every page.
--
-- Additive. Both functions run with the rights of the person who asks. participant_list_document reads
-- through list_participants and commercial_list reads the tables under row security, so no rule moves.
-- Rollback: drop function academy_v2.participant_list_document(); drop function academy_v2.commercial_list(text);
-- The app then reads in pages again.

create or replace function academy_v2.participant_list_document()
returns json
language sql stable security invoker set search_path = ''
as $$
  select coalesce(json_agg(row_to_json(p) order by p.participant_number), '[]'::json)
  from academy_v2.list_participants() p;
$$;

revoke all on function academy_v2.participant_list_document() from public, anon;
grant execute on function academy_v2.participant_list_document() to authenticated;

-- One list of the commercial workspace, by name. An unknown name gives null.
create or replace function academy_v2.commercial_list(p_part text)
returns json
language sql stable security invoker set search_path = ''
as $$
  select case p_part
    when 'customers' then (select coalesce(json_agg(row_to_json(x) order by x.name, x.id), '[]'::json) from (
      select id, name, email_domain, industry, address, sap_customer_number, status from academy_v2.customers) x)
    when 'inquiries' then (select coalesce(json_agg(row_to_json(x) order by x.created_at desc, x.id), '[]'::json) from (
      select id, inquiry_number, customer_id, contact_id, course_id, owner_id, channel, status, requirement_summary, participant_estimate, next_action, follow_up_on, created_at from academy_v2.inquiries) x)
    when 'quotations' then (select coalesce(json_agg(row_to_json(x) order by x.created_at desc, x.id), '[]'::json) from (
      select id, quotation_number, inquiry_id, customer_id, contact_id, owner_id, status, discount_percent, approval_status, approved_by, approved_at, issued_at, valid_until, created_at, effective_discount_percent, approval_basis, complimentary_reason from academy_v2.quotations) x)
    when 'quotationLines' then (select coalesce(json_agg(row_to_json(x) order by x.id), '[]'::json) from (
      select id, quotation_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent, session_id, list_price from academy_v2.quotation_lines) x)
    when 'orders' then (select coalesce(json_agg(row_to_json(x) order by x.created_at desc, x.id), '[]'::json) from (
      select id, order_number, quotation_id, inquiry_id, customer_id, contact_id, sales_owner_id, operations_owner_id, operations_target_id, status, requested_start_date, delivery_notes, operations_note, handoff_sent_at, reviewed_at, created_at from academy_v2.orders) x)
    when 'orderLines' then (select coalesce(json_agg(row_to_json(x) order by x.id), '[]'::json) from (
      select id, order_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent, session_id from academy_v2.order_lines) x)
  end;
$$;

revoke all on function academy_v2.commercial_list(text) from public, anon;
grant execute on function academy_v2.commercial_list(text) to authenticated;
