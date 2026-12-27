-- Checks for 20261227030000. Run inside a transaction that rolls back. Synthetic identifiers only.
begin;

do $$
declare
  admin_id uuid := (select id from academy_v2.profiles where role = 'administrator' and is_active order by created_at limit 1);
  free uuid[] := array(select c.id from academy_v2.courses c where not exists (select 1 from academy_v2.course_webshop w where w.course_id = c.id) order by c.code limit 5);
  target_session uuid := (select s.id from academy_v2.sessions s where s.offering_type = 'public' and not exists (select 1 from academy_v2.session_webshop w where w.session_id = s.id) order by s.starts_at desc limit 1);
  session_start timestamptz;
  batch uuid;
  result jsonb;
  row_id bigint;
  refused boolean;
  cw academy_v2.course_webshop%rowtype;
  sw academy_v2.session_webshop%rowtype;
begin
  assert array_length(free, 1) = 5 and target_session is not null, 'the rule check needs five courses and one public session without a webshop record';
  select starts_at into session_start from academy_v2.sessions where id = target_session;
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  insert into academy_v2.course_webshop(course_id, pimcore_id, is_live, updated_by) values (free[1], 'RC-1', true, admin_id), (free[2], 'RC-2', true, admin_id), (free[3], 'RC-3', false, admin_id);
  assert (select publication_state from academy_v2.course_webshop where course_id = free[1]) = 'published', 'a live record is published';
  assert (select publication_state from academy_v2.course_webshop where course_id = free[3]) is null, 'a record that never said live has no stated publication';

  -- 1. Rows as an earlier version of the app would send them: all "matched", lists that claim more than the file held.
  batch := academy_v2.create_import_preview('pimcore_products', 'rule-check.csv', repeat('a', 64), jsonb_build_array(
    jsonb_build_object('row_number', 2, 'external_id', 'RC-1', 'match_status', 'matched', 'course_id', free[1], 'payload', jsonb_build_object('published', null),
      'verified_fields', jsonb_build_array('course_identity', 'external_product_id', 'publication_status'), 'expected', jsonb_build_object('external_id', 'RC-1', 'is_live', true)),
    jsonb_build_object('row_number', 3, 'external_id', 'RC-2', 'match_status', 'deactivation', 'course_id', free[2], 'payload', jsonb_build_object('published', false),
      'verified_fields', jsonb_build_array('course_identity', 'external_product_id', 'publication_status')),
    jsonb_build_object('row_number', 4, 'external_id', 'RC-3X', 'match_status', 'matched', 'course_id', free[3], 'payload', jsonb_build_object('published', true)),
    jsonb_build_object('row_number', 5, 'external_id', 'RC-4', 'match_status', 'matched', 'course_id', free[4], 'payload', jsonb_build_object('published', null),
      'expected', jsonb_build_object('external_id', null, 'is_live', false))
  ), '{}'::jsonb);
  -- The portal record of row 5 changes after the preview.
  insert into academy_v2.course_webshop(course_id, pimcore_id, is_live, updated_by) values (free[4], 'RC-HAND', false, admin_id);

  result := academy_v2.apply_import_rows(batch, null, false);
  assert result = jsonb_build_object('applied', 1, 'stale', 1, 'held', 2), format('one row recorded, one out of date, two held: %s', result);
  select * into cw from academy_v2.course_webshop where course_id = free[1];
  assert cw.is_live and cw.publication_state = 'published', 'a file without a publication value never switches a live record off';
  assert cw.verification_method = 'external_partial' and 'publication_status' = any(cw.unverified_fields) and not 'publication_status' = any(cw.verified_fields),
    'a publication value the file did not hold stays unverified, whatever the row claims';
  assert (select is_live from academy_v2.course_webshop where course_id = free[2]), 'a deactivation needs its confirmation';
  assert (select pimcore_id from academy_v2.course_webshop where course_id = free[3]) = 'RC-3', 'an identifier on record is never replaced without a decision';
  assert (select pimcore_id from academy_v2.course_webshop where course_id = free[4]) = 'RC-HAND' and (select stale from academy_v2.import_rows where batch_id = batch and row_number = 5),
    'a record that changed after the preview is left alone and the row is marked out of date';

  -- The deactivation, now confirmed.
  result := academy_v2.apply_import_rows(batch, null, true);
  assert (result ->> 'applied')::integer = 1, 'the confirmed deactivation is recorded';
  select * into cw from academy_v2.course_webshop where course_id = free[2];
  assert not cw.is_live and cw.publication_state = 'unpublished' and cw.verification_method = 'external', 'an explicit "not published" is a stated value and a full check';

  -- 2. A decision needs a reason, fits the row, and is audited.
  select id into row_id from academy_v2.import_rows where batch_id = batch and row_number = 4;
  refused := false;
  begin perform academy_v2.resolve_import_row(row_id, 'confirm_mapping', 'because');
  exception when check_violation then refused := true; end;
  assert refused, 'a row that is not under review takes no decision';
  update academy_v2.import_rows set match_status = 'review' where id = row_id;
  refused := false;
  begin perform academy_v2.resolve_import_row(row_id, 'confirm_mapping', ' ');
  exception when check_violation then refused := true; end;
  assert refused, 'a decision needs a reason';
  perform academy_v2.resolve_import_row(row_id, 'confirm_mapping', 'Rule check: Pimcore renumbered the product');
  assert exists (select 1 from academy_v2.audit_events e where e.action = 'import.row_resolved' and e.entity_id = batch::text and e.details ->> 'resolution' = 'confirm_mapping'), 'a decision reaches the audit trail';
  result := academy_v2.apply_import_rows(batch, array[row_id], false);
  assert (result ->> 'applied')::integer = 1 and (select pimcore_id from academy_v2.course_webshop where course_id = free[3]) = 'RC-3X', 'a confirmed mapping replaces the identifier';

  -- 3. Rollback: a record changed after the import stays, the others go back.
  update academy_v2.course_webshop set is_live = false, updated_at = now() where course_id = free[3];
  assert academy_v2.revert_import_batch(batch) = 2, 'two untouched records go back';
  assert (select pimcore_id from academy_v2.course_webshop where course_id = free[3]) = 'RC-3X', 'a record changed after the import is left as it is';
  assert (select is_live from academy_v2.course_webshop where course_id = free[2]), 'the rollback puts the live record back';
  assert (select revert_note from academy_v2.import_rows where id = row_id) = 'Changed after the import. Left as it is.', 'the row says why it was kept';

  -- 4. Sessions: the row carries the portal start time in place of a file time. It must not be recorded or count as verified.
  batch := academy_v2.create_import_preview('docebo_sessions', 'rule-check-sessions.csv', repeat('b', 64), jsonb_build_array(
    jsonb_build_object('row_number', 2, 'external_id', 'RD-1', 'match_status', 'matched', 'session_id', target_session,
      'payload', jsonb_build_object('published', true, 'start_time', null, 'starts_at', session_start),
      'verified_fields', jsonb_build_array('course_identity', 'external_session_id', 'training_date', 'start_time', 'delivery_mode', 'publication_status'))
  ), '{}'::jsonb);
  -- The earlier entry point follows the same rules.
  assert academy_v2.apply_import_batch(batch) = 1, 'the row is recorded';
  select * into sw from academy_v2.session_webshop w where w.session_id = target_session;
  assert sw.docebo_id = 'RD-1' and sw.listed_starts_at is null and not sw.is_live, 'the portal start time is never written as the listed start';
  assert sw.verification_method = 'external_partial' and 'start_time' = any(sw.unverified_fields) and not 'start_time' = any(sw.verified_fields),
    'a start time the file did not hold stays unverified';

  -- A second file with the time gives the full check.
  batch := academy_v2.create_import_preview('docebo_sessions', 'rule-check-sessions-2.csv', repeat('c', 64), jsonb_build_array(
    jsonb_build_object('row_number', 2, 'external_id', 'RD-1', 'match_status', 'matched', 'session_id', target_session,
      'payload', jsonb_build_object('published', true, 'start_time', '09:00', 'starts_at', session_start),
      'verified_fields', jsonb_build_array('course_identity', 'external_session_id', 'training_date', 'start_time', 'delivery_mode', 'publication_status'))
  ), '{}'::jsonb);
  perform academy_v2.apply_import_rows(batch, null, false);
  select * into sw from academy_v2.session_webshop w where w.session_id = target_session;
  assert sw.is_live and sw.listed_starts_at = session_start and sw.verification_method = 'external' and sw.publication_state = 'published', 'a file with every required field gives the full check';

  -- A check by hand replaces the file's field lists. A person switching a live record off states "unpublished".
  update academy_v2.session_webshop w set verification_method = 'manual', last_verified_at = now(), verification_evidence = 'Rule check' where w.session_id = target_session;
  assert (select verified_fields from academy_v2.session_webshop w where w.session_id = target_session) is null, 'a check by hand clears the field lists of the file';
  update academy_v2.session_webshop w set is_live = false where w.session_id = target_session;
  assert (select publication_state from academy_v2.session_webshop w where w.session_id = target_session) = 'unpublished', 'a person switching a record off states it';

  -- No application role writes the rows directly.
  assert not has_table_privilege('authenticated', 'academy_v2.import_rows', 'UPDATE'), 'import rows are changed by the functions only';
  assert not has_function_privilege('anon', 'academy_v2.apply_import_rows(uuid, bigint[], boolean)', 'EXECUTE'), 'no anonymous recording';
end;
$$;

rollback;
