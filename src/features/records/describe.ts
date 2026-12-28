import { canApproveDiscount, canAssignLeads, canManageLead, canTakeLeads, canViewCustomers, canViewSales, canWriteSales } from '../../lib/permissions'
import type { Profile } from '../../types/auth'
import { formatCalendarDay } from '../delivery/calendar'
import { customerAttention, customerReturnPath } from '../customers/customer360'
import { customerStage, STAGE_LABELS } from '../customers/customerList'
import {
  APPROVAL_BASIS_TEXT, canReassignInquiry, differsFromWebshop, displayNumber, isOverdueInquiry, isUnassignedLead, LEAD_CHANNELS, leadNextStep, lineDiscount, orderNextStep,
  quotationNextStep, quotationPricing, quotationTotals, shownQuotationStatus, totalsByCurrency, type NextStep,
} from '../sales/rules'
import type { Contact, Customer, Inquiry, Quotation, QuotationLine, SalesOrder } from '../sales/types'
import { recordHref, type OpenRecord } from './open'

/** The saves the panel offers. Each name stands for one server action, which checks the person and the record again. */
export type PanelForm = 'take' | 'assign' | 'qualify' | 'quote' | 'follow-up' | 'quotation' | 'convert' | 'order' | 'sap' | 'close-lead'

export interface PanelField {
  name: string
  label: string
  type: 'text' | 'date' | 'textarea' | 'select'
  value?: string
  hint?: string
  required?: boolean
  min?: number
  max?: number
  pattern?: string
  options?: { value: string; label: string }[]
}

export interface PanelAction {
  key: string
  form: PanelForm
  label: string
  hidden: Record<string, string>
  fields?: PanelField[]
  /** The one solid button of the panel. */
  main?: boolean
  /** Closed behind this line until the person opens it. */
  under?: string
}

export interface PanelLink { label: string; href: string }

/** One record as the panel shows it: what it is, what is next, the facts for that step, and the saves this person may make. */
export interface RecordDetail extends OpenRecord {
  number: string | null
  title: string
  badges: { text: string; status: string }[]
  step: NextStep | null
  /** What the person has to know before the save. "severe" stands out in red, as on the full page. */
  warnings: { text: string; link?: PanelLink; severe?: boolean }[]
  /** The next step is on the full page, because it needs more fields than the panel holds. */
  mainLink?: PanelLink
  facts: { label: string; value: string; href?: string }[]
  text?: { label: string; value: string }
  lines?: { label: string; empty: string; rows: { title: string; detail?: string; amount?: string; href?: string }[]; total?: string }
  actions: PanelAction[]
  links: PanelLink[]
}

const day = (value: string | null | undefined) => value ? formatCalendarDay(value, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Not set'
const money = (amount: number, currency = 'PHP') => new Intl.NumberFormat('en-PH', { style: 'currency', currency }).format(amount)
const words = (text: string) => text.replaceAll('_', ' ')
type Named = { id: string; full_name: string }
/** The solid button first, what is folded away last. */
const inOrder = (actions: PanelAction[]) => [...actions].sort((a, b) => (a.main ? 0 : a.under ? 2 : 1) - (b.main ? 0 : b.under ? 2 : 1))

function contactFacts(contact: Pick<Contact, 'full_name' | 'job_title' | 'email' | 'phone'> | null): RecordDetail['facts'] {
  if (!contact) return [{ label: 'Contact', value: 'Not recorded' }]
  return [
    { label: 'Contact', value: [contact.full_name, contact.job_title].filter(Boolean).join(', ') },
    ...(contact.email ? [{ label: 'Email', value: contact.email, href: `mailto:${contact.email}` }] : []),
    ...(contact.phone ? [{ label: 'Phone', value: contact.phone, href: `tel:${contact.phone.replace(/[^+0-9]/g, '')}` }] : []),
  ]
}

function customerFact(profile: Profile, customer: Pick<Customer, 'id' | 'name'> | null): RecordDetail['facts'][number] {
  return { label: 'Customer', value: customer?.name ?? 'Not available to you', href: customer && canViewCustomers(profile.role) ? `/customers/${customer.id}` : undefined }
}

const REASON = { name: 'reason', type: 'textarea' as const, required: true, min: 5, max: 500 }

export function describeLead(profile: Profile, facts: {
  lead: Inquiry
  importKind: string | null
  /** A registration of the sales form names the course and the people, so it needs no Qualify step. */
  isRegistration?: boolean
  customer: Customer | null
  contact: Contact | null
  course: { code: string; title: string } | null
  owner: Named | null
  quotation: Pick<Quotation, 'id' | 'quotation_number'> | null
  order: Pick<SalesOrder, 'id' | 'order_number'> | null
  /** The sales people a supervisor chooses from. Empty for everyone else. */
  sales: Named[]
  today: string
}): RecordDetail {
  const { lead, quotation, order, customer } = facts
  const isOrder = facts.importKind === 'order'
  const isRegistration = facts.isRegistration === true
  const open = !['won', 'lost'].includes(lead.status)
  const mayWork = lead.owner_id !== null && canManageLead(profile, lead.owner_id)
  const unassigned = isUnassignedLead(lead)
  const hidden = { inquiry_id: lead.id }
  const owners = { name: 'owner_id', label: lead.owner_id ? 'New Sales owner' : 'Sales owner', type: 'select' as const, required: true, value: lead.owner_id ?? '', options: [{ value: '', label: 'Choose owner' }, ...facts.sales.map((item) => ({ value: item.id, label: item.full_name }))] }
  const actions: PanelAction[] = []
  if (unassigned && canTakeLeads(profile)) actions.push({ key: 'take', form: 'take', label: 'Take this lead', hidden, main: !canAssignLeads(profile) })
  if (canAssignLeads(profile) && canReassignInquiry(lead)) actions.push({ key: 'assign', form: 'assign', label: lead.owner_id ? 'Save owner' : 'Assign', hidden, fields: [owners], main: unassigned, under: lead.owner_id ? 'Change the Sales owner' : undefined })
  if (mayWork && lead.status === 'new' && !isOrder && !isRegistration) actions.push({ key: 'qualify', form: 'qualify', label: 'Qualify', hidden, main: true })
  if (mayWork && !quotation && (lead.status === 'qualified' || ((isOrder || isRegistration) && lead.status === 'new'))) actions.push({ key: 'quote', form: 'quote', label: 'Create quote', hidden, main: true })
  const overdue = isOverdueInquiry(lead, facts.today)
  if (mayWork && open) actions.push({
    key: 'follow-up', form: 'follow-up', label: 'Save follow-up', hidden, under: overdue ? undefined : 'Next action and follow-up date',
    fields: [
      { name: 'next_action', label: 'Next action', type: 'text', value: lead.next_action ?? '', min: 3, max: 300 },
      { name: 'follow_up_on', label: 'Follow-up date', type: 'date', value: lead.follow_up_on ?? '' },
    ],
  })
  if (mayWork && open) actions.push({ key: 'lost', form: 'close-lead', label: 'Close as lost', hidden, fields: [{ ...REASON, label: 'Reason', max: 1000 }], under: 'Close this lead as lost' })
  const mayOpenQuote = canViewSales(profile.role) || canApproveDiscount(profile)
  const links: PanelLink[] = [
    ...(quotation && mayOpenQuote ? [{ label: `Open ${displayNumber('Q', quotation.quotation_number)}`, href: recordHref({ kind: 'quote', id: quotation.id }) }] : []),
    ...(order ? [{ label: `Open ${displayNumber('ORD', order.order_number)}`, href: recordHref({ kind: 'order', id: order.id }) }] : []),
  ]
  const needsSap = mayWork && open && customer && !customer.sap_customer_number
  return {
    kind: 'lead', id: lead.id, number: displayNumber('INQ', lead.inquiry_number), title: customer?.name ?? 'Lead',
    badges: [
      { text: lead.status, status: lead.status },
      ...(unassigned ? [{ text: 'Unassigned', status: 'pending' }] : []),
      ...(overdue ? [{ text: 'Follow-up overdue', status: 'returned' }] : []),
      { text: isOrder ? 'Webshop order' : facts.importKind === 'enquiry' ? 'Online enquiry' : isRegistration ? 'Sales form registration' : lead.channel ? LEAD_CHANNELS[lead.channel] : 'Channel not recorded', status: 'none' },
    ],
    step: leadNextStep(lead, { isOrder, isRegistration, hasQuotation: Boolean(quotation) }),
    warnings: needsSap ? [{ text: 'This customer has no SAP number yet. The order needs it.', link: { label: 'Open customer', href: `/customers/${customer.id}` } }] : [],
    facts: [
      { label: 'Sales owner', value: lead.owner_id ? facts.owner?.full_name ?? 'Former sales member' : 'Unassigned' },
      { label: 'Follow-up', value: [day(lead.follow_up_on), lead.next_action].filter(Boolean).join(' · ') },
      { label: 'Course', value: facts.course ? `${facts.course.code} · ${facts.course.title}` : isOrder ? 'See the webshop order' : 'To confirm' },
      { label: 'Participants', value: lead.participant_estimate ? String(lead.participant_estimate) : isOrder ? 'See the webshop order' : 'Not recorded' },
      ...contactFacts(facts.contact),
      ...(lead.closed_reason ? [{ label: 'Closed because', value: lead.closed_reason }] : []),
    ],
    text: { label: 'Requirement', value: lead.requirement_summary },
    actions: inOrder(actions), links,
  }
}

type LineFacts = Pick<QuotationLine, 'course_id' | 'participant_count' | 'unit_price' | 'currency' | 'learning_type'>

function lineRows<Line extends LineFacts>(lines: Line[], courseName: Map<string, string>, price: (line: Line) => string = () => '') {
  return lines.map((line) => ({
    title: courseName.get(line.course_id) ?? 'Course no longer active',
    detail: [`${line.participant_count} × ${money(Number(line.unit_price), line.currency)}`, price(line)].filter(Boolean).join(' · '),
    amount: money(Number(line.unit_price) * line.participant_count, line.currency),
  }))
}

export function describeQuotation(profile: Profile, facts: {
  quotation: Quotation
  /** The moment the figures were read at. A decision counts for these figures only. */
  seenAt: string | null
  lines: QuotationLine[]
  courseName: Map<string, string>
  customer: Customer | null
  contact: Contact | null
  owner: Named | null
  order: Pick<SalesOrder, 'id' | 'order_number'> | null
  rejection: { reason: string } | null
  /** The total of the webshop order behind this quotation, without VAT. Null when there is none. */
  webshopTotal: number | null
  today: string
}): RecordDetail {
  const { quotation, lines, order, customer } = facts
  const mayEdit = canWriteSales(profile)
  const mayDecide = canApproveDiscount(profile) && quotation.owner_id !== profile.id && quotation.approval_status === 'pending'
  const pricing = quotationPricing(lines, Number(quotation.discount_percent))
  const hidden = { quotation_id: quotation.id }
  const page = recordHref({ kind: 'quote', id: quotation.id })
  const actions: PanelAction[] = []
  // A zero price needs a written reason, and that field is on the full page.
  const lacksReason = pricing.complimentary && !quotation.complimentary_reason
  const discount = Number(quotation.discount_percent)
  const totals = totalsByCurrency(lines, discount)
  const { subtotal } = quotationTotals(lines, discount)
  // A course that is missing from the catalogue is missing here too. It is added on the full page.
  const differs = differsFromWebshop(facts.webshopTotal, subtotal)
  if (mayEdit && quotation.status === 'draft' && quotation.approval_status !== 'pending' && lines.length && !lacksReason && !differs) actions.push({ key: 'submit', form: 'quotation', label: 'Submit quotation', hidden: { ...hidden, transition: 'submit' }, main: quotation.approval_status !== 'rejected' })
  if (mayEdit && quotation.status === 'sent') actions.push({ key: 'accept', form: 'quotation', label: 'Record customer acceptance', hidden: { ...hidden, transition: 'accept' }, main: true })
  if (mayEdit && quotation.status === 'sent') actions.push({ key: 'decline', form: 'quotation', label: 'Record as declined', hidden: { ...hidden, transition: 'decline' }, fields: [{ ...REASON, label: 'Reason', max: 1000 }], under: 'The customer declined' })
  if (mayEdit && quotation.status === 'accepted' && !order) actions.push({ key: 'convert', form: 'convert', label: 'Create order', hidden, main: true })
  if (mayDecide && !lacksReason) actions.push({ key: 'approve', form: 'quotation', label: 'Approve and issue', hidden: { ...hidden, transition: 'approve', seen_at: facts.seenAt ?? '' }, main: true })
  if (mayDecide) actions.push({ key: 'reject', form: 'quotation', label: 'Reject price', hidden: { ...hidden, transition: 'reject', seen_at: facts.seenAt ?? '' }, fields: [{ ...REASON, label: 'Rejection reason' }], under: 'Reject this price' })
  const draftNeedsPage = mayEdit && quotation.status === 'draft' && quotation.approval_status !== 'pending' && !actions.some((item) => item.main)
  const priceNote = quotation.approval_status === 'rejected' && facts.rejection ? `Rejected: ${facts.rejection.reason}`
    : quotation.approval_status === 'pending' ? `${APPROVAL_BASIS_TEXT[pricing.basis === 'within_limit' ? 'discount_above_limit' : pricing.basis]}${quotation.complimentary_reason ? ` Reason given: ${quotation.complimentary_reason}` : lacksReason ? ' The reason is still missing.' : ''}` : null
  const status = shownQuotationStatus(quotation, facts.today)
  const mayContinue = ['draft', 'sent', 'accepted'].includes(quotation.status)
  const listed = lines.some((line) => lineDiscount(line, discount) !== null)
  const belowList = (line: QuotationLine) => {
    const below = lineDiscount(line, discount)
    if (below === null) return 'no approved list price'
    return `list ${money(Number(line.list_price), line.currency)}, ${below > 0 ? `net ${below}% below` : 'net at or above list'}`
  }
  return {
    kind: 'quote', id: quotation.id, number: displayNumber('Q', quotation.quotation_number), title: facts.customer?.name ?? 'Quotation',
    badges: [
      { text: status, status },
      ...(quotation.approval_status === 'not_required' ? [] : [{ text: quotation.approval_status === 'pending' ? 'Price waits for approval' : `Price ${quotation.approval_status}`, status: quotation.approval_status }]),
    ],
    step: quotationNextStep(quotation, { lineCount: lines.length, hasOrder: Boolean(order), today: facts.today }),
    warnings: [
      ...(differs ? [{ text: `The webshop order total is ${money(facts.webshopTotal!)} excluding VAT. This quotation adds up to ${money(subtotal)}. A course missing from the catalogue is not added automatically.`, link: { label: 'Compare on the full page', href: page }, severe: true }] : []),
      ...(priceNote ? [{ text: priceNote }] : []),
      ...(mayEdit && customer && !customer.sap_customer_number && mayContinue ? [{ text: 'This customer has no SAP number. Operations receives the order only with the number.', link: { label: 'Open customer', href: `/customers/${customer.id}` } }] : []),
      ...(mayEdit && !order && !quotation.contact_id && mayContinue ? [{ text: 'No customer contact yet. Operations receives the order only with a contact.', link: { label: 'Choose the contact', href: page } }] : []),
    ],
    mainLink: draftNeedsPage ? { label: lines.length ? 'Correct the quotation' : 'Add course lines', href: page } : undefined,
    facts: [
      customerFact(profile, facts.customer),
      { label: 'Sales owner', value: facts.owner?.full_name ?? 'Former sales member' },
      { label: 'Valid until', value: day(quotation.valid_until) },
      { label: 'Discount', value: discount > 0 ? [`${discount}%`, ...totals.map((sum) => `−${money(sum.discount, sum.currency)}`)].join(', ') : 'None' },
      ...(lines.length ? [{ label: 'Against list price', value: listed ? `${pricing.effective > 0 ? `${pricing.effective}% below` : 'At or above'}${pricing.missingReference ? ', not every line has a list price' : ''}` : 'No approved list price' }] : []),
      ...contactFacts(facts.contact),
      ...(quotation.closed_reason ? [{ label: 'Declined because', value: quotation.closed_reason }] : []),
    ],
    lines: { label: 'Course lines', empty: 'No course line yet.', rows: lineRows(lines, facts.courseName, belowList), total: totals.map((sum) => money(sum.total, sum.currency)).join(' + ') || undefined },
    actions: inOrder(actions),
    links: order ? [{ label: `Open ${displayNumber('ORD', order.order_number)}`, href: recordHref({ kind: 'order', id: order.id }) }] : [],
  }
}

export function describeOrder(profile: Profile, facts: {
  order: SalesOrder
  lines: LineFacts[]
  courseName: Map<string, string>
  customer: Customer | null
  contact: Contact | null
  names: Map<string, string>
}): RecordDetail {
  const { order, customer } = facts
  const operates = profile.role === 'operations' || profile.role === 'administrator'
  const hidden = { order_id: order.id }
  const takesOver = Boolean(order.operations_target_id) && order.operations_target_id !== profile.id
  const target = order.operations_target_id ? facts.names.get(order.operations_target_id) ?? 'a colleague' : null
  const actions: PanelAction[] = []
  if (operates && order.status === 'pending_operations') {
    actions.push({ key: 'accept', form: 'order', label: takesOver ? 'Take over and accept' : 'Accept handoff', hidden: { ...hidden, transition: 'accept' }, main: true, fields: takesOver ? [{ ...REASON, label: 'Why you take this handoff', hint: `addressed to ${target}` }] : undefined })
    actions.push({ key: 'return', form: 'order', label: 'Return to Sales', hidden: { ...hidden, transition: 'return' }, fields: [{ ...REASON, label: 'Correction required' }], under: 'Return for correction' })
  }
  if (operates && order.status === 'with_operations') actions.push({ key: 'start', form: 'order', label: 'Start fulfillment', hidden: { ...hidden, transition: 'start' }, main: true })
  if (operates && order.status === 'fulfillment') actions.push({ key: 'complete', form: 'order', label: 'Complete order', hidden: { ...hidden, transition: 'complete' }, main: true })
  const prepares = canWriteSales(profile) && ['draft', 'returned'].includes(order.status)
  const missing = [customer?.sap_customer_number ? null : 'SAP number', order.contact_id ? null : 'contact', order.requested_start_date ? null : 'start date', order.delivery_notes ? null : 'delivery notes'].filter(Boolean)
  const totals = totalsByCurrency(facts.lines)
  return {
    kind: 'order', id: order.id, number: displayNumber('ORD', order.order_number), title: customer?.name ?? 'Order',
    badges: [{ text: words(order.status), status: order.status }],
    step: orderNextStep(order),
    warnings: [
      ...(['returned', 'cancelled'].includes(order.status) && order.operations_note ? [{ text: `${order.status === 'returned' ? 'Returned' : 'Cancelled'}: ${order.operations_note}`, severe: true }] : []),
      ...(prepares && missing.length ? [{ text: `Still missing: ${missing.join(', ')}.` }] : []),
    ],
    mainLink: prepares ? { label: order.status === 'returned' ? 'Correct the order' : 'Prepare the order', href: recordHref({ kind: 'order', id: order.id }) } : undefined,
    facts: [
      customerFact(profile, customer),
      { label: 'Requested start', value: day(order.requested_start_date) },
      { label: 'Sales owner', value: facts.names.get(order.sales_owner_id) ?? 'Former sales member' },
      { label: 'Operations', value: order.operations_owner_id ? facts.names.get(order.operations_owner_id) ?? 'A colleague' : target ? `Addressed to ${target}` : 'Shared queue' },
      { label: 'SAP number', value: customer?.sap_customer_number ?? 'Not recorded' },
      ...contactFacts(facts.contact),
    ],
    text: order.delivery_notes ? { label: 'Delivery notes', value: order.delivery_notes } : undefined,
    lines: { label: 'Course lines', empty: 'No course line yet.', rows: lineRows(facts.lines, facts.courseName), total: totals.map((sum) => money(sum.total, sum.currency)).join(' + ') || undefined },
    actions: inOrder(actions),
    links: [],
  }
}

export function describeCustomer(profile: Profile, facts: {
  customer: Customer
  contacts: Contact[]
  leads: Pick<Inquiry, 'id' | 'inquiry_number' | 'status' | 'requirement_summary' | 'follow_up_on'>[]
  quotations: Pick<Quotation, 'id' | 'quotation_number' | 'status' | 'approval_status' | 'valid_until'>[]
  orders: Pick<SalesOrder, 'id' | 'order_number' | 'status'>[]
  today: string
}): RecordDetail {
  const { customer } = facts
  const mayWrite = canWriteSales(profile)
  const mayOpenQuote = canViewSales(profile.role) || canApproveDiscount(profile)
  const active = facts.contacts.filter((item) => item.is_active)
  const stage = customerStage(customer, facts.orders.length)
  const attention = customerAttention({ sapNumber: customer.sap_customer_number, ownCompany: customer.is_own_company, activeContacts: active.length, inquiries: facts.leads, quotations: facts.quotations, orders: facts.orders, upcomingSessions: 0, today: facts.today })
  // What is open now. The full page holds the history.
  const rows = [
    ...facts.leads.filter((item) => !['won', 'lost'].includes(item.status)).map((item) => ({ title: displayNumber('INQ', item.inquiry_number), detail: `${item.status} · ${item.requirement_summary.length > 70 ? `${item.requirement_summary.slice(0, 70)}…` : item.requirement_summary}`, href: recordHref({ kind: 'lead', id: item.id }) })),
    ...facts.quotations.filter((item) => ['draft', 'sent'].includes(item.status)).map((item) => ({ title: displayNumber('Q', item.quotation_number), detail: `Quotation · ${item.approval_status === 'pending' ? 'price waits for approval' : shownQuotationStatus(item, facts.today)}`, href: mayOpenQuote ? recordHref({ kind: 'quote', id: item.id }) : undefined })),
    ...facts.orders.filter((item) => !['completed', 'cancelled'].includes(item.status)).map((item) => ({ title: displayNumber('ORD', item.order_number), detail: `Order · ${words(item.status)}`, href: recordHref({ kind: 'order', id: item.id }) })),
  ]
  return {
    kind: 'customer', id: customer.id, number: customer.sap_customer_number ? `SAP ${customer.sap_customer_number}` : null, title: customer.name,
    badges: [
      { text: STAGE_LABELS[stage], status: stage === 'archived' ? 'archived' : stage === 'customer' ? 'active' : 'new' },
      ...attention.filter((item) => item.urgent).map((item) => ({ text: item.label, status: 'returned' })),
    ],
    step: null, warnings: [],
    facts: [
      { label: 'SAP number', value: customer.sap_customer_number ?? (customer.is_own_company ? 'Not needed, own company' : 'Not recorded') },
      { label: 'Industry', value: customer.industry ?? 'Not recorded' },
      { label: 'Email domain', value: customer.email_domain ?? 'Not recorded' },
      ...contactFacts(active[0] ?? null),
      ...(active.length > 1 ? [{ label: 'More contacts', value: `${active.length - 1} more`, href: customerReturnPath(customer.id, 'contacts') }] : []),
      ...(customer.address ? [{ label: 'Address', value: customer.address }] : []),
    ],
    lines: { label: 'Open now', empty: 'Nothing is open for this customer.', rows: rows.slice(0, 8), total: rows.length > 8 ? `${rows.length - 8} more on the full page` : undefined },
    actions: mayWrite && !customer.sap_customer_number && !customer.is_own_company && stage !== 'archived' ? [{ key: 'sap', form: 'sap', label: 'Save SAP number', hidden: { customer_id: customer.id }, main: facts.orders.length > 0, fields: [{ name: 'sap_customer_number', label: 'SAP customer number', type: 'text', required: true, pattern: '[0-9]{5,10}', hint: '5 to 10 digits' }], under: facts.orders.length ? undefined : 'Add the SAP number' }] : [],
    links: mayWrite && stage !== 'archived' ? [
      { label: 'New inquiry', href: `/sales?new=1&customer=${customer.id}` },
      ...(active.length ? [] : [{ label: 'Add a contact', href: `${customerReturnPath(customer.id, 'contacts')}&add=contact#tab-title` }]),
    ] : [],
  }
}
