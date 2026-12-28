// Wave 13: races, boundaries, absence and separation of duties at the database rule level.
import { everyone, record, mustRefuse, mustAllow, save, sql, stamp } from './lib.mjs'

const u = await everyone()
const course = sql("select id from academy_v2.courses where code='ISO-14001-IA'")
const fixture = (suffix, until = '2029-12-31') => {
  const trainer = sql(`insert into academy_v2.trainers(name) values ('W13 Edge Trainer ${suffix} ${stamp}') returning id`).split('\n')[0]
  sql(`insert into academy_v2.trainer_courses(trainer_id, course_id, qualified_until) values ('${trainer}', '${course}', '${until}')`)
  const venue = sql(`insert into academy_v2.venues(name, venue_type, capacity) values ('W13 Edge Venue ${suffix} ${stamp}', 'physical', 30) returning id`).split('\n')[0]
  const room = sql(`insert into academy_v2.venue_rooms(venue_id, name, capacity) values ('${venue}', 'Room', 30) returning id`).split('\n')[0]
  return { trainer, venue, room }
}
const newSession = async (f, start, end, capacity, minimum, type = 'public') => {
  const { data, error } = await u.ops.rpc('create_catalogue_session', { p_offering_type: type, p_course_id: course, p_learning_type: 'classroom', p_trainer_id: f.trainer, p_venue_id: f.venue, p_room_id: f.room, p_starts_at: start, p_ends_at: end, p_capacity: capacity, p_minimum_participants: minimum, p_notes: `W13 edge ${stamp}` })
  return { id: data, error }
}
const customer = (await u.rep.from('customers').insert({ name: `W13 Edge Customer ${stamp}`, created_by: u.rep.uid, sap_customer_number: `8${stamp}` }).select('id').single()).data.id
const contact = (await u.rep.from('contacts').insert({ customer_id: customer, full_name: `W13 Edge Contact ${stamp}`, email: `edge${stamp}@qa-synthetic.test`, created_by: u.rep.uid }).select('id').single()).data.id
const newLead = async (client, owner) => (await client.from('inquiries').insert({ customer_id: customer, contact_id: contact, course_id: course, owner_id: owner, channel: 'referral', requirement_summary: `W13 edge lead ${stamp} ${Math.random().toString(36).slice(2, 8)}` }).select('id').single()).data.id

// ---- Races ----
{
  const lead = await newLead(u.sup, null)
  const [a, b] = await Promise.all([u.rep.rpc('claim_inquiry', { p_inquiry_id: lead }), u.rep2.rpc('claim_inquiry', { p_inquiry_id: lead })])
  record('E01', 'Race', 'Two reps take the same lead in the same second: one wins', 'exactly one success', `rep: ${a.error ? a.error.message : 'ok'} | rep2: ${b.error ? b.error.message : 'ok'}`, Boolean(a.error) !== Boolean(b.error))
}
const f1 = fixture('A')
const small = await newSession(f1, '2027-09-06T09:00:00+08:00', '2027-09-07T17:00:00+08:00', 2, 1)
await u.ops.rpc('publish_session', { p_session_id: small.id, p_publish: true })
{
  const attempts = await Promise.all([1, 2, 3, 4, 5].map((i) => u.ops.rpc('register_participant_v2', { p_session_id: small.id, p_customer_id: customer, p_order_line_id: null, p_full_name: `W13 Race Person ${i} ${stamp}` })))
  const counts = sql(`select count(*) filter (where status in ('registered','confirmed'))||' active, '||count(*) filter (where status='waitlisted')||' waitlisted' from academy_v2.participants where session_id='${small.id}'`)
  record('E02', 'Race', 'Five registrations at once on a session with two seats: two get a seat, three wait', '2 active, 3 waitlisted', `${counts} (${attempts.filter((x) => x.error).length} refused)`, counts === '2 active, 3 waitlisted')
}
// Quotation for approval and conversion races.
const quoteFor = async (discount, price = 15000, seats = 4) => {
  const lead = await newLead(u.rep, u.rep.uid)
  await u.rep.from('inquiries').update({ status: 'qualified' }).eq('id', lead)
  const quote = (await u.rep.rpc('create_quotation_from_inquiry', { p_inquiry_id: lead })).data
  await u.rep.from('quotation_lines').insert({ quotation_id: quote, course_id: course, learning_type: 'classroom', participant_count: seats, unit_price: price, currency: 'PHP', delivery_intent: 'operations_to_assign' })
  const set = await u.rep.from('quotations').update({ discount_percent: discount }).eq('id', quote)
  const submit = await u.rep.rpc('transition_quotation', { p_quotation_id: quote, p_action: 'submit' })
  return { lead, quote, set, submit }
}
{
  const q = await quoteFor(15)
  const [a, b] = await Promise.all([u.mgr.rpc('transition_quotation', { p_quotation_id: q.quote, p_action: 'approve' }), u.mgr2.rpc('transition_quotation', { p_quotation_id: q.quote, p_action: 'reject', p_reason: 'W13 race: second manager says no' })])
  const state = sql(`select status||'/'||approval_status from academy_v2.quotations where id='${q.quote}'`)
  record('E03', 'Race', 'Two managers decide the same discount at once (one approves, one rejects): one decision stands', 'one success, a consistent state', `approve: ${a.error ? a.error.message : 'ok'} | reject: ${b.error ? b.error.message : 'ok'} | state ${state}`, Boolean(a.error) !== Boolean(b.error))
}
{
  const q = await quoteFor(0)
  await u.rep.rpc('transition_quotation', { p_quotation_id: q.quote, p_action: 'accept' })
  await Promise.all([1, 2, 3].map(() => u.rep.rpc('convert_quotation_to_order', { p_quotation_id: q.quote })))
  const n = sql(`select count(*) from academy_v2.orders where quotation_id='${q.quote}'`)
  record('E04', 'Race', 'Three conversions of one quotation at once give one order', '1', n, n === '1')
}

// ---- Discount rounding and zero values ----
for (const [id, value, expected] of [['E05', 10.004, 'not_required'], ['E06', 10.005, 'pending'], ['E07', 10.0000001, 'not_required']]) {
  const q = await quoteFor(value)
  const row = sql(`select discount_percent||'/'||approval_status||'/'||status from academy_v2.quotations where id='${q.quote}'`)
  record(id, 'Discount', `A discount typed as ${value}% is stored and routed by its stored value`, `approval ${expected}`, row, row.split('/')[1] === expected, { kind: 'observation' })
}
{
  const q = await quoteFor(0, 0, 5)
  const row = sql(`select status from academy_v2.quotations where id='${q.quote}'`)
  record('E08', 'Pricing', 'A quotation with a unit price of zero is issued without any approval', 'refused or routed for approval', `status ${row} (${q.submit.error ? q.submit.error.message : 'submit accepted'})`, row !== 'sent', { kind: 'defect-candidate' })
  const q2 = await quoteFor(100, 15000, 5)
  const row2 = sql(`select status||'/'||approval_status from academy_v2.quotations where id='${q2.quote}'`)
  record('E09', 'Pricing', 'A 100% discount waits for a manager', 'pending', row2, row2.endsWith('pending'))
}
{
  // Price far below the list price without a discount: the discount rule looks at the percent only.
  const q = await quoteFor(0, 1500, 10)
  const list = sql(`select amount from academy_v2.course_prices where course_id='${course}' and learning_type='classroom' and is_active limit 1`)
  const row = sql(`select status||'/'||approval_status from academy_v2.quotations where id='${q.quote}'`)
  record('E10', 'Pricing', `A unit price of 1,500 against a list price of ${Number(list)} (90% lower) with 0% discount needs approval`, 'pending approval', row, row.endsWith('pending'), { kind: 'defect-candidate' })
}

// ---- Session PnL before delivery ----
{
  const f = fixture('B')
  const s = await newSession(f, '2027-10-04T09:00:00+08:00', '2027-10-05T17:00:00+08:00', 10, 4)
  const rev = await u.sup.rpc('confirm_session_revenue', { p_session_id: s.id, p_revenue: 999999 })
  const cost = await u.ops.rpc('confirm_session_costs', { p_session_id: s.id, p_trainer: 1, p_venue: 0, p_materials: 0, p_other: 0 })
  const version = Number(sql(`select coalesce((select version from academy_v2.session_pnl where session_id='${s.id}'), 0)`))
  const sign = await u.mgr.rpc('decide_session_pnl', { p_session_id: s.id, p_decision: 'sign', p_version: version, p_reason: null })
  record('E11', 'PnL', 'A PnL cannot be confirmed and signed for a session that has not run and has no participant', 'refused before the session is completed', `revenue: ${rev.error ? rev.error.message : 'accepted'} | costs: ${cost.error ? cost.error.message : 'accepted'} | sign: ${sign.error ? sign.error.message : 'SIGNED'} | session status ${sql(`select status from academy_v2.sessions where id='${s.id}'`)}`, Boolean(rev.error || cost.error || sign.error), { kind: 'defect-candidate' })
  record('E12', 'PnL', 'Confirmed revenue is checked against the order value of the session', 'a difference is refused or flagged', `revenue 999,999 accepted for a session with order value 0`, Boolean(rev.error), { kind: 'defect-candidate' })
}

// ---- Seats and schedule boundaries ----
{
  const tooMany = await u.ops.rpc('set_session_venue_and_seats', { p_session_id: small.id, p_venue_id: f1.venue, p_room_id: f1.room, p_capacity: 1, p_minimum_participants: 1 })
  record('E13', 'Seats', 'Capacity cannot drop below the seats already taken', 'refused', tooMany.error ? 'refused: ' + tooMany.error.message : 'ALLOWED', Boolean(tooMany.error))
  const minAbove = await u.ops.rpc('set_session_venue_and_seats', { p_session_id: small.id, p_venue_id: f1.venue, p_room_id: f1.room, p_capacity: 5, p_minimum_participants: 6 })
  record('E14', 'Seats', 'A minimum above the capacity is refused', 'refused', minAbove.error ? 'refused: ' + minAbove.error.message : 'ALLOWED', Boolean(minAbove.error))
  const aboveRoom = await u.ops.rpc('set_session_venue_and_seats', { p_session_id: small.id, p_venue_id: f1.venue, p_room_id: f1.room, p_capacity: 31, p_minimum_participants: 1 })
  record('E15', 'Seats', 'Seats above the room capacity (30) warn and save, per Alan\'s rule', 'saved', aboveRoom.error ? 'refused: ' + aboveRoom.error.message : 'saved', !aboveRoom.error, { kind: 'observation' })
  const grow = await u.ops.rpc('set_session_venue_and_seats', { p_session_id: small.id, p_venue_id: f1.venue, p_room_id: f1.room, p_capacity: 4, p_minimum_participants: 1 })
  const counts = sql(`select count(*) filter (where status in ('registered','confirmed'))||' active, '||count(*) filter (where status='waitlisted')||' waitlisted' from academy_v2.participants where session_id='${small.id}'`)
  record('E16', 'Seats', 'Raising capacity from 2 to 4 moves two waitlisted people up', '4 active, 1 waitlisted', `${grow.error ? grow.error.message : 'saved'} | ${counts}`, counts === '4 active, 1 waitlisted', { kind: 'observation' })
}
{
  const f = fixture('C', '2027-11-10')
  const on = await newSession(f, '2027-11-10T09:00:00+08:00', '2027-11-10T17:00:00+08:00', 10, 4)
  record('E17', 'Qualification', 'A session on the last day of the trainer qualification is allowed', 'allowed', on.error ? 'refused: ' + on.error.message : 'allowed', !on.error)
  const after = await newSession(f, '2027-11-11T09:00:00+08:00', '2027-11-11T17:00:00+08:00', 10, 4)
  record('E18', 'Qualification', 'A session one day after the qualification end is refused', 'refused', after.error ? 'refused: ' + after.error.message : 'ALLOWED', Boolean(after.error))
  const span = await newSession(f, '2027-11-08T09:00:00+08:00', '2027-11-12T17:00:00+08:00', 10, 4)
  record('E19', 'Qualification', 'A five-day session whose last days pass the qualification end is refused', 'refused', span.error ? 'refused: ' + span.error.message : 'ALLOWED: checked on the first day only', Boolean(span.error), { kind: 'defect-candidate' })
  sql(`update academy_v2.trainers set is_active=false where id='${f.trainer}'`)
  const inactive = await newSession(f, '2027-11-02T09:00:00+08:00', '2027-11-02T17:00:00+08:00', 10, 4)
  record('E20', 'Qualification', 'An inactive trainer cannot be scheduled', 'refused', inactive.error ? 'refused: ' + inactive.error.message : 'ALLOWED', Boolean(inactive.error))
}
{
  const f = fixture('D')
  const yearEnd = await newSession(f, '2027-12-31T09:00:00+08:00', '2028-01-01T17:00:00+08:00', 10, 4)
  const leap = await newSession(f, '2028-02-28T09:00:00+08:00', '2028-03-01T17:00:00+08:00', 10, 4)
  const days = leap.id ? sql(`select ((ends_at at time zone 'Asia/Manila')::date - (starts_at at time zone 'Asia/Manila')::date) + 1 from academy_v2.sessions where id='${leap.id}'`) : 'n/a'
  record('E21', 'Calendar', 'A session across the year end and one across 29 February 2028 are stored with the right day count', 'allowed, leap session spans 3 days', `year end: ${yearEnd.error ? yearEnd.error.message : 'ok'} | leap: ${leap.error ? leap.error.message : 'ok'}, ${days} days`, !yearEnd.error && days === '3')
  const late = await newSession(f, '2027-05-31T20:00:00+08:00', '2027-05-31T23:30:00+08:00', 10, 4)
  const manilaDay = late.id ? sql(`select (starts_at at time zone 'Asia/Manila')::date||' / UTC '||(starts_at at time zone 'UTC')::date from academy_v2.sessions where id='${late.id}'`) : late.error.message
  record('E22', 'Calendar', 'An evening session on 31 May in Manila keeps 31 May as its day', '2027-05-31', manilaDay, manilaDay.startsWith('2027-05-31'))
  const backwards = await newSession(f, '2027-06-02T17:00:00+08:00', '2027-06-02T09:00:00+08:00', 10, 4)
  record('E23', 'Calendar', 'An end before the start is refused', 'refused', backwards.error ? 'refused: ' + backwards.error.message : 'ALLOWED', Boolean(backwards.error))
  const past = await newSession(f, '2020-01-06T09:00:00+08:00', '2020-01-06T17:00:00+08:00', 10, 4)
  record('E24', 'Calendar', 'A new session in the past (2020) is refused or flagged', 'refused', past.error ? 'refused: ' + past.error.message : 'ALLOWED', Boolean(past.error), { kind: 'observation' })

  // Cancelling a published session with registered people.
  await u.ops.rpc('publish_session', { p_session_id: yearEnd.id, p_publish: true })
  for (let i = 1; i <= 3; i++) await u.ops.rpc('register_participant_v2', { p_session_id: yearEnd.id, p_customer_id: customer, p_order_line_id: null, p_full_name: `W13 Cancel Person ${i} ${stamp}` })
  await mustRefuse('E25', 'Cancellation', 'A session cannot be cancelled without a reason', u.ops.rpc('transition_session', { p_session_id: yearEnd.id, p_action: 'cancel', p_reason: '' }))
  await mustAllow('E26', 'Cancellation', 'Operations cancels the session with a reason', u.ops.rpc('transition_session', { p_session_id: yearEnd.id, p_action: 'cancel', p_reason: 'W13: below minimum at the decision date.' }))
  const people = sql(`select string_agg(distinct status, ',') from academy_v2.participants where session_id='${yearEnd.id}'`)
  record('E27', 'Cancellation', 'People registered on a cancelled session no longer count as registered', 'cancelled', people, people === 'cancelled', { kind: 'defect-candidate' })
  const item = sql(`select count(*) from academy_v2.marketing_requests where session_id='${yearEnd.id}'`)
  record('E28', 'Cancellation', 'Cancelling a published session puts a take-off item in the Marketing queue', 'at least one item', `${item} item(s)`, Number(item) >= 1)
  await mustRefuse('E29', 'Cancellation', 'A cancelled session takes no new registration', u.ops.rpc('register_participant_v2', { p_session_id: yearEnd.id, p_customer_id: customer, p_order_line_id: null, p_full_name: `W13 Late Person ${stamp}` }))
}

// ---- Journey 10: absence ----
{
  const q = await quoteFor(0)
  await u.rep.rpc('transition_quotation', { p_quotation_id: q.quote, p_action: 'accept' })
  const order = (await u.rep.rpc('convert_quotation_to_order', { p_quotation_id: q.quote })).data
  await u.rep.rpc('prepare_order_v2', { p_order_id: order, p_requested_start_date: '2027-08-02', p_delivery_notes: 'W13 absence test: private run to schedule.', p_operations_target_id: u.ops.uid })
  const sent = await u.rep.rpc('transition_order', { p_order_id: order, p_action: 'send' })
  // The addressed Operations person goes on leave.
  const colleague = await u.ops2.rpc('transition_order', { p_order_id: order, p_action: 'accept' })
  const retarget = await u.rep.rpc('prepare_order_v2', { p_order_id: order, p_requested_start_date: '2027-08-02', p_delivery_notes: 'W13 absence test: private run to schedule.', p_operations_target_id: u.ops2.uid })
  const supRetarget = await u.sup.rpc('prepare_order_v2', { p_order_id: order, p_requested_start_date: '2027-08-02', p_delivery_notes: 'W13 absence test: private run to schedule.', p_operations_target_id: u.ops2.uid })
  const adminAccept = await u.admin.rpc('transition_order', { p_order_id: order, p_action: 'accept' })
  record('E30', 'Absence', 'A handoff addressed to an absent Operations person can be picked up by someone else', 'a colleague, the sender or the supervisor moves it on', `sent: ${sent.error ? sent.error.message : 'ok'} | colleague accepts: ${colleague.error ? 'refused (' + colleague.error.message + ')' : 'ok'} | rep re-addresses: ${retarget.error ? 'refused (' + retarget.error.message + ')' : 'ok'} | supervisor re-addresses: ${supRetarget.error ? 'refused (' + supRetarget.error.message + ')' : 'ok'} | administrator accepts: ${adminAccept.error ? 'refused (' + adminAccept.error.message + ')' : 'ok'}`, !colleague.error || !retarget.error || !supRetarget.error || !adminAccept.error, { kind: 'observation' })

  // The rep goes on leave: the supervisor reassigns a lead that already has a quotation.
  const q2 = await quoteFor(0)
  await mustAllow('E31', 'Absence', 'The supervisor reassigns a quoted lead to another rep', u.sup.rpc('assign_inquiry', { p_inquiry_id: q2.lead, p_owner_id: u.rep2.uid }))
  const owners = sql(`select (select full_name from academy_v2.profiles where id=i.owner_id)||' / quotation: '||(select full_name from academy_v2.profiles where id=q.owner_id) from academy_v2.inquiries i join academy_v2.quotations q on q.inquiry_id=i.id where i.id='${q2.lead}'`)
  const canWork = await u.rep2.rpc('transition_quotation', { p_quotation_id: q2.quote, p_action: 'accept' })
  record('E32', 'Absence', 'After reassignment the new owner can work on the quotation of that lead', 'quotation follows the lead', `lead owner / quotation owner: ${owners} | new owner records acceptance: ${canWork.error ? 'REFUSED: ' + canWork.error.message : 'ok'}`, !canWork.error, { kind: 'defect-candidate' })
  const history = sql(`select count(*) from academy_v2.audit_events where entity_id='${q2.lead}'`)
  record('E33', 'Absence', 'Lead ownership changes are in the audit trail', 'at least 1 event', `${history} event(s) for the lead`, Number(history) >= 1)
  const toInactive = await u.sup.rpc('assign_inquiry', { p_inquiry_id: q2.lead, p_owner_id: u.inactive.uid })
  record('E34', 'Absence', 'A lead cannot be assigned to an inactive account', 'refused', toInactive.error ? 'refused: ' + toInactive.error.message : 'ALLOWED', Boolean(toInactive.error))
  const toOps = await u.sup.rpc('assign_inquiry', { p_inquiry_id: q2.lead, p_owner_id: u.ops.uid })
  record('E35', 'Absence', 'A lead cannot be assigned to an Operations account', 'refused', toOps.error ? 'refused: ' + toOps.error.message : 'ALLOWED', Boolean(toOps.error))
}

// ---- Administration and separation of duties ----
{
  const before = Number(sql('select count(*) from academy_v2.audit_events'))
  const promote = await u.admin.from('profiles').update({ role: 'manager' }).eq('id', u.rep2.uid).select('id')
  const after = Number(sql('select count(*) from academy_v2.audit_events'))
  record('E36', 'Administration', 'A role change by the Administrator is written to the audit trail', 'one audit event', `${promote.error ? promote.error.message : 'changed'}; ${after - before} new audit event(s)`, !promote.error && after > before)
  await u.admin.from('profiles').update({ role: 'sales' }).eq('id', u.rep2.uid)
  const self = await u.admin2.from('profiles').update({ role: 'manager' }).eq('id', u.admin2.uid).select('id')
  const role = sql(`select role from academy_v2.profiles where id='${u.admin2.uid}'`)
  record('E37', 'Administration', 'An Administrator cannot give their own account the Manager role and then approve', 'refused, or needs a second person', `${self.error ? 'refused: ' + self.error.message : 'ALLOWED'}; role is now ${role}`, role === 'administrator', { kind: 'defect-candidate' })
  sql(`update academy_v2.profiles set role='administrator', is_active=true where id='${u.admin2.uid}'`)
  const selfOff = await u.admin2.from('profiles').update({ is_active: false }).eq('id', u.admin2.uid).select('id')
  const active = sql(`select is_active from academy_v2.profiles where id='${u.admin2.uid}'`)
  record('E38', 'Administration', 'An Administrator cannot switch their own account off by mistake', 'refused', `${selfOff.error ? 'refused: ' + selfOff.error.message : 'ALLOWED'}; active is now ${active}`, active === 't', { kind: 'observation' })
  sql(`update academy_v2.profiles set role='administrator', is_active=true where id='${u.admin2.uid}'`)
  const audMkt = await u.admin.from('profiles').update({ is_marketing: true }).eq('id', u.aud.uid).select('id')
  record('E39', 'Administration', 'The Marketing capability cannot be given to an Auditor', 'refused', audMkt.error ? 'refused: ' + audMkt.error.message : 'ALLOWED', Boolean(audMkt.error))
  const hardDelete = await u.admin.from('customers').delete().eq('id', customer).select('id')
  record('E40', 'Administration', 'Even the Administrator cannot hard-delete a customer', 'refused', hardDelete.error ? 'refused: ' + hardDelete.error.message : `rows deleted: ${hardDelete.data?.length}`, Boolean(hardDelete.error) || !hardDelete.data?.length)
  const wipe = await u.admin.from('audit_events').delete().neq('id', '00000000-0000-0000-0000-000000000000').select('id')
  record('E41', 'Administration', 'Even the Administrator cannot delete audit events', 'refused', wipe.error ? 'refused: ' + wipe.error.message : `rows deleted: ${wipe.data?.length}`, Boolean(wipe.error) || !wipe.data?.length)
}
save('/tmp/qa/out/edge.json')
