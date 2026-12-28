/* eslint-disable @typescript-eslint/no-unused-vars */
// Wave 13 journeys, part two: delivery, attendance, certificates, survey, session PnL, rescheduling and read-only roles.
// Continues on the records that journeys.mjs created.
import fs from 'node:fs'
import { everyone, record, mustRefuse, mustAllow, save, sql, stamp } from './lib.mjs'

const ids = JSON.parse(fs.readFileSync('/tmp/qa/out/journeys-a.ids.json', 'utf8'))
const u = await everyone()
const { session, customer, orderLine } = ids
const activePeople = sql(`select id from academy_v2.participants where session_id='${session}' and status in ('registered','confirmed') order by participant_number`).split('\n')
const waitlisted = sql(`select id from academy_v2.participants where session_id='${session}' and status='waitlisted' limit 1`)

// ---------- Journey 02: rescheduling a published session with participants ----------
const before = sql(`select starts_at, updated_at from academy_v2.sessions where id='${session}'`).split('|')
const requestsBefore = Number(sql(`select count(*) from academy_v2.marketing_requests where session_id='${session}'`))
const auditBefore = Number(sql(`select count(*) from academy_v2.audit_events`))
const newStart = new Date(new Date(ids.start).getTime() + 7 * 86400000).toISOString().slice(0, 10)
await mustRefuse('J02-01', 'Reschedule', 'Sales cannot move a session', u.rep.rpc('move_session', { p_session_id: session, p_start_date: newStart }))
await mustRefuse('J02-02', 'Reschedule', 'A move based on a stale copy of the session is refused', u.ops.rpc('move_session', { p_session_id: session, p_start_date: newStart, p_expected_updated_at: '2020-01-01T00:00:00Z' }))
await mustRefuse('J02-03', 'Reschedule', 'A move past the trainer qualification end date is refused', u.ops.rpc('move_session', { p_session_id: session, p_start_date: '2027-07-05' }))
await mustAllow('J02-04', 'Reschedule', 'Operations moves the session one week', u.ops.rpc('move_session', { p_session_id: session, p_start_date: newStart }))
{
  const after = sql(`select (starts_at at time zone 'Asia/Manila')::text, (ends_at at time zone 'Asia/Manila')::text from academy_v2.sessions where id='${session}'`)
  record('J02-05', 'Reschedule', 'Start and end move together and keep the Manila clock time', `${newStart} 09:00 to next day 17:00`, after, after.startsWith(`${newStart} 09:00:00`) && /17:00:00$/.test(after))
  const blocks = sql(`select string_agg((starts_at at time zone 'Asia/Manila')::date::text, ',' order by block_number) from academy_v2.session_schedule_blocks where session_id='${session}'`)
  record('J02-06', 'Reschedule', 'Schedule blocks (trainer and room booking) follow the new dates', `starts ${newStart}`, blocks, blocks.startsWith(newStart))
  const people = sql(`select count(*) from academy_v2.participants where session_id='${session}' and status in ('registered','confirmed')`)
  record('J02-07', 'Reschedule', 'Participants stay on the moved session', '14 active', people, people === '14')
  const requests = Number(sql(`select count(*) from academy_v2.marketing_requests where session_id='${session}'`))
  const item = sql(`select kind||' / '||status||' / '||title||' / before: '||coalesce(session_before->>'starts_at','-') from academy_v2.marketing_requests where session_id='${session}' and status not in ('done','closed','cancelled') order by created_at desc limit 1`)
  record('J02-08', 'Reschedule', 'A moved published session has one open webshop update in the Marketing queue, with the date before the change', 'one open item that names the earlier date', `${requests} item(s), ${requests - requestsBefore} new: ${item}`, requests >= 1 && item.includes('before: 2027'))
  const audit = Number(sql(`select count(*) from academy_v2.audit_events`))
  record('J02-09', 'Reschedule', 'The move is written to the audit trail', 'at least one audit event', `${audit - auditBefore} new audit event(s)`, audit > auditBefore)
  const salesView = await u.rep.from('sessions').select('starts_at').eq('id', session).single()
  record('J02-10', 'Reschedule', 'Sales reads the new date', newStart, salesView.data?.starts_at, new Date(salesView.data?.starts_at).getTime() === new Date(`${newStart}T09:00:00+08:00`).getTime())
}
{
  // Conflict: a second session for the same trainer on the new dates.
  const ref = sql(`select course_id||'|'||trainer_id||'|'||venue_id||'|'||room_id from academy_v2.sessions where id='${session}'`).split('|')
  const clash = await u.ops.rpc('create_catalogue_session', { p_offering_type: 'public', p_course_id: ref[0], p_learning_type: 'classroom', p_trainer_id: ref[1], p_venue_id: ref[2], p_room_id: ref[3], p_starts_at: `${newStart}T13:00:00+08:00`, p_ends_at: `${newStart}T17:00:00+08:00`, p_capacity: 10, p_minimum_participants: 5 })
  record('J02-11', 'Reschedule', 'A second session for the same trainer and room in the same hours is refused', 'refused', clash.error ? 'refused: ' + clash.error.message : 'ALLOWED', Boolean(clash.error))
}

{
  const go = sql(`select go_status from academy_v2.sessions where id='${session}'`)
  record('J02-12', 'Reschedule', 'A move clears the Go decision, so the new dates get a decision of their own', 'pending', go, go === 'pending', { kind: 'observation' })
  if (go !== 'go') await mustAllow('J02-13', 'Reschedule', 'Operations records Go again for the new dates', u.ops.rpc('decide_session_go_no_go', { p_session_id: session, p_decision: 'go', p_reason: 'W13: dates moved one week, seats unchanged.' }))
  const status = sql(`select status from academy_v2.sessions where id='${session}'`)
  record('J02-14', 'Reschedule', 'Registration stays open after the move', 'open', status, status === 'open', { kind: 'observation' })
}

// ---------- Journey 01 continued: delivery, attendance, certificates ----------
await mustRefuse('J01-50', 'Attendance', 'Attendance cannot be recorded before the session starts', u.ops.rpc('record_participant_outcome', { p_participant_id: activePeople[0], p_attendance_status: 'present', p_attended_minutes: 960, p_assessment_status: 'not_required' }))
await mustAllow('J01-51', 'Delivery', 'Operations starts the session', u.ops.rpc('transition_session', { p_session_id: session, p_action: 'start' }))
await mustRefuse('J01-52', 'Delivery', 'The session cannot be completed while outcomes are missing', u.ops.rpc('transition_session', { p_session_id: session, p_action: 'complete' }))
await mustRefuse('J01-53', 'Attendance', 'Attended minutes above the course length (960) are refused', u.ops.rpc('record_participant_outcome', { p_participant_id: activePeople[0], p_attendance_status: 'present', p_attended_minutes: 961, p_assessment_status: 'not_required' }))
await mustRefuse('J01-54', 'Attendance', 'Absent with attended minutes is refused', u.ops.rpc('record_participant_outcome', { p_participant_id: activePeople[0], p_attendance_status: 'absent', p_attended_minutes: 30, p_assessment_status: 'not_required' }))
await mustRefuse('J01-55', 'Attendance', 'Sales cannot record attendance', u.rep.rpc('record_participant_outcome', { p_participant_id: activePeople[0], p_attendance_status: 'present', p_attended_minutes: 960, p_assessment_status: 'not_required' }))
const [partialPerson, absentPerson, almostPerson, ...fullPeople] = activePeople
for (const id of fullPeople) await u.ops.rpc('record_participant_outcome', { p_participant_id: id, p_attendance_status: 'present', p_attended_minutes: 960, p_assessment_status: 'not_required' })
await u.ops.rpc('record_participant_outcome', { p_participant_id: partialPerson, p_attendance_status: 'partial', p_attended_minutes: 480, p_assessment_status: 'not_required' })
await u.ops.rpc('record_participant_outcome', { p_participant_id: absentPerson, p_attendance_status: 'absent', p_attended_minutes: 0, p_assessment_status: 'not_required' })
// One minute short of the full course: Alan's rule says every training day is needed.
const almost = await u.ops.rpc('record_participant_outcome', { p_participant_id: almostPerson, p_attendance_status: 'present', p_attended_minutes: 959, p_assessment_status: 'not_required' })
{
  const row = sql(`select attendance_status||'|'||certificate_status from academy_v2.participants where id='${almostPerson}'`)
  record('J01-56', 'Attendance', 'Marked present with 959 of 960 minutes: not eligible without a management decision', 'refused, or not eligible', almost.error ? 'refused: ' + almost.error.message : row, Boolean(almost.error) || row.endsWith('not_eligible'))
  if (almost.error) await u.ops.rpc('record_participant_outcome', { p_participant_id: almostPerson, p_attendance_status: 'partial', p_attended_minutes: 959, p_assessment_status: 'not_required' })
}
const eligibility = sql(`select attendance_status||':'||certificate_status||':'||count(*) from academy_v2.participants where session_id='${session}' and status not in ('waitlisted','cancelled') group by attendance_status, certificate_status order by 1`).replace(/\n/g, ' ; ')
record('J01-57', 'Attendance', 'Full attendance is eligible, partial and absent are not', '11 present eligible, 2 partial not eligible, 1 absent not eligible', eligibility, /present:eligible:11/.test(eligibility) && !/partial:eligible|absent:eligible/.test(eligibility))
await mustAllow('J01-58', 'Delivery', 'Operations completes the session', u.ops.rpc('transition_session', { p_session_id: session, p_action: 'complete' }))
{
  const w = sql(`select status from academy_v2.participants where id='${waitlisted}'`)
  record('J01-59', 'Delivery', 'A person still on the waitlist when the session completes gets a final status', 'a closed status, not waitlisted', w, w !== 'waitlisted')
}
await mustRefuse('J01-60', 'Certificates', 'A certificate cannot be issued before a manager signs off', u.ops.rpc('issue_certificate', { p_participant_id: fullPeople[0] }))
await mustRefuse('J01-61', 'Certificates', 'A manager cannot sign before Operations asks', u.mgr.rpc('sign_certificates', { p_session_id: session }))
await mustAllow('J01-62', 'Certificates', 'Operations asks for sign-off', u.ops.rpc('request_certificate_signoff', { p_session_id: session }))
for (const [id, who, label] of [['J01-63', 'admin', 'Administrator'], ['J01-64', 'sup', 'Sales Supervisor'], ['J01-65', 'ops', 'Operations'], ['J01-66', 'aud', 'Auditor'], ['J01-67', 'mgrMkt', null]]) {
  if (label) await mustRefuse(id, 'Certificates', `Certificate sign-off is refused for ${label}`, u[who].rpc('sign_certificates', { p_session_id: session }))
}
await mustRefuse('J01-68', 'Certificates', 'Operations cannot grant a certificate for partial attendance', u.ops.rpc('grant_partial_certificate', { p_participant_id: partialPerson, p_reason: 'W13 attempt by Operations' }))
await mustRefuse('J01-69', 'Certificates', 'A manager cannot grant one without a reason', u.mgr.rpc('grant_partial_certificate', { p_participant_id: partialPerson, p_reason: '' }))
await mustRefuse('J01-70', 'Certificates', 'A manager cannot grant one to an absent participant', u.mgr.rpc('grant_partial_certificate', { p_participant_id: absentPerson, p_reason: 'W13 attempt for an absent person' }))
await mustAllow('J01-71', 'Certificates', 'A manager grants a certificate for partial attendance with a reason', u.mgr.rpc('grant_partial_certificate', { p_participant_id: partialPerson, p_reason: 'W13: missed day one for a client audit, completed the make-up work.' }))
await mustAllow('J01-72', 'Certificates', 'One manager signature clears the sign-off (second manager account)', u.mgr2.rpc('sign_certificates', { p_session_id: session }))
await mustRefuse('J01-73', 'Certificates', 'A second signature on the same sign-off is refused', u.mgr.rpc('sign_certificates', { p_session_id: session }))
const cert1 = await mustAllow('J01-74', 'Certificates', 'Operations issues a certificate for full attendance', u.ops.rpc('issue_certificate', { p_participant_id: fullPeople[0] }))
await mustRefuse('J01-75', 'Certificates', 'Issuing the same certificate twice is refused', u.ops.rpc('issue_certificate', { p_participant_id: fullPeople[0] }))
await mustAllow('J01-76', 'Certificates', 'Operations issues the certificate the manager granted for partial attendance', u.ops.rpc('issue_certificate', { p_participant_id: partialPerson }))
await mustRefuse('J01-77', 'Certificates', 'No certificate for the absent participant', u.ops.rpc('issue_certificate', { p_participant_id: absentPerson }))
await mustRefuse('J01-78', 'Certificates', 'No certificate for 959 of 960 minutes without a decision', u.ops.rpc('issue_certificate', { p_participant_id: almostPerson }))
for (const id of fullPeople.slice(1)) await u.ops.rpc('issue_certificate', { p_participant_id: id })
{
  const numbers = sql(`select count(certificate_number)||'|'||count(distinct certificate_number) from academy_v2.participants where session_id='${session}' and certificate_status='issued'`)
  record('J01-79', 'Certificates', '12 certificates issued (11 full + 1 granted), each with a number of its own', '12|12', numbers, numbers === '12|12')
}
await mustRefuse('J01-80', 'Certificates', 'Sales cannot revoke a certificate', u.rep.rpc('revoke_certificate', { p_participant_id: fullPeople[0], p_reason: 'W13 attempt' }))

// ---------- Persona 08: the participant survey ----------
const closes = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10)
await mustAllow('P08-01', 'Survey', 'Operations opens the survey', u.ops.rpc('set_session_survey', { p_session_id: session, p_action: 'open', p_closes_on: closes }))
const token = sql(`select survey_token from academy_v2.session_evaluations where session_id='${session}'`)
const good = { p_token: token, p_course: 5, p_trainer: 4, p_materials: 4, p_logistics: 3, p_recommend: 9, p_liked: 'W13 <b>bold</b> & "quotes" — ñ, 汉字', p_improve: null }
{
  const info = await u.anon.rpc('get_survey', { p_token: token })
  const text = JSON.stringify(info.data)
  record('P08-02', 'Survey', 'A visitor without an account opens the survey and sees only course, trainer and date', 'no participant names or contact details', text, !info.error && !/W13 Participant|@qa-synthetic/.test(text))
  const unknown = await u.anon.rpc('get_survey', { p_token: '00000000-0000-4000-8000-000000000000' })
  record('P08-03', 'Survey', 'An unknown link returns nothing', 'empty', JSON.stringify(unknown.data), !unknown.data || unknown.data.length === 0)
}
await mustRefuse('P08-04', 'Survey', 'A rating of 6 is refused', u.anon.rpc('submit_survey_response', { ...good, p_course: 6 }))
await mustRefuse('P08-05', 'Survey', 'A rating of 0 is refused', u.anon.rpc('submit_survey_response', { ...good, p_trainer: 0 }))
await mustRefuse('P08-06', 'Survey', 'A missing rating is refused', u.anon.rpc('submit_survey_response', { ...good, p_logistics: null }))
await mustRefuse('P08-07', 'Survey', 'A recommend score of 11 is refused', u.anon.rpc('submit_survey_response', { ...good, p_recommend: 11 }))
await mustRefuse('P08-08', 'Survey', 'A comment above 1,000 characters is refused', u.anon.rpc('submit_survey_response', { ...good, p_liked: 'x'.repeat(1001) }))
await mustAllow('P08-09', 'Survey', 'A complete answer is saved', u.anon.rpc('submit_survey_response', good))
{
  let accepted = 1
  for (let i = 0; i < 20; i++) { const { error } = await u.anon.rpc('submit_survey_response', good); if (error) break; accepted++ }
  record('P08-10', 'Survey', 'One visitor cannot answer more than once', '1 answer per person', `${accepted} answers accepted from the same visitor before the survey refused (session has 14 seats)`, accepted === 1, { kind: 'defect-candidate' })
  const stored = sql(`select liked from academy_v2.survey_responses where session_id='${session}' limit 1`)
  record('P08-11', 'Survey', 'Special characters are stored as typed', good.p_liked, stored, stored === good.p_liked)
}
await mustRefuse('P08-12', 'Survey', 'A visitor cannot read survey answers', u.anon.from('survey_responses').select('id').limit(1))
await mustRefuse('P08-13', 'Survey', 'A visitor cannot read participants', u.anon.from('participants').select('id').limit(1))
await mustRefuse('P08-14', 'Survey', 'A sales rep cannot read survey answers', u.rep.from('survey_responses').select('id').eq('session_id', session).limit(1))
await mustAllow('P08-15', 'Survey', 'Operations closes the survey', u.ops.rpc('set_session_survey', { p_session_id: session, p_action: 'close', p_closes_on: null }))
await mustRefuse('P08-16', 'Survey', 'A closed survey takes no answer', u.anon.rpc('submit_survey_response', good))

// ---------- Journey 08: session PnL sign-off ----------
await mustRefuse('J08-01', 'PnL', 'A sales rep cannot read session PnL', u.rep.from('session_pnl').select('session_id').eq('session_id', session))
await mustRefuse('J08-02', 'PnL', 'A sales rep cannot confirm revenue', u.rep.rpc('confirm_session_revenue', { p_session_id: session, p_revenue: 1 }))
await mustRefuse('J08-03', 'PnL', 'Operations cannot confirm revenue', u.ops.rpc('confirm_session_revenue', { p_session_id: session, p_revenue: 162000 }))
await mustRefuse('J08-04', 'PnL', 'Negative revenue is refused', u.sup.rpc('confirm_session_revenue', { p_session_id: session, p_revenue: -1 }))
await mustAllow('J08-05', 'PnL', 'Sales Supervisor confirms revenue of 162,000', u.sup.rpc('confirm_session_revenue', { p_session_id: session, p_revenue: 162000 }))
await mustRefuse('J08-06', 'PnL', 'The Sales Supervisor cannot confirm costs', u.sup.rpc('confirm_session_costs', { p_session_id: session, p_trainer: 1, p_venue: 1, p_materials: 1, p_other: 1 }))
await mustRefuse('J08-07', 'PnL', 'A negative cost is refused', u.ops.rpc('confirm_session_costs', { p_session_id: session, p_trainer: 40000, p_venue: -5, p_materials: 0, p_other: 0 }))
{
  const early = await u.mgr.rpc('decide_session_pnl', { p_session_id: session, p_decision: 'sign', p_version: Number(sql(`select version from academy_v2.session_pnl where session_id='${session}'`)), p_reason: null })
  record('J08-08', 'PnL', 'A manager cannot sign before costs are confirmed', 'refused', early.error ? 'refused: ' + early.error.message : 'ALLOWED', Boolean(early.error))
}
await mustAllow('J08-09', 'PnL', 'Operations confirms costs (trainer 40,000, venue 18,000, materials 6,500, other 0)', u.ops.rpc('confirm_session_costs', { p_session_id: session, p_trainer: 40000, p_venue: 18000, p_materials: 6500, p_other: 0 }))
const version = () => Number(sql(`select version from academy_v2.session_pnl where session_id='${session}'`))
await mustRefuse('J08-10', 'PnL', 'The Administrator cannot sign', u.admin.rpc('decide_session_pnl', { p_session_id: session, p_decision: 'sign', p_version: version(), p_reason: null }))
await mustRefuse('J08-11', 'PnL', 'The Sales Supervisor cannot sign', u.sup.rpc('decide_session_pnl', { p_session_id: session, p_decision: 'sign', p_version: version(), p_reason: null }))
await mustRefuse('J08-12', 'PnL', 'A manager cannot return without saying what to change', u.mgr.rpc('decide_session_pnl', { p_session_id: session, p_decision: 'return', p_version: version(), p_reason: '' }))
const staleVersion = version()
await mustAllow('J08-13', 'PnL', 'A manager returns the PnL with a reason', u.mgr.rpc('decide_session_pnl', { p_session_id: session, p_decision: 'return', p_version: version(), p_reason: 'W13: venue cost looks double counted.' }))
await mustAllow('J08-14', 'PnL', 'Operations corrects the costs (venue 9,000)', u.ops.rpc('confirm_session_costs', { p_session_id: session, p_trainer: 40000, p_venue: 9000, p_materials: 6500, p_other: 0 }))
{
  const state = sql(`select status||'|'||(revenue_confirmed_at is not null)::text from academy_v2.session_pnl where session_id='${session}'`)
  record('J08-15', 'PnL', 'After a return and a cost correction, the PnL state is clear about who is next', 'pending approval, or revenue to confirm again', state, /pending_approval|returned|draft/.test(state), { kind: 'observation' })
  if (!state.startsWith('pending_approval')) await u.sup.rpc('confirm_session_revenue', { p_session_id: session, p_revenue: 162000 })
}
await mustRefuse('J08-16', 'PnL', 'A signature based on figures from before the correction is refused', u.mgr.rpc('decide_session_pnl', { p_session_id: session, p_decision: 'sign', p_version: staleVersion, p_reason: null }))
await mustAllow('J08-17', 'PnL', 'One manager signs', u.mgr2.rpc('decide_session_pnl', { p_session_id: session, p_decision: 'sign', p_version: version(), p_reason: null }))
await mustRefuse('J08-18', 'PnL', 'Costs cannot change after the signature', u.ops.rpc('confirm_session_costs', { p_session_id: session, p_trainer: 1, p_venue: 1, p_materials: 1, p_other: 1 }))
{
  const row = sql(`select revenue, trainer_cost+venue_cost+materials_cost+other_cost, status, (select full_name from academy_v2.profiles where id=signed_by) from academy_v2.session_pnl where session_id='${session}'`).split('|')
  const revenue = 12 * 15000 * 0.9, costs = 40000 + 9000 + 6500, margin = revenue - costs, pct = Math.round((margin / revenue) * 1000) / 10
  record('J08-19', 'PnL', 'Stored figures match the hand calculation', `revenue ${revenue}, costs ${costs}, margin ${margin} (${pct}%)`, `revenue ${Number(row[0])}, costs ${Number(row[1])}, margin ${Number(row[0]) - Number(row[1])}, ${row[2]} by ${row[3]}`, Number(row[0]) === revenue && Number(row[1]) === costs && row[2] === 'signed')
  fs.writeFileSync('/tmp/qa/out/pnl-expected.json', JSON.stringify({ session, revenue, costs, margin, pct }))
}

// ---------- Persona 07 and 10: read-only and restricted accounts ----------
const writes = (c, tag) => [
  [`customers insert`, c.from('customers').insert({ name: `W13 ${tag} write attempt`, created_by: c.uid }).select('id')],
  [`customers update`, c.from('customers').update({ name: `W13 ${tag} rename` }).eq('id', customer).select('id')],
  [`customers delete`, c.from('customers').delete().eq('id', customer).select('id')],
  [`inquiries update`, c.from('inquiries').update({ next_action: `W13 ${tag}` }).eq('id', ids.lead).select('id')],
  [`quotations update`, c.from('quotations').update({ discount_percent: 50 }).eq('id', ids.quote).select('id')],
  [`sessions update`, c.from('sessions').update({ capacity: 999 }).eq('id', session).select('id')],
  [`participants update`, c.from('participants').update({ certificate_status: 'issued' }).eq('id', absentPerson).select('id')],
  [`participants delete`, c.from('participants').delete().eq('id', absentPerson).select('id')],
  [`session_pnl update`, c.from('session_pnl').update({ revenue: 1 }).eq('session_id', session).select('session_id')],
  [`audit_events delete`, c.from('audit_events').delete().neq('id', '00000000-0000-0000-0000-000000000000').select('id')],
  [`audit_events update`, c.from('audit_events').update({ action: 'tampered' }).neq('id', '00000000-0000-0000-0000-000000000000').select('id')],
  [`profiles self-promotion`, c.from('profiles').update({ role: 'administrator' }).eq('id', c.uid).select('id')],
  [`profiles marketing flag`, c.from('profiles').update({ is_marketing: true }).eq('id', c.uid).select('id')],
  [`courses update`, c.from('courses').update({ title: `W13 ${tag}` }).eq('id', sql("select id from academy_v2.courses limit 1")).select('id')],
  [`survey_responses delete`, c.from('survey_responses').delete().eq('session_id', session).select('id')],
]
let n = 0
for (const who of ['aud', 'mgr', 'inactive', 'anon']) {
  for (const [label, attempt] of writes(u[who], who)) await mustRefuse(`RO-${String(++n).padStart(2, '0')}`, 'Read-only', `${who}: ${label}`, attempt)
}
for (const who of ['rep', 'ops', 'sup', 'repMkt', 'opsMkt', 'supMkt', 'mgrMkt', 'admin']) {
  for (const label of ['audit_events delete', 'audit_events update', 'profiles self-promotion', 'profiles marketing flag', 'participants delete', 'customers delete']) {
    if (who === 'admin' && label.startsWith('profiles')) continue
    const attempt = writes(u[who], who).find((w) => w[0] === label)[1]
    await mustRefuse(`RO-${String(++n).padStart(2, '0')}`, 'Protected records', `${who}: ${label}`, attempt)
  }
}
{
  const own = await u.inactive.from('profiles').select('id')
  record(`RO-${String(++n).padStart(2, '0')}`, 'Inactive account', 'inactive account reads its own profile only', '1 row, its own', `${own.data?.length} row(s)`, own.data?.length === 1 && own.data[0].id === u.inactive.uid)
}
for (const table of ['customers', 'inquiries', 'quotations', 'orders', 'sessions', 'participants', 'session_pnl', 'audit_events', 'campaigns', 'survey_responses', 'trainers', 'courses']) {
  await mustRefuse(`RO-${String(++n).padStart(2, '0')}`, 'Inactive account', `inactive account reads no ${table}`, u.inactive.from(table).select('*').limit(1))
}
{
  const masked = await u.aud.rpc('list_participants')
  const sample = (masked.data ?? []).find((p) => p.session_id === session) ?? {}
  record(`RO-${String(++n).padStart(2, '0')}`, 'Privacy', 'The Auditor reads participants without contact details', 'email and phone masked', JSON.stringify({ email: sample.email, phone: sample.phone, name: sample.full_name }), !/@qa-synthetic\.test/.test(String(sample.email)))
  const direct = await u.aud.from('participants').select('email').eq('session_id', session).not('email', 'is', null).limit(1)
  record(`RO-${String(++n).padStart(2, '0')}`, 'Privacy', 'The Auditor cannot read participant email from the table directly', 'no rows or masked', direct.error ? 'refused: ' + direct.error.message : JSON.stringify(direct.data), Boolean(direct.error) || !direct.data.length || !/@qa-synthetic\.test/.test(JSON.stringify(direct.data)))
  const rep2 = await u.rep2.from('participants').select('email').eq('session_id', session).not('email', 'is', null).limit(1)
  record(`RO-${String(++n).padStart(2, '0')}`, 'Privacy', 'A rep who does not own the order reads no participant contact details', 'no rows', rep2.error ? 'refused: ' + rep2.error.message : JSON.stringify(rep2.data), Boolean(rep2.error) || !rep2.data.length)
}
save('/tmp/qa/out/journeys-b.json')
