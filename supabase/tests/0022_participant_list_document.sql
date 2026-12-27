-- Checks for 20261227180000: the participant list and the sales lists in one answer. Run inside a transaction that rolls back. Reads only.
begin;

do $$
declare
  person record;
  part record;
  in_table bigint;
  as_rows jsonb;
  as_document jsonb;
begin
  assert not has_function_privilege('anon', 'academy_v2.participant_list_document()', 'execute'), 'a signed-out visitor reads the participant document';
  assert not has_function_privilege('anon', 'academy_v2.commercial_list(text)', 'execute'), 'a signed-out visitor reads a sales list';
  -- One person per role: the document holds the same rows, in the same order, with the same hidden contact details.
  for person in select distinct on (role, is_sales_supervisor) id, role from academy_v2.profiles where is_active order by role, is_sales_supervisor, created_at loop
    perform set_config('request.jwt.claims', json_build_object('sub', person.id, 'role', 'authenticated')::text, true);
    select coalesce(jsonb_agg(to_jsonb(p) order by p.participant_number), '[]'::jsonb) into as_rows from academy_v2.list_participants() p;
    as_document := academy_v2.participant_list_document()::jsonb;
    assert as_document = as_rows, format('the document differs from the list for %s', person.role);
    -- The sales lists: as this role sees the tables under row security, no row more and no row less.
    set local role authenticated;
    for part in select * from (values ('customers', 'customers'), ('inquiries', 'inquiries'), ('quotations', 'quotations'), ('quotationLines', 'quotation_lines'), ('orders', 'orders'), ('orderLines', 'order_lines')) v(name, source) loop
      execute format('select count(*) from academy_v2.%I', part.source) into in_table;
      assert json_array_length(academy_v2.commercial_list(part.name)) = in_table, format('%s differs from its table for %s', part.name, person.role);
      execute format('select count(*) from academy_v2.%I t where not exists (select 1 from json_array_elements(academy_v2.commercial_list(%L)) l where (l.value ->> ''id'')::uuid = t.id)', part.source, part.name) into in_table;
      assert in_table = 0, format('%s misses a row for %s', part.name, person.role);
    end loop;
    assert academy_v2.commercial_list('profiles') is null, 'an unknown list name gives rows';
    reset role;
  end loop;
  -- Nobody signed in: an empty list, not a null.
  perform set_config('request.jwt.claims', '{}', true);
  assert academy_v2.participant_list_document()::jsonb = '[]'::jsonb, 'a missing sign-in does not give an empty list';
  raise notice '0022 participant list document: all checks passed';
end $$;

rollback;
