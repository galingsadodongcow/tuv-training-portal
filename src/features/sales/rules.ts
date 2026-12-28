import type { ApprovalBasis, Inquiry, LeadChannel, OrderLine, PublicSessionOption, Quotation, QuotationLine, SalesOrder } from './types'

export const LEAD_CHANNELS: Record<LeadChannel, string> = {
  webshop: 'Webshop',
  shared_mailbox: 'Shared mailbox',
  referral: 'Personal referral',
  social_media: 'Social media',
  sales_form: 'Sales form',
}

export function isLeadChannel(value: string): value is LeadChannel {
  return Object.hasOwn(LEAD_CHANNELS, value)
}

export function isSapCustomerNumber(value: string): boolean {
  return /^[0-9]{5,10}$/.test(value)
}

export function isUnassignedLead(inquiry: Inquiry): boolean {
  return inquiry.status === 'new' && inquiry.owner_id === null
}

// A closed lead keeps its owner. The database also refuses completed and cancelled orders.
export function canReassignInquiry(inquiry: Inquiry): boolean {
  return inquiry.status !== 'lost'
}

const FIELD_RULES: [string, string][] = [
  ['quotation_lines_currency', 'Enter a currency code of three letters, for example PHP.'],
  ['quotation_lines_unit_price', 'Enter the unit price as zero or more.'],
  ['quotation_lines_participant_count', 'Enter the participants as a whole number above zero.'],
  ['inquiries_next_action', 'Write the next action in 3 to 300 characters.'],
  ['inquiries_requirement_summary', 'Describe the training requirement in 5 to 1,000 characters.'],
  ['inquiries_participant_estimate', 'Enter the participant estimate as a whole number above zero.'],
  ['contacts_phone', 'Enter the phone number in 7 to 40 characters.'],
  ['contacts_email', 'Enter a complete email address, for example name@company.com.'],
  ['contacts_full_name', 'Enter the contact name in 2 to 120 characters.'],
  ['contacts_job_title', 'Enter the job title in 2 to 100 characters.'],
  ['customers_email_domain', 'Enter the email domain without a name or an address, for example company.com.'],
  ['customers_name', 'Enter the company name in 2 to 160 characters.'],
  ['customers_address', 'Enter the address in 3 to 500 characters.'],
  ['customers_industry', 'Enter the industry in 2 to 100 characters.'],
  ['customers_sap_customer_number', 'Enter the SAP customer number as 5 to 10 digits.'],
  ['orders_delivery_notes', 'Write the delivery notes in 10 to 1,000 characters.'],
]

/** Names the field and its rule for a value that the database refused. */
export function constraintMessage(message: string): string {
  const name = /check constraint "([^"]+)"/.exec(message)?.[1] ?? ''
  return FIELD_RULES.find(([start]) => name.startsWith(start))?.[1] ?? 'One value is too short, too long or not allowed. Check the fields and save again.'
}

export const PRICE_CHANGED = 'This quotation changed after you opened the page. Review it again.'

/** True when the quotation moved on since the page showed it, or when the page does not say what it showed. */
export function isStalePrice(seen: string, now: string | null | undefined): boolean {
  return !seen || !now || seen !== now
}

/** One total per currency. Amounts of different currencies are never added together. */
export function totalsByCurrency(lines: Pick<QuotationLine, 'unit_price' | 'participant_count' | 'currency'>[], discountPercent = 0) {
  const sums = new Map<string, number>()
  for (const line of lines) sums.set(line.currency, (sums.get(line.currency) ?? 0) + Number(line.unit_price) * line.participant_count)
  return [...sums].map(([currency, subtotal]) => {
    const discount = subtotal * (Number(discountPercent) / 100)
    return { currency, subtotal, discount, total: subtotal - discount }
  })
}

export function quotationTotals(lines: QuotationLine[], discountPercent: number) {
  const subtotal = lines.reduce((sum, line) => sum + Number(line.unit_price) * line.participant_count, 0)
  const discount = subtotal * (Number(discountPercent) / 100)
  return { subtotal, discount, total: subtotal - discount }
}

/** True when a quotation does not add up to the webshop order behind it, both without VAT. */
export function differsFromWebshop(webshopTotal: number | null, subtotal: number): webshopTotal is number {
  return webshopTotal !== null && Math.abs(webshopTotal - subtotal) >= 0.01
}

/** The limit a Sales user may grant alone. Above it the Manager decides. The database enforces the same value. */
export const DISCOUNT_LIMIT_PERCENT = 10

const cents = (amount: number) => Math.round(amount * 100) / 100

/** What the customer pays per seat: the unit price less the quotation discount. */
export function netUnitPrice(unitPrice: number, discountPercent: number): number {
  return cents(Number(unitPrice) * (1 - Number(discountPercent) / 100))
}

/** How far a line sells below its approved list price, in percent. Null when the line has no approved list price. */
export function lineDiscount(line: Pick<QuotationLine, 'unit_price' | 'list_price'>, discountPercent: number): number | null {
  if (line.list_price === null || line.list_price === undefined) return null
  const list = Number(line.list_price)
  if (list === 0) return 0
  return cents((1 - netUnitPrice(line.unit_price, discountPercent) / list) * 100)
}

export interface QuotationPricing { effective: number; missingReference: boolean; complimentary: boolean; basis: ApprovalBasis }

/** The same price facts the database computes: a price cut and a percent discount count once, as one net price. */
export function quotationPricing(lines: Pick<QuotationLine, 'unit_price' | 'list_price'>[], discountPercent: number): QuotationPricing {
  const discounts = lines.map((line) => lineDiscount(line, discountPercent))
  const known = discounts.filter((value): value is number => value !== null)
  const effective = Math.max(0, ...known)
  // Decided on the exact amounts: one cent under 90% of the list price is already above the limit.
  const aboveLimit = lines.some((line) => Number(line.list_price ?? 0) > 0 && Math.round(netUnitPrice(line.unit_price, discountPercent) * 100) * 100 < Math.round(Number(line.list_price) * 100) * (100 - DISCOUNT_LIMIT_PERCENT))
  const missingReference = discounts.some((value) => value === null)
  const complimentary = lines.some((line) => netUnitPrice(line.unit_price, discountPercent) === 0 && Number(line.list_price ?? 1) > 0)
  const basis: ApprovalBasis = complimentary ? 'complimentary' : aboveLimit ? 'discount_above_limit' : missingReference ? 'no_list_price' : 'within_limit'
  return { effective, missingReference, complimentary, basis }
}

export const APPROVAL_BASIS_TEXT: Record<ApprovalBasis, string> = {
  within_limit: 'Within the 10% limit. No approval is needed.',
  discount_above_limit: 'The net price is more than 10% below the approved list price. The Manager decides.',
  no_list_price: 'A line has no approved list price. The Manager decides.',
  complimentary: 'Complimentary training (zero price). The Manager decides, with the stated reason.',
}

export function orderTotal(lines: OrderLine[]) {
  return lines.reduce((sum, line) => sum + Number(line.unit_price) * line.participant_count, 0)
}

export function isOverdueInquiry(inquiry: Inquiry, today: string): boolean {
  return Boolean(
    inquiry.follow_up_on
    && inquiry.follow_up_on < today
    && !['won', 'lost'].includes(inquiry.status),
  )
}

export function displayNumber(prefix: 'INQ' | 'Q' | 'ORD' | 'SES', value: number): string {
  return `${prefix}-${String(value).padStart(5, '0')}`
}

/** The one next step of a record and who holds it. Shown at the top of the record page. */
export interface NextStep { text: string; holder: 'Sales' | 'Sales Supervisor' | 'Manager' | 'Operations' | 'Customer' | null }

export function leadNextStep(inquiry: Pick<Inquiry, 'status' | 'owner_id'>, facts: { isOrder: boolean; isRegistration?: boolean; hasQuotation: boolean }): NextStep {
  if (inquiry.status === 'won') return { text: 'Won. Follow the order.', holder: null }
  if (inquiry.status === 'lost') return { text: 'Lost. No step is open.', holder: null }
  if (inquiry.owner_id === null) return { text: 'Give this lead a Sales owner.', holder: 'Sales' }
  if (facts.hasQuotation || inquiry.status === 'quoted') return { text: 'Work on the quotation.', holder: 'Sales' }
  if (inquiry.status === 'new' && !facts.isOrder && !facts.isRegistration) return { text: 'Qualify the lead.', holder: 'Sales' }
  return { text: 'Create the quotation.', holder: 'Sales' }
}

/** The status a person reads. A sent quotation is expired from the day after its validity date. The record itself stays sent, so a late yes still counts. */
export function shownQuotationStatus(quotation: Pick<Quotation, 'status' | 'valid_until'>, today: string): Quotation['status'] {
  return quotation.status === 'sent' && quotation.valid_until && quotation.valid_until < today ? 'expired' : quotation.status
}

export function quotationNextStep(quotation: Pick<Quotation, 'status' | 'approval_status' | 'valid_until'>, facts: { lineCount: number; hasOrder: boolean; today: string }): NextStep {
  if (quotation.approval_status === 'pending') return { text: 'Decide the price of this quotation.', holder: 'Manager' }
  if (quotation.status === 'draft') {
    if (facts.lineCount === 0) return { text: 'Add at least one course line.', holder: 'Sales' }
    if (quotation.approval_status === 'rejected') return { text: 'Raise the net price to within 10% of the list price, then submit again.', holder: 'Sales' }
    return { text: 'Submit the quotation.', holder: 'Sales' }
  }
  if (shownQuotationStatus(quotation, facts.today) === 'expired' && quotation.status === 'sent') return { text: 'The validity date has passed. Ask the customer, then record the acceptance or the decline.', holder: 'Sales' }
  if (quotation.status === 'sent') return { text: 'Wait for the customer, then record the acceptance or the decline.', holder: 'Customer' }
  if (quotation.status === 'accepted') return facts.hasOrder ? { text: 'Follow the order.', holder: null } : { text: 'Create the order.', holder: 'Sales' }
  return { text: `${quotation.status === 'declined' ? 'Declined' : 'Expired'}. No step is open.`, holder: null }
}

/** True when a session of the order was cancelled and the line holds no other seat yet. */
export function lostItsSession(lines: { id: string; session_id: string | null }[], sessions: { id: string; status: string }[], reservations: { order_line_id: string; status: string }[]): boolean {
  return lines.some((line) => sessions.some((item) => item.id === line.session_id && item.status === 'cancelled') && !reservations.some((item) => item.order_line_id === line.id && item.status !== 'released'))
}

/** A line of a cancelled public session without other seats. Operations books it on another published session. */
export function needsAnotherSession(line: { id: string; session_id: string | null; delivery_intent: string }, sessions: { id: string; status: string }[], reservations: { order_line_id: string; status: string }[]): boolean {
  return line.delivery_intent === 'existing_session' && lostItsSession([line], sessions, reservations)
}

/** Published public sessions of the same course and modality that have not started, earliest first. */
export function sessionsForRebooking<T extends Pick<PublicSessionOption, 'course_id' | 'learning_type' | 'offering_type' | 'publication_status' | 'status' | 'starts_at'>>(line: { course_id: string; learning_type: string }, sessions: T[], now: Date): T[] {
  return sessions
    .filter((item) => item.course_id === line.course_id && item.learning_type === line.learning_type && item.offering_type === 'public' && item.publication_status === 'published' && ['scheduled', 'open'].includes(item.status) && new Date(item.starts_at) > now)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
}

export function orderNextStep(order: Pick<SalesOrder, 'status'>, lostSession = false): NextStep {
  if (lostSession && ['with_operations', 'fulfillment'].includes(order.status)) return { text: 'The session was cancelled. Agree on new dates with the customer and book the line again.', holder: 'Operations' }
  if (order.status === 'draft') return { text: 'Fill in the handoff facts, then send to Operations.', holder: 'Sales' }
  if (order.status === 'returned') return { text: 'Correct what Operations asked for, then send again.', holder: 'Sales' }
  if (order.status === 'pending_operations') return { text: 'Accept the handoff or return the order with a reason.', holder: 'Operations' }
  if (order.status === 'with_operations') return { text: 'Start fulfillment.', holder: 'Operations' }
  if (order.status === 'fulfillment') return { text: 'Deliver, then complete the order.', holder: 'Operations' }
  return { text: `${order.status === 'completed' ? 'Completed' : 'Cancelled'}. No step is open.`, holder: null }
}
