-- Checks for 20261227200000: the search over the whole portal. Run inside a transaction that rolls back.
begin;

do $$
declare
  person record;
  part record;
  word text;
  answer jsonb;
  wrong bigint;
  target record;
begin
  assert not has_function_privilege('anon', 'academy_v2.global_search(text, integer)', 'execute'), 'a signed-out visitor searches';
  assert not has_function_privilege('anon', 'academy_v2_private.search_participants(text, bigint, integer)', 'execute'), 'a signed-out visitor searches participants';
  assert not (select prosecdef from pg_proc where oid = 'academy_v2.global_search(text, integer)'::regprocedure), 'the search runs with the rights of its owner';

  for person in select distinct on (role, is_sales_supervisor) id, role from academy_v2.profiles where is_active order by role, is_sales_supervisor, created_at loop
    perform set_config('request.jwt.claims', json_build_object('sub', person.id, 'role', 'authenticated')::text, true);
    set local role authenticated;
    foreach word in array array['an', 'is', 'co', '1', '2', 'ORD-1', 'Q 1', 'SES-00001', 'RFQ-1'] loop
      answer := academy_v2.global_search(word, 20)::jsonb;
      -- Every hit is a row this person reads in the table itself.
      for part in select * from (values ('customer', 'customers'), ('session', 'sessions'), ('lead', 'inquiries'), ('quotation', 'quotations'), ('order', 'orders'), ('bid', 'bid_requests'), ('campaign', 'campaigns'), ('marketing_request', 'marketing_requests')) v(kind, source) loop
        execute format('select count(*) from jsonb_array_elements($1) h where h ->> ''kind'' = %L and not exists (select 1 from academy_v2.%I t where t.id = (h ->> ''id'')::uuid)', part.kind, part.source) into wrong using answer;
        assert wrong = 0, format('%s sees a hidden %s for "%s"', person.role, part.kind, word);
      end loop;
      -- Participants: the same people as in the participant list, and no contact detail.
      select count(*) into wrong from jsonb_array_elements(answer) h where h ->> 'kind' = 'participant'
        and not exists (select 1 from academy_v2.list_participants() p where p.participant_number = (h ->> 'number')::bigint and p.session_id = (h ->> 'id')::uuid);
      assert wrong = 0, format('%s sees a hidden participant for "%s"', person.role, word);
      assert not exists (select 1 from jsonb_array_elements(answer) h where h ->> 'kind' = 'participant' and h ->> 'detail' like '%@%'), 'a participant hit shows an email address';
    end loop;
    -- Wildcards are plain characters. Too little or no text finds nothing.
    assert academy_v2.global_search('%%')::jsonb = '[]'::jsonb, 'a percent sign matches everything';
    assert academy_v2.global_search('__')::jsonb = '[]'::jsonb, 'an underscore matches everything';
    assert academy_v2.global_search('a')::jsonb = '[]'::jsonb, 'one letter searches';
    assert academy_v2.global_search(null)::jsonb = '[]'::jsonb, 'no text searches';
    reset role;
  end loop;

  -- A number with its prefix finds that one record.
  select id into person from academy_v2.profiles where role = 'administrator' and is_active limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', person.id, 'role', 'authenticated')::text, true);
  select id, session_number into target from academy_v2.sessions order by session_number limit 1;
  if target.id is not null then
    set local role authenticated;
    answer := academy_v2.global_search('ses-' || lpad(target.session_number::text, 5, '0'))::jsonb;
    reset role;
    assert jsonb_array_length(answer) = 1 and answer -> 0 ->> 'id' = target.id::text and (answer -> 0 ->> 'exact')::boolean, 'a session number does not find its session';
  end if;

  -- Nobody signed in.
  perform set_config('request.jwt.claims', '{}', true);
  set local role authenticated;
  assert academy_v2.global_search('an', 20)::jsonb = '[]'::jsonb, 'a missing sign-in finds records';
  reset role;
  raise notice '0024 global search: all checks passed';
end $$;

rollback;
