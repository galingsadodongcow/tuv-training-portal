-- Approval separation, checked on whole approvals. Run inside a transaction that rolls back. Synthetic values only.
-- One person gets each role combination in turn and tries every manager decision on real pending records.
-- Then the only active Administrator tries to become a Manager, and tries the same decisions after the refusal.
begin;

do $$
declare
  admin_id uuid; rep uuid; supervisor uuid; manager uuid; ops uuid; person uuid := gen_random_uuid();
  customer uuid; lead uuid; quote uuid; bid uuid; session_row uuid; certificate_session uuid;
  combination record; attempt text; refusals integer := 0; refused boolean;
begin
  select id into admin_id from academy_v2.profiles where role = 'administrator' and is_active order by created_at limit 1;
  select id into rep from academy_v2.profiles where role = 'sales' and not is_sales_supervisor and is_active order by created_at limit 1;
  select id into supervisor from academy_v2.profiles where role = 'sales' and is_sales_supervisor and is_active limit 1;
  select id into manager from academy_v2.profiles where role = 'manager' and is_active limit 1;
  select id into ops from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1;
  update academy_v2.profiles set is_active = false where role = 'administrator' and id <> admin_id;
  insert into auth.users(id, email) values (person, 'separation.rule@tuv-portal.local');
  insert into academy_v2.profiles(id, full_name, role, is_active) values (person, 'Separation Rule', 'sales', true)
    on conflict (id) do update set role = 'sales', is_active = true;

  -- Four records that wait for a manager.
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  insert into academy_v2.customers(name, created_by) values ('Separation Rule Customer', rep) returning id into customer;
  insert into academy_v2.inquiries(customer_id, owner_id, requirement_summary) values (customer, rep, 'Separation rule requirement') returning id into lead;
  insert into academy_v2.quotations(inquiry_id, customer_id, owner_id, status, discount_percent, approval_status) values (lead, customer, rep, 'draft', 0, 'not_required') returning id into quote;
  update academy_v2.quotations set approval_status = 'pending' where id = quote;
  bid := academy_v2.create_bid_request(lead, 'rfp', 'Separation rule scope', current_date + 30, null);
  perform academy_v2.save_bid_response(bid, (select version from academy_v2.bid_requests where id = bid), 'Separation rule scope', current_date + 30, null, 1000, null);
  perform academy_v2.transition_bid_request(bid, 'request_approval', (select version from academy_v2.bid_requests where id = bid), null);
  assert (select status from academy_v2.bid_requests where id = bid) = 'pending_approval', 'the tender response does not wait for approval';

  select s.id into session_row from academy_v2.sessions s
  where s.status = 'scheduled' and s.order_line_id is null
    and not exists (select 1 from academy_v2.session_pnl p where p.session_id = s.id)
    and not exists (select 1 from academy_v2.session_reservations r where r.session_id = s.id)
  order by s.session_number limit 1;
  update academy_v2.sessions set status = 'completed' where id = session_row;
  perform set_config('request.jwt.claims', json_build_object('sub', supervisor, 'role', 'authenticated')::text, true);
  perform academy_v2.confirm_session_revenue(session_row, 1000, 'Rule check figure');
  perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
  perform academy_v2.confirm_session_costs(session_row, 100, 0, 0, 0);
  assert (select status from academy_v2.session_pnl where session_id = session_row) = 'pending_approval', 'the PnL does not wait for approval';
  certificate_session := session_row;
  insert into academy_v2.session_certificate_signoffs(session_id, requested_by) values (certificate_session, ops)
    on conflict (session_id) do update set signed_at = null, signed_by = null;

  for combination in select * from (values
    ('administrator', false, false), ('administrator', false, true), ('operations', false, false), ('operations', false, true),
    ('sales', false, false), ('sales', false, true), ('sales', true, false), ('sales', true, true), ('auditor', false, false)
  ) c(role, supervisor, marketing) loop
    perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    update academy_v2.profiles set is_sales_supervisor = false, is_marketing = false where id = person;
    update academy_v2.profiles set role = combination.role, is_sales_supervisor = combination.supervisor, is_marketing = combination.marketing where id = person;
    foreach attempt in array array['discount', 'tender', 'pnl', 'certificate', 'own role'] loop
      perform set_config('request.jwt.claims', json_build_object('sub', person, 'role', 'authenticated')::text, true);
      set local role authenticated;
      refused := false;
      begin
        if attempt = 'discount' then perform academy_v2.transition_quotation(quote, 'approve', null);
        elsif attempt = 'tender' then perform academy_v2.transition_bid_request(bid, 'approve', 3, null);
        elsif attempt = 'pnl' then perform academy_v2.decide_session_pnl(session_row, 'sign', 1);
        elsif attempt = 'certificate' then perform academy_v2.sign_certificates(certificate_session);
        else
          update academy_v2.profiles set role = 'manager' where id = person;
          if not found then raise insufficient_privilege; end if;
        end if;
      exception when insufficient_privilege or no_data_found then refused := true; end;
      reset role;
      assert refused, format('%s%s%s: the step "%s" was not refused for the role', combination.role, case when combination.supervisor then ' supervisor' else '' end, case when combination.marketing then ' with Marketing' else '' end, attempt);
      refusals := refusals + 1;
    end loop;
  end loop;
  assert refusals = 45, format('%s of 45 attempts ran', refusals);

  -- The only active Administrator, after a refused promotion to Manager.
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  update academy_v2.profiles set role = 'sales', is_marketing = false, is_sales_supervisor = false where id = person;
  assert (select count(*) from academy_v2.profiles where role = 'administrator' and is_active) = 1, 'the scenario needs exactly one Administrator';
  set local role authenticated;
  refused := false;
  begin update academy_v2.profiles set role = 'manager' where id = admin_id; exception when insufficient_privilege then refused := true; end;
  assert refused, 'the only Administrator became a Manager';
  refused := false;
  begin perform academy_v2.transition_quotation(quote, 'approve', null); exception when insufficient_privilege then refused := true; end;
  assert refused, 'the Administrator approved a discount after the refused change';
  refused := false;
  begin perform academy_v2.decide_session_pnl(session_row, 'sign', (select version from academy_v2.session_pnl where session_id = session_row)); exception when insufficient_privilege then refused := true; end;
  assert refused, 'the Administrator signed a PnL after the refused change';
  reset role;

  -- Nothing moved, and the Manager still decides.
  assert (select approval_status from academy_v2.quotations where id = quote) = 'pending', 'a refused attempt changed the quotation';
  assert (select status from academy_v2.bid_requests where id = bid) = 'pending_approval', 'a refused attempt changed the tender response';
  assert (select status from academy_v2.session_pnl where session_id = session_row) = 'pending_approval', 'a refused attempt changed the PnL';
  assert (select signed_at is null from academy_v2.session_certificate_signoffs where session_id = certificate_session), 'a refused attempt signed certificates';
  perform set_config('request.jwt.claims', json_build_object('sub', manager, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform academy_v2.transition_bid_request(bid, 'approve', (select version from academy_v2.bid_requests where id = bid), null);
  perform academy_v2.decide_session_pnl(session_row, 'sign', (select version from academy_v2.session_pnl where session_id = session_row));
  reset role;
  assert (select status from academy_v2.session_pnl where session_id = session_row) <> 'pending_approval', 'the Manager could not sign the PnL';
  raise notice '0027 role separation: all checks passed';
end $$;

rollback;
