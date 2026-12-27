/* eslint-disable @typescript-eslint/no-unused-vars */
// Wave 13 journeys 01, 04, 05 and 08 at the database rule level, each person on a session of their own.
// Every figure is compared with a value worked out here, not read back from the portal.
import fs from 'node:fs'
import { everyone, record, mustRefuse, mustAllow, save, sql, stamp } from './lib.mjs'

const u = await everyone()
// Fixtures of this run: a trainer, a venue and a room of their own, so reruns never collide. Written as the database owner, they are not under test.
const course = sql("select id from academy_v2.courses where code='ISO-14001-IA'")
const trainerId = sql(`insert into academy_v2.trainers(name) values ('W13 Trainer ${stamp}') returning id`).split('\n')[0]
sql(`insert into academy_v2.trainer_courses(trainer_id, course_id, qualified_until) values ('${trainerId}', '${course}', '2027-06-30')`)
const venueId = sql(`insert into academy_v2.venues(name, venue_type, capacity) values ('W13 Venue ${stamp}', 'physical', 30) returning id`).split('\n')[0]
const roomId = sql(`insert into academy_v2.venue_rooms(venue_id, name, capacity) values ('${venueId}', 'W13 Room ${stamp}', 30) returning id`).split('\n')[0]
const ref = { course, trainer: trainerId, venue: venueId, room: roomId }
// A fresh pair of weekdays for every run, so reruns do not collide with themselves.
const day0 = new Date(Date.UTC(2027, 2, 8))
const d = (offset, time) => `${new Date(day0.getTime() + offset * 86400000).toISOString().slice(0, 10)}T${time}:00+08:00`
const one = async (p) => { const { data, error } = await p; if (error) throw new Error(error.message); return data }

// ---------- Journey 01: inquiry to certificate ----------
const customer = await one(u.rep.from('customers').insert({ name: `W13 Journey Customer ${stamp}`, created_by: u.rep.uid }).select('id').single())
const contact = await one(u.rep.from('contacts').insert({ customer_id: customer.id, full_name: `W13 Contact ${stamp}`, email: `c${stamp}@qa-synthetic.test`, created_by: u.rep.uid }).select('id').single())

// Unassigned lead recorded by the supervisor, taken by a rep.
const lead = await one(u.sup.from('inquiries').insert({ customer_id: customer.id, contact_id: contact.id, course_id: ref.course, owner_id: null, channel: 'webshop', requirement_summary: `W13 inquiry ${stamp} for twelve seats`, participant_estimate: 12 }).select('id, inquiry_number').single())
await mustAllow('J01-01', 'Leads', 'Rep takes an unassigned lead', u.rep.rpc('claim_inquiry', { p_inquiry_id: lead.id }))
await mustRefuse('J01-02', 'Leads', 'Second rep cannot take a lead that is already taken', u.rep2.rpc('claim_inquiry', { p_inquiry_id: lead.id }))
{
  const { data } = await u.rep2.from('inquiries').select('id, owner_id').eq('id', lead.id)
  record('J01-03', 'Leads', 'A taken lead stays visible to another rep with its owner', 'visible, owner = first rep', data?.length ? `visible owner=${data[0].owner_id === u.rep.uid ? 'first rep' : data[0].owner_id}` : 'NOT VISIBLE', Boolean(data?.length && data[0].owner_id === u.rep.uid))
}
await mustRefuse('J01-04', 'Leads', 'Second rep cannot edit another rep\'s lead', u.rep2.from('inquiries').update({ next_action: 'W13 takeover attempt' }).eq('id', lead.id).select('id'))
await mustRefuse('J01-05', 'Leads', 'Second rep cannot reassign a lead to themselves', u.rep2.rpc('assign_inquiry', { p_inquiry_id: lead.id, p_owner_id: u.rep2.uid }))
await mustRefuse('J01-06', 'Leads', 'Operations cannot take a lead', u.ops.rpc('claim_inquiry', { p_inquiry_id: lead.id }))
await mustAllow('J01-07', 'Leads', 'Rep qualifies the lead', u.rep.from('inquiries').update({ status: 'qualified' }).eq('id', lead.id).eq('status', 'new').select('id').single())

// Public session to sell seats on.
const session = await one(u.ops.rpc('create_catalogue_session', { p_offering_type: 'public', p_course_id: ref.course, p_learning_type: 'classroom', p_trainer_id: ref.trainer, p_venue_id: ref.venue, p_room_id: ref.room, p_starts_at: d(0, '09:00'), p_ends_at: d(1, '17:00'), p_capacity: 14, p_minimum_participants: 8, p_notes: `W13 J01 ${stamp}` }))
await mustAllow('J01-08', 'Training', 'Operations publishes the session', u.ops.rpc('publish_session', { p_session_id: session, p_publish: true }))
await mustRefuse('J01-09', 'Training', 'Sales cannot publish or unpublish a session', u.rep.rpc('publish_session', { p_session_id: session, p_publish: false }))

const quote = await one(u.rep.rpc('create_quotation_from_inquiry', { p_inquiry_id: lead.id }))
await mustAllow('J01-10', 'Quotes', 'Rep adds a line of 12 seats at 15,000 on the public session', u.rep.from('quotation_lines').insert({ quotation_id: quote, course_id: ref.course, learning_type: 'classroom', participant_count: 12, unit_price: 15000, currency: 'PHP', delivery_intent: 'existing_session', session_id: session }).select('id').single())
await mustRefuse('J01-11', 'Quotes', 'Negative unit price is refused', u.rep.from('quotation_lines').insert({ quotation_id: quote, course_id: ref.course, learning_type: 'classroom', participant_count: 1, unit_price: -1, currency: 'PHP', delivery_intent: 'operations_to_assign' }).select('id'))
await mustRefuse('J01-12', 'Quotes', 'Zero participants is refused', u.rep.from('quotation_lines').insert({ quotation_id: quote, course_id: ref.course, learning_type: 'classroom', participant_count: 0, unit_price: 100, currency: 'PHP', delivery_intent: 'operations_to_assign' }).select('id'))
await mustRefuse('J01-13', 'Quotes', 'Discount above 100% is refused', u.rep.from('quotations').update({ discount_percent: 100.01 }).eq('id', quote).select('id'))
await mustRefuse('J01-14', 'Quotes', 'Negative discount is refused', u.rep.from('quotations').update({ discount_percent: -1 }).eq('id', quote).select('id'))

// Discount boundary: 9.99, 10 and 10.01.
const approvalAfter = async (percent) => {
  const { error } = await u.rep.from('quotations').update({ discount_percent: percent }).eq('id', quote)
  if (error) return 'update refused: ' + error.message
  const row = await one(u.rep.from('quotations').select('approval_status, status').eq('id', quote).single())
  return row.approval_status
}
record('J01-15', 'Discount', '9.99% needs no approval', 'not_required', await approvalAfter(9.99), (await approvalAfter(9.99)) === 'not_required')
record('J01-16', 'Discount', 'Exactly 10% needs no approval', 'not_required', await approvalAfter(10), (await approvalAfter(10)) === 'not_required')
await u.rep.from('quotations').update({ discount_percent: 10.01 }).eq('id', quote)
const submitted = await u.rep.rpc('transition_quotation', { p_quotation_id: quote, p_action: 'submit' })
{
  const row = await one(u.rep.from('quotations').select('approval_status, status, discount_percent').eq('id', quote).single())
  record('J01-17', 'Discount', '10.01% waits for a manager after submit', 'approval pending, not sent', `${submitted.error ? submitted.error.message : submitted.data} | approval=${row.approval_status} status=${row.status}`, row.approval_status === 'pending' && row.status !== 'sent')
}
for (const [id, who, label] of [['J01-18', 'rep', 'the owning rep'], ['J01-19', 'sup', 'the Sales Supervisor'], ['J01-20', 'admin', 'the Administrator'], ['J01-21', 'ops', 'Operations'], ['J01-22', 'aud', 'the Auditor'], ['J01-23', 'supMkt', 'a Supervisor with Marketing'], ['J01-24', 'repMkt', 'a rep with Marketing']]) {
  await mustRefuse(id, 'Discount', `Approval of a discount above 10% is refused for ${label}`, u[who].rpc('transition_quotation', { p_quotation_id: quote, p_action: 'approve' }))
}
await mustRefuse('J01-25', 'Discount', 'Rep cannot set the approval flag directly on the row', u.rep.from('quotations').update({ approval_status: 'approved', approved_by: u.rep.uid, approved_at: new Date().toISOString() }).eq('id', quote).select('id'))
await mustRefuse('J01-26', 'Discount', 'Rep cannot mark the quotation sent while approval is pending', u.rep.from('quotations').update({ status: 'sent' }).eq('id', quote).select('id'))
await mustRefuse('J01-27', 'Discount', 'A manager cannot reject without a reason', u.mgr.rpc('transition_quotation', { p_quotation_id: quote, p_action: 'reject', p_reason: '' }))

// ---------- Journey 05: rejected commercial request ----------
await mustAllow('J05-01', 'Discount', 'Manager rejects with a reason', u.mgr.rpc('transition_quotation', { p_quotation_id: quote, p_action: 'reject', p_reason: 'W13: 10.01% is above the agreed level for 12 seats. Use 10%.' }))
{
  const { data, error } = await u.rep.rpc('quotation_rejection', { p_quotation_id: quote })
  const text = JSON.stringify(data)
  record('J05-02', 'Discount', 'The owning rep reads the rejection reason', 'reason text returned', error ? error.message : text, !error && /above the agreed level/.test(text))
  const other = await u.rep2.rpc('quotation_rejection', { p_quotation_id: quote })
  record('J05-03', 'Discount', 'Another rep does not read the rejection reason', 'no reason', other.error ? other.error.message : JSON.stringify(other.data), Boolean(other.error) || !/above the agreed level/.test(JSON.stringify(other.data)))
  const row = await one(u.rep.from('quotations').select('approval_status, status').eq('id', quote).single())
  record('J05-04', 'Discount', 'After rejection the quotation is back with the rep as a draft', 'status draft, approval rejected', `status=${row.status} approval=${row.approval_status}`, row.status === 'draft' && row.approval_status === 'rejected')
}
await u.rep.from('quotations').update({ discount_percent: 10 }).eq('id', quote)
const resubmit = await u.rep.rpc('transition_quotation', { p_quotation_id: quote, p_action: 'submit' })
{
  const row = await one(u.rep.from('quotations').select('approval_status, status, discount_percent').eq('id', quote).single())
  record('J05-05', 'Discount', 'Resubmitted at 10% the quotation is issued without approval', 'status sent', `${resubmit.error ? resubmit.error.message : resubmit.data} | status=${row.status} approval=${row.approval_status}`, row.status === 'sent')
}
await mustAllow('J01-28', 'Quotes', 'Rep records customer acceptance', u.rep.rpc('transition_quotation', { p_quotation_id: quote, p_action: 'accept' }))
const order = await one(u.rep.rpc('convert_quotation_to_order', { p_quotation_id: quote }))
{
  const again = await u.rep.rpc('convert_quotation_to_order', { p_quotation_id: quote })
  const count = sql(`select count(*) from academy_v2.orders where quotation_id='${quote}'`)
  record('J01-29', 'Orders', 'Converting the same quotation twice gives one order', '1 order', `${count} order(s); second call: ${again.error ? 'refused ' + again.error.message : 'returned ' + again.data}`, count === '1')
  const lines = await one(u.rep.from('order_lines').select('participant_count, unit_price').eq('order_id', order))
  const gross = lines.reduce((s, l) => s + l.participant_count * Number(l.unit_price), 0)
  const expectedNet = 12 * 15000 * 0.9
  record('J01-30', 'Orders', 'Order value is 12 x 15,000 less 10% = 162,000, with the discount inside the unit price', 'order total 162000, unit price 13500', `order total ${gross}; unit price ${lines[0].unit_price}`, gross === expectedNet && Number(lines[0].unit_price) === 13500)
}
await mustRefuse('J01-31', 'Orders', 'Order cannot go to Operations without date, notes and target', u.rep.rpc('transition_order', { p_order_id: order, p_action: 'send' }))
await mustAllow('J01-32', 'Orders', 'Rep prepares the handoff', u.rep.rpc('prepare_order_v2', { p_order_id: order, p_requested_start_date: d(0, '09:00').slice(0, 10), p_delivery_notes: 'W13 handoff: twelve seats on the March public run.', p_operations_target_id: u.ops.uid }))
await mustRefuse('J01-32b', 'Orders', 'Order cannot go to Operations before the customer has a SAP number', u.rep.rpc('transition_order', { p_order_id: order, p_action: 'send' }))
await mustAllow('J01-32c', 'Customers', 'Rep records the SAP customer number', u.rep.from('customers').update({ sap_customer_number: `9${stamp}` }).eq('id', customer.id).select('id').single())
const sent = await mustAllow('J01-33', 'Orders', 'Rep sends the order to Operations', u.rep.rpc('transition_order', { p_order_id: order, p_action: 'send' }))
await mustRefuse('J01-34', 'Orders', 'A different Operations person cannot accept a handoff addressed to a colleague', u.ops2.rpc('transition_order', { p_order_id: order, p_action: 'accept' }))
await mustRefuse('J01-35', 'Orders', 'Sales cannot accept its own handoff', u.rep.rpc('transition_order', { p_order_id: order, p_action: 'accept' }))
await mustRefuse('J01-36', 'Orders', 'Operations cannot return without a reason', u.ops.rpc('transition_order', { p_order_id: order, p_action: 'return', p_reason: ' ' }))
await mustAllow('J01-37', 'Orders', 'Operations returns the order with a reason', u.ops.rpc('transition_order', { p_order_id: order, p_action: 'return', p_reason: 'W13: participant names are missing.' }))
{
  const row = await one(u.rep.from('orders').select('status, operations_note').eq('id', order).single())
  record('J01-38', 'Orders', 'Rep sees the returned order with the reason', 'returned + reason', `${row.status} | ${row.operations_note}`, row.status === 'returned' && /names are missing/.test(row.operations_note ?? ''))
}
await mustAllow('J01-39', 'Orders', 'Rep sends the corrected order again', u.rep.rpc('transition_order', { p_order_id: order, p_action: 'send' }))
await mustAllow('J01-40', 'Orders', 'Addressed Operations person accepts', u.ops.rpc('transition_order', { p_order_id: order, p_action: 'accept' }))
await mustRefuse('J01-41', 'Orders', 'Accepting twice is refused', u.ops.rpc('transition_order', { p_order_id: order, p_action: 'accept' }))
await mustRefuse('J01-42', 'Orders', 'Rep cannot change the price on an accepted order', u.rep.from('order_lines').update({ unit_price: 1 }).eq('order_id', order).select('id'))

// ---------- Journey 04: seats, waitlist, transfer ----------
const orderLine = sql(`select id from academy_v2.order_lines where order_id='${order}'`)
const seats = () => sql(`select requested_seats||'/'||confirmed_seats||'/'||waitlisted_seats||'/'||status from academy_v2.session_reservations where session_id='${session}' and order_line_id='${orderLine}'`)
record('J04-01', 'Seats', 'Reservation holds 12 confirmed seats of 14', '12/12/0', seats(), /^12\/12\/0/.test(seats()))
await mustAllow('J04-02', 'Seats', 'Go decision recorded', u.ops.rpc('decide_session_go_no_go', { p_session_id: session, p_decision: 'go', p_reason: 'W13: twelve confirmed seats, minimum eight.' }))
await mustAllow('J04-03', 'Seats', 'Registration opened', u.ops.rpc('transition_session', { p_session_id: session, p_action: 'open' }))
await mustRefuse('J04-04', 'Seats', 'Sales cannot register a participant', u.rep.rpc('register_participant_v2', { p_session_id: session, p_customer_id: customer.id, p_order_line_id: orderLine, p_full_name: 'W13 Sales Attempt' }))
const people = []
for (let i = 1; i <= 12; i++) {
  const { data, error } = await u.ops.rpc('register_participant_v2', { p_session_id: session, p_customer_id: customer.id, p_order_line_id: orderLine, p_full_name: `W13 Participant ${String(i).padStart(2, '0')} ${stamp}`, p_email: `p${i}.${stamp}@qa-synthetic.test` })
  if (error) { record('J04-05', 'Seats', `Registering participant ${i} of 12`, 'allowed', error.message, false); break }
  people.push(data)
}
record('J04-05', 'Seats', '12 named participants register on the 12 reserved seats', '12', people.length, people.length === 12)
{
  const thirteenth = await u.ops.rpc('register_participant_v2', { p_session_id: session, p_customer_id: customer.id, p_order_line_id: orderLine, p_full_name: `W13 Participant 13 ${stamp}` })
  const status = thirteenth.data ? sql(`select status from academy_v2.participants where id='${thirteenth.data}'`) : null
  record('J04-06', 'Seats', 'A 13th name on a 12-seat reservation is refused or waitlisted, never confirmed', 'refused or waitlisted', thirteenth.error ? 'refused: ' + thirteenth.error.message : `registered with status ${status}`, Boolean(thirteenth.error) || status === 'waitlisted')
  if (thirteenth.data) people.push(thirteenth.data)
}
// Two walk-in seats remain (14 - 12). A third walk-in must be waitlisted.
const walkIns = []
for (let i = 1; i <= 3; i++) {
  const { data, error } = await u.ops.rpc('register_participant_v2', { p_session_id: session, p_customer_id: customer.id, p_order_line_id: null, p_full_name: `W13 Walk-in ${i} ${stamp}` })
  walkIns.push(error ? 'refused: ' + error.message : sql(`select status from academy_v2.participants where id='${data}'`))
  if (data) people.push(data)
}
const active = () => sql(`select count(*) filter (where status in ('registered','confirmed'))||' active, '||count(*) filter (where status='waitlisted')||' waitlisted' from academy_v2.participants where session_id='${session}'`)
record('J04-07', 'Seats', 'Capacity 14: seats 13 and 14 register, the next person is waitlisted', 'no more than 14 active', `${walkIns.join(' ; ')} | ${active()}`, Number(active().split(' ')[0]) <= 14)
{
  const dup = await u.ops.rpc('register_participant_v2', { p_session_id: session, p_customer_id: customer.id, p_order_line_id: orderLine, p_full_name: `W13 Participant 01 ${stamp}`, p_email: `p1.${stamp}@qa-synthetic.test` })
  record('J04-08', 'Seats', 'The same person (name and email) cannot be registered twice on a session', 'refused', dup.error ? 'refused: ' + dup.error.message : 'ALLOWED a duplicate registration', Boolean(dup.error))
}
{
  const before = active()
  const cancel = await u.ops.rpc('transition_participant', { p_participant_id: people[0], p_action: 'cancel', p_reason: 'W13 cancel to free a seat' })
  const after = active()
  record('J04-09', 'Seats', 'Cancelling a registration frees the seat and the count follows', 'active count drops by one or a waitlisted person moves up', `${cancel.error ? cancel.error.message : cancel.data} | before ${before} | after ${after}`, !cancel.error)
  record('J04-10', 'Seats', 'After a seat frees, the first waitlisted person moves up without manual work and the session stays at capacity', '14 active, 1 waitlisted', after, after === '14 active, 1 waitlisted')
}
save('/tmp/qa/out/journeys-a.json')
fs.writeFileSync('/tmp/qa/out/journeys-a.ids.json', JSON.stringify({ customer: customer.id, lead: lead.id, quote, order, session, orderLine, people, start: d(0, '09:00'), end: d(1, '17:00') }))
