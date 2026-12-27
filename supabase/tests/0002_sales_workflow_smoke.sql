-- Lead and handoff reading rules. Run inside a transaction that rolls back. Synthetic values only.
-- Rule of 26 Dec 2026: a taken lead stays visible to every internal role with the name of its owner.
-- Only the owner, the Sales Supervisor and the Administrator change it.
begin;

do $$
declare
  owner_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_sales_supervisor order by created_at limit 1);
  supervisor_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and is_sales_supervisor order by created_at limit 1);
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  mgr_id uuid := (select id from academy_v2.profiles where role = 'manager' and is_active order by created_at limit 1);
  other_id uuid := gen_random_uuid();
  lead uuid;
  reader uuid;
  total integer;
  seen integer;
  changed integer;
begin
  assert owner_id is not null and supervisor_id is not null and ops_id is not null and mgr_id is not null, 'a role account is missing';
  select id into lead from academy_v2.inquiries order by created_at limit 1;
  update academy_v2.inquiries set owner_id = supervisor_id where id = lead;
  select count(*) into total from academy_v2.inquiries;
  assert total > 0, 'the sample data holds no lead';

  foreach reader in array array[owner_id, supervisor_id, ops_id, mgr_id] loop
    perform set_config('request.jwt.claims', jsonb_build_object('sub', reader, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into seen from academy_v2.inquiries;
    reset role;
    assert seen = total, format('an internal role reads %s of %s leads', seen, total);
  end loop;

  -- Reading is not changing: a rep who does not own the lead, Operations and a Manager change nothing.
  foreach reader in array array[owner_id, ops_id, mgr_id] loop
    perform set_config('request.jwt.claims', jsonb_build_object('sub', reader, 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin
      update academy_v2.inquiries set requirement_summary = 'W13E changed by a reader' where id = lead;
      get diagnostics changed = row_count;
    exception when insufficient_privilege then changed := 0;
    end;
    reset role;
    assert changed = 0, 'a reader changed a lead of a colleague';
  end loop;

  -- An account without a profile reads nothing.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', other_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into seen from academy_v2.inquiries;
  reset role;
  assert seen = 0, 'an account without a profile reads leads';

  -- Operations reads an order from the handoff on, not before.
  select count(*) into total from academy_v2.orders
  where status in ('pending_operations', 'with_operations', 'fulfillment', 'completed') or (status = 'returned' and handoff_sent_at is not null);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into seen from academy_v2.orders;
  reset role;
  assert seen = total, format('Operations reads %s orders, %s are handed over', seen, total);
end;
$$;

do $$
begin
  if has_function_privilege('anon', 'academy_v2.transition_order(uuid,text,text)', 'execute') then
    raise exception 'Anonymous role can execute order transitions';
  end if;
  if not has_function_privilege('authenticated', 'academy_v2.transition_order(uuid,text,text)', 'execute') then
    raise exception 'Authenticated role cannot reach the protected transition wrapper';
  end if;
end;
$$;

\echo 'Sales workflow security smoke tests passed'
rollback;
