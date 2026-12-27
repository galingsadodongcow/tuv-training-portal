-- Checks for 20261227100000 (W13-010). Run inside a transaction that rolls back. Synthetic values only.
begin;

do $$
declare
  ops_id uuid := (select id from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1);
  rep_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and not is_sales_supervisor order by created_at limit 1);
  sup_id uuid := (select id from academy_v2.profiles where role = 'sales' and is_active and is_sales_supervisor order by created_at limit 1);
  mgr_id uuid := (select id from academy_v2.profiles where role = 'manager' and is_active order by created_at limit 1);
  session uuid := (
    select s.id from academy_v2.sessions s
    where s.status = 'scheduled' and s.order_line_id is null
      and not exists (select 1 from academy_v2.session_pnl p where p.session_id = s.id)
      and not exists (select 1 from academy_v2.session_reservations r where r.session_id = s.id)
    order by s.session_number limit 1);
  refused boolean;
  result text;
  pnl academy_v2.session_pnl%rowtype;
  message text;
begin
  assert session is not null, 'no scheduled session without orders to test with';
  assert academy_v2_private.session_order_value(session) = 0, 'a session without orders has an order value';

  -- ---------------------------------------------------------------- before delivery: forecast only
  perform set_config('request.jwt.claims', json_build_object('sub', sup_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  result := academy_v2.confirm_session_revenue(session, 999999);
  assert result = 'draft', 'a forecast revenue changed the status: ' || result;
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  result := academy_v2.confirm_session_costs(session, 100, 200, 300, 400);
  assert result = 'draft', 'forecast figures went to sign-off before delivery: ' || result;
  reset role;
  select * into pnl from academy_v2.session_pnl where session_id = session;
  assert pnl.revenue_basis = 'forecast' and pnl.costs_basis = 'forecast', 'figures before delivery are not marked as forecast';

  perform set_config('request.jwt.claims', json_build_object('sub', mgr_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  refused := false;
  begin perform academy_v2.decide_session_pnl(session, 'sign', pnl.version); exception when check_violation then refused := true; end;
  assert refused, 'a Manager signed a PnL before delivery';
  reset role;

  -- ---------------------------------------------------------------- delivery completed
  update academy_v2.sessions set status = 'completed' where id = session;
  select * into pnl from academy_v2.session_pnl where session_id = session;
  assert pnl.status = 'draft', 'completion alone sent forecast figures to sign-off';

  -- Forecast figures do not become actual by themselves. Costs alone do not open sign-off.
  perform set_config('request.jwt.claims', json_build_object('sub', ops_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  result := academy_v2.confirm_session_costs(session, 100, 200, 300, 400);
  assert result = 'draft', 'actual costs with forecast revenue went to sign-off: ' || result;

  -- Revenue no order supports needs a stated reason.
  perform set_config('request.jwt.claims', json_build_object('sub', sup_id, 'role', 'authenticated')::text, true);
  refused := false;
  begin perform academy_v2.confirm_session_revenue(session, 999999);
  exception when check_violation then refused := true; get stacked diagnostics message = message_text; end;
  assert refused, 'revenue above the order value was confirmed without a reason';
  assert message like '%order value%', 'the refusal does not name the order value: ' || message;
  result := academy_v2.confirm_session_revenue(session, 999999, 'Direct registrations paid at the door');
  assert result = 'pending_approval', 'actual figures from both teams did not reach sign-off: ' || result;
  reset role;
  select * into pnl from academy_v2.session_pnl where session_id = session;
  assert pnl.revenue_basis = 'actual' and pnl.order_value = 0 and pnl.revenue_difference_reason is not null, 'the comparison with the order value is not stored';
  assert exists (select 1 from academy_v2.audit_events e where e.entity_id = session::text and e.action = 'pnl.revenue_confirmed'
    and e.reason = 'Direct registrations paid at the door' and (e.details->>'difference')::numeric = 999999), 'the difference is not in the audit trail';

  -- The order value moves after confirmation: the Manager does not sign figures compared with an old value.
  update academy_v2.session_pnl set order_value = 5 where session_id = session;
  perform set_config('request.jwt.claims', json_build_object('sub', mgr_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  refused := false;
  begin perform academy_v2.decide_session_pnl(session, 'sign', pnl.version); exception when check_violation then refused := true; end;
  assert refused, 'a Manager signed after the order value changed';
  reset role;
  update academy_v2.session_pnl set order_value = 0 where session_id = session;

  -- The people who confirmed do not sign. Sales and Operations do not sign.
  perform set_config('request.jwt.claims', json_build_object('sub', sup_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  refused := false;
  begin perform academy_v2.decide_session_pnl(session, 'sign', pnl.version); exception when insufficient_privilege then refused := true; end;
  assert refused, 'the Sales Supervisor signed a PnL';

  perform set_config('request.jwt.claims', json_build_object('sub', mgr_id, 'role', 'authenticated')::text, true);
  result := academy_v2.decide_session_pnl(session, 'sign', pnl.version);
  assert result = 'signed', 'the Manager could not sign a complete PnL';
  reset role;
  assert exists (select 1 from academy_v2.audit_events e where e.entity_id = session::text and e.action = 'pnl.signed'
    and (e.details->>'revenue')::numeric = 999999 and (e.details->>'order_value')::numeric = 0
    and e.details->>'revenue_confirmed_by' = sup_id::text and e.details->>'costs_confirmed_by' = ops_id::text), 'the signature does not carry its evidence';

  -- Return clears the confirmations. Revenue equal to the order value needs no reason.
  select * into pnl from academy_v2.session_pnl where session_id = session;
  perform set_config('request.jwt.claims', json_build_object('sub', mgr_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform academy_v2.decide_session_pnl(session, 'return', pnl.version, 'Revenue has no supporting order');
  perform set_config('request.jwt.claims', json_build_object('sub', sup_id, 'role', 'authenticated')::text, true);
  result := academy_v2.confirm_session_revenue(session, 0);
  assert result = 'returned', 'revenue equal to the order value was refused or changed the status: ' || result;
  reset role;
  select * into pnl from academy_v2.session_pnl where session_id = session;
  assert pnl.costs_basis is null and pnl.revenue_basis = 'actual' and pnl.revenue_difference_reason is null, 'a return did not clear the earlier confirmations';

  -- ---------------------------------------------------------------- who reads the order value
  perform set_config('request.jwt.claims', json_build_object('sub', rep_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  refused := false;
  begin perform academy_v2.session_order_value(session); exception when insufficient_privilege then refused := true; end;
  assert refused, 'a Sales representative read the PnL order value';
  perform set_config('request.jwt.claims', json_build_object('sub', mgr_id, 'role', 'authenticated')::text, true);
  assert academy_v2.session_order_value(session) = 0, 'the Manager does not read the order value';
  reset role;

  raise notice '0014 pnl sign-off conditions: all checks passed';
end;
$$;

rollback;
