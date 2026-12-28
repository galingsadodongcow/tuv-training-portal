import { canApproveDiscount, canAssignLeads, canViewCustomers, canViewSales } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'
import type { Profile } from '@/types/auth'
import { currentManilaDate } from '@/features/delivery/calendar'
import type { MailboxImport } from '@/features/mailbox/types'
import { getRegistrationLeads } from '@/features/salesForm/queries'
import { getQuotationMoment, getQuotationRejection, hasEffectivePricing } from '@/features/sales/queries'
import type { Contact, Customer, Inquiry, OrderLine, Quotation, QuotationLine, SalesOrder } from '@/features/sales/types'
import { describeCustomer, describeLead, describeOrder, describeQuotation, type RecordDetail } from './describe'
import type { OpenRecord } from './open'

type Client = Awaited<ReturnType<typeof createClient>>
interface Answer { data: unknown; error: unknown }

/** A refused or failed read is a fault. An empty answer is not: the access rules hide what this person does not read. */
function rows<Row>(answer: Answer): Row[] {
  if (answer.error) throw new Error('The record could not be loaded.')
  return (answer.data ?? []) as Row[]
}
const first = <Row,>(answer: Answer): Row | null => rows<Row>(answer)[0] ?? null
const none = { data: [], error: null }

const CUSTOMER = 'id, name, email_domain, industry, address, sap_customer_number, status, is_own_company'
const CONTACT = 'id, customer_id, full_name, job_title, email, phone, is_active'
const readCustomer = (db: Client, id: string) => db.from('customers').select(CUSTOMER).eq('id', id)
const readContact = (db: Client, id: string | null) => id ? db.from('contacts').select(CONTACT).eq('id', id) : none
const readPeople = (db: Client, ids: (string | null)[]) => {
  const known = [...new Set(ids.filter((id): id is string => Boolean(id)))]
  return known.length ? db.from('profiles').select('id, full_name').in('id', known) : none
}
async function readCourseNames(db: Client, lines: { course_id: string }[]) {
  const ids = [...new Set(lines.map((line) => line.course_id))]
  const courses = ids.length ? rows<{ id: string; code: string; title: string }>(await db.from('courses').select('id, code, title').in('id', ids)) : []
  return new Map(courses.map((item) => [item.id, `${item.code} · ${item.title}`]))
}

async function readLead(db: Client, profile: Profile, id: string): Promise<RecordDetail | null> {
  const [leads, imports, quotations, orders] = await Promise.all([
    db.from('inquiries').select('id, inquiry_number, customer_id, contact_id, course_id, owner_id, channel, status, requirement_summary, participant_estimate, next_action, follow_up_on, created_at, closed_reason').eq('id', id),
    db.from('mailbox_imports').select('kind').eq('inquiry_id', id),
    db.from('quotations').select('id, quotation_number').eq('inquiry_id', id).order('created_at', { ascending: false }).limit(1),
    db.from('orders').select('id, order_number').eq('inquiry_id', id).order('created_at', { ascending: false }).limit(1),
  ])
  const lead = first<Inquiry>(leads)
  if (!lead) return null
  const [customer, contact, course, owner, sales, registrations] = await Promise.all([
    readCustomer(db, lead.customer_id), readContact(db, lead.contact_id),
    lead.course_id ? db.from('courses').select('code, title').eq('id', lead.course_id) : none,
    readPeople(db, [lead.owner_id]),
    canAssignLeads(profile) ? db.from('profiles').select('id, full_name').eq('is_active', true).eq('role', 'sales').order('full_name') : none,
    getRegistrationLeads(lead.channel === 'sales_form' ? [id] : []),
  ])
  return describeLead(profile, {
    lead, importKind: first<{ kind: string }>(imports)?.kind ?? null, isRegistration: registrations.has(id), customer: first<Customer>(customer), contact: first<Contact>(contact), course: first(course), owner: first(owner),
    quotation: first(quotations), order: first(orders), sales: rows(sales), today: currentManilaDate(),
  })
}

async function readQuotation(db: Client, profile: Profile, id: string): Promise<RecordDetail | null> {
  if (!canViewSales(profile.role) && !canApproveDiscount(profile)) return null
  // Read before the figures. A change in between then makes the decision old, never the other way round.
  const seenAt = canApproveDiscount(profile) ? await getQuotationMoment(id) : null
  const priced = await hasEffectivePricing()
  const [quotations, lineRows, orders] = await Promise.all([
    db.from('quotations').select(`id, quotation_number, inquiry_id, customer_id, contact_id, owner_id, status, discount_percent, approval_status, approved_by, approved_at, issued_at, valid_until, created_at, closed_reason${priced ? ', effective_discount_percent, approval_basis, complimentary_reason' : ''}`).eq('id', id),
    db.from('quotation_lines').select(`id, quotation_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent, session_id${priced ? ', list_price' : ''}`).eq('quotation_id', id).order('id'),
    db.from('orders').select('id, order_number').eq('quotation_id', id).limit(1),
  ])
  const quotation = first<Quotation>(quotations)
  if (!quotation) return null
  const lines = rows<QuotationLine>(lineRows)
  const [imports, customer, contact, owner, courseName, rejection] = await Promise.all([
    db.from('mailbox_imports').select('details').eq('inquiry_id', quotation.inquiry_id),
    readCustomer(db, quotation.customer_id), readContact(db, quotation.contact_id), readPeople(db, [quotation.owner_id]), readCourseNames(db, lines),
    quotation.approval_status === 'rejected' ? getQuotationRejection(id) : null,
  ])
  const email = first<Pick<MailboxImport, 'details'>>(imports)?.details
  return describeQuotation(profile, { webshopTotal: email?.kind === 'order' ? email.netTotal : null, quotation, seenAt, lines, courseName, customer: first<Customer>(customer), contact: first<Contact>(contact), owner: first(owner), order: first(orders), rejection, today: currentManilaDate() })
}

async function readOrder(db: Client, profile: Profile, id: string): Promise<RecordDetail | null> {
  const [orders, lineRows] = await Promise.all([
    db.from('orders').select('id, order_number, quotation_id, inquiry_id, customer_id, contact_id, sales_owner_id, operations_owner_id, operations_target_id, status, requested_start_date, delivery_notes, operations_note, handoff_sent_at, reviewed_at, created_at').eq('id', id),
    db.from('order_lines').select('id, order_id, course_id, learning_type, participant_count, unit_price, currency, delivery_intent, session_id').eq('order_id', id).order('id'),
  ])
  const order = first<SalesOrder>(orders)
  if (!order) return null
  const lines = rows<OrderLine>(lineRows)
  const [customer, contact, people, courseName] = await Promise.all([
    readCustomer(db, order.customer_id), readContact(db, order.contact_id), readPeople(db, [order.sales_owner_id, order.operations_owner_id, order.operations_target_id]), readCourseNames(db, lines),
  ])
  return describeOrder(profile, { order, lines, courseName, customer: first<Customer>(customer), contact: first<Contact>(contact), names: new Map(rows<{ id: string; full_name: string }>(people).map((item) => [item.id, item.full_name])) })
}

async function readCustomerRecord(db: Client, profile: Profile, id: string): Promise<RecordDetail | null> {
  if (!canViewCustomers(profile.role)) return null
  const [customers, contacts, leads, quotations, orders] = await Promise.all([
    readCustomer(db, id),
    db.from('contacts').select(CONTACT).eq('customer_id', id).order('full_name'),
    db.from('inquiries').select('id, inquiry_number, status, requirement_summary, follow_up_on').eq('customer_id', id).order('created_at', { ascending: false }),
    db.from('quotations').select('id, quotation_number, status, approval_status, valid_until').eq('customer_id', id).order('created_at', { ascending: false }),
    db.from('orders').select('id, order_number, status').eq('customer_id', id).order('created_at', { ascending: false }),
  ])
  const customer = first<Customer>(customers)
  return customer && describeCustomer(profile, { customer, contacts: rows(contacts), leads: rows(leads), quotations: rows(quotations), orders: rows(orders), today: currentManilaDate() })
}

/** One record for the panel, read as the signed-in person. Null when it is out of reach. */
export async function readRecord(profile: Profile, { kind, id }: OpenRecord): Promise<RecordDetail | null> {
  const db = await createClient()
  if (kind === 'lead') return readLead(db, profile, id)
  if (kind === 'quote') return readQuotation(db, profile, id)
  if (kind === 'order') return readOrder(db, profile, id)
  return readCustomerRecord(db, profile, id)
}
