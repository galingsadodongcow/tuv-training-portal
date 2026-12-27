-- Checks for 20261227220000: notification center. Run inside a transaction that rolls back.
begin;

do $$
declare
  admin_id uuid; rep uuid; supervisor uuid; manager uuid; ops uuid; colleague uuid := gen_random_uuid();
  today date := (now() at time zone 'Asia/Manila')::date;
  customer uuid; lead uuid; quote uuid; item uuid; session_row uuid;
  amount integer; message text; line academy_v2.notifications%rowtype;
begin
  select id into admin_id from academy_v2.profiles where role = 'administrator' and is_active order by created_at limit 1;
  select id into rep from academy_v2.profiles where role = 'sales' and not is_sales_supervisor and is_active order by created_at limit 1;
  select id into supervisor from academy_v2.profiles where role = 'sales' and is_sales_supervisor and is_active limit 1;
  select id into manager from academy_v2.profiles where role = 'manager' and is_active limit 1;
  select id into ops from academy_v2.profiles where role = 'operations' and is_active order by created_at limit 1;
  insert into auth.users(id, email) values (colleague, 'notice.rule@tuv-portal.local');
  insert into academy_v2.profiles(id, full_name, role, is_active) values (colleague, 'Notice Rule', 'sales', true)
    on conflict (id) do update set role = 'sales', is_active = true, is_sales_supervisor = false;
  delete from academy_v2.notifications;
  delete from academy_v2.email_outbox;
  delete from academy_v2.notification_preferences;

  -- Access.
  assert not has_table_privilege('authenticated', 'academy_v2.notifications', 'insert, update, delete'), 'a person writes notifications directly';
  assert not has_table_privilege('anon', 'academy_v2.notifications', 'select'), 'a signed-out visitor reads notifications';
  assert not has_function_privilege('authenticated', 'academy_v2_private.notify(uuid[], text, text, text, text, text, text)', 'execute'), 'a person writes to a colleague';
  assert not has_function_privilege('anon', 'academy_v2.my_notification_count()', 'execute'), 'a signed-out visitor counts notifications';
  -- No mail leaves: the outbox knows one status.
  message := null;
  begin insert into academy_v2.email_outbox(recipient_id, mode, subject, body, status) values (rep, 'each', 's', 'b', 'sent'); exception when check_violation then message := sqlerrm; end;
  assert message is not null, 'the outbox takes a mail that is not held';

  -- A lead: assigned by the supervisor. The owner hears it, the supervisor does not.
  perform set_config('request.jwt.claims', json_build_object('sub', supervisor, 'role', 'authenticated')::text, true);
  insert into academy_v2.customers(name, created_by) values ('Notice Rule Customer', supervisor) returning id into customer;
  insert into academy_v2.inquiries(customer_id, owner_id, requirement_summary) values (customer, null, 'Notice rule requirement') returning id into lead;
  assert not exists (select 1 from academy_v2.notifications), 'an unassigned lead writes a notification';
  update academy_v2.inquiries set owner_id = rep where id = lead;
  assert (select count(*) from academy_v2.notifications where recipient_id = rep and kind = 'assignment') = 1, 'the new owner hears nothing';
  assert not exists (select 1 from academy_v2.notifications where recipient_id = supervisor), 'the person who acted gets a line';

  -- The same event twice stays one line, unread again.
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  perform academy_v2.mark_notifications_read((select id from academy_v2.notifications where recipient_id = rep));
  perform set_config('request.jwt.claims', json_build_object('sub', supervisor, 'role', 'authenticated')::text, true);
  perform academy_v2_private.notify(array[rep], 'assignment', 'again', null, '/leads/x', 'lead-owner:' || lead, 'sales');
  assert (select count(*) from academy_v2.notifications where recipient_id = rep and closed_at is null) = 1, 'a repeated event adds a second line';
  assert (select read_at is null from academy_v2.notifications where recipient_id = rep and closed_at is null), 'a repeated event stays read';

  -- A discount: every manager hears it, a decision closes the line for all, the owner hears the decision.
  insert into academy_v2.quotations(inquiry_id, customer_id, owner_id, status, discount_percent, approval_status) values (lead, customer, rep, 'draft', 0, 'not_required') returning id into quote;
  update academy_v2.quotations set approval_status = 'pending' where id = quote;
  assert (select count(*) from academy_v2.notifications where kind = 'approval' and closed_at is null) = (select count(*) from academy_v2.profiles where role = 'manager' and is_active), 'a manager misses an approval';
  assert not exists (select 1 from academy_v2.notifications n join academy_v2.profiles p on p.id = n.recipient_id where n.kind = 'approval' and p.role <> 'manager'), 'another role gets an approval';
  perform set_config('request.jwt.claims', json_build_object('sub', manager, 'role', 'authenticated')::text, true);
  update academy_v2.quotations set approval_status = 'rejected' where id = quote;
  assert not exists (select 1 from academy_v2.notifications where kind = 'approval' and closed_at is null), 'a decided approval stays open';
  select * into line from academy_v2.notifications where recipient_id = rep and kind = 'decision';
  assert line.title like '%is rejected' and line.href = '/sales/quotes/' || quote, 'the owner does not hear the rejection';

  -- A cover gets a copy, on the days of the cover.
  insert into academy_v2.delegations(owner_id, delegate_id, scope, starts_on, ends_on, reason, created_by) values (rep, colleague, 'sales', today, today, 'leave', rep);
  perform academy_v2_private.notify(array[rep], 'returned_order', 'ORD-1 is returned', null, '/sales/orders/x', 'order-returned:x', 'sales');
  assert exists (select 1 from academy_v2.notifications where recipient_id = colleague and dedupe_key = 'order-returned:x'), 'the cover hears nothing';
  update academy_v2.delegations set ended_at = now() where delegate_id = colleague;
  perform academy_v2_private.notify(array[rep], 'returned_order', 'ORD-2 is returned', null, '/sales/orders/y', 'order-returned:y', 'sales');
  assert not exists (select 1 from academy_v2.notifications where recipient_id = colleague and dedupe_key = 'order-returned:y'), 'an ended cover hears something';

  -- Dates. Three days ahead: nothing. Two days: due. Yesterday: overdue, and the due line closes. A new date closes both.
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  delete from academy_v2.notifications;
  update academy_v2.inquiries set follow_up_on = null where owner_id = rep and id <> lead;
  update academy_v2.inquiries set follow_up_on = today + 3 where id = lead;
  perform academy_v2.my_notification_count();
  assert not exists (select 1 from academy_v2.notifications where href = '/leads/' || lead), 'a date three days ahead shows';
  update academy_v2.inquiries set follow_up_on = today + 2 where id = lead;
  perform academy_v2.my_notification_count();
  perform academy_v2.my_notification_count();
  assert (select count(*) from academy_v2.notifications where href = '/leads/' || lead and kind = 'deadline' and closed_at is null) = 1, 'a date two days ahead shows not once';
  update academy_v2.inquiries set follow_up_on = today - 1 where id = lead;
  perform academy_v2.my_notification_count();
  assert (select array_agg(kind) from academy_v2.notifications where href = '/leads/' || lead and closed_at is null) = array['overdue'], 'an overdue date is not shown as overdue';
  update academy_v2.inquiries set follow_up_on = today + 30 where id = lead;
  perform academy_v2.my_notification_count();
  assert not exists (select 1 from academy_v2.notifications where href = '/leads/' || lead and closed_at is null), 'a moved date stays';

  -- Choices: a kind switched off writes no line. A mail stays held. The digest is one per day.
  perform academy_v2.set_notification_preference('returned_order', false, 'each');
  perform academy_v2.set_notification_preference('overdue', true, 'digest');
  message := null;
  begin perform academy_v2.set_notification_preference('overdue', true, 'sms'); exception when others then message := sqlerrm; end;
  assert message is not null, 'an unknown way of delivery is accepted';
  update academy_v2.inquiries set follow_up_on = today - 1 where id = lead;
  perform academy_v2.my_notification_count();
  perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
  perform academy_v2_private.notify(array[rep], 'returned_order', 'ORD-3 is returned', 'Reason', '/sales/orders/z', 'order-returned:z', 'sales');
  assert not exists (select 1 from academy_v2.notifications where dedupe_key = 'order-returned:z'), 'a switched-off kind writes a line';
  assert (select count(*) from academy_v2.email_outbox where recipient_id = rep and mode = 'each' and status = 'held') = 1, 'the held mail is missing';
  perform set_config('request.jwt.claims', json_build_object('sub', rep, 'role', 'authenticated')::text, true);
  assert academy_v2.prepare_my_digest() >= 1, 'the digest is empty';
  perform academy_v2.prepare_my_digest();
  assert (select count(*) from academy_v2.email_outbox where recipient_id = rep and mode = 'digest') = 1, 'two digests for one day';

  -- Each person reads and marks the own lines only.
  select * into line from academy_v2.notifications where recipient_id = rep and closed_at is null limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', ops, 'role', 'authenticated')::text, true);
  assert academy_v2.mark_notifications_read(line.id) is null, 'a colleague opens a line of someone else';
  set local role authenticated;
  select count(*) into amount from academy_v2.notifications where recipient_id <> ops;
  assert amount = 0, 'a person reads the lines of a colleague';
  select count(*) into amount from academy_v2.email_outbox where recipient_id <> ops;
  assert amount = 0, 'a person reads the held mails of a colleague';
  reset role;
  assert (select read_at is null from academy_v2.notifications where id = line.id), 'a colleague marks a line as read';

  -- A broken notification never stops the work.
  perform academy_v2_private.notify(array[rep], 'unknown kind', 't', null, '/x', 'k');
  raise notice '0026 notifications: all checks passed';
end $$;

rollback;
