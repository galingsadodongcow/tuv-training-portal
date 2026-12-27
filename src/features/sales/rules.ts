import type { ApprovalBasis, Inquiry, LeadChannel, OrderLine, Quotation, QuotationLine, SalesOrder } from './types'

export const LEAD_CHANNELS: Record<LeadChannel, string> = {
  webshop: 'Webshop',
  shared_mailbox: 'Shared mailbox',
  referral: 'Personal referral',
  social_media: 'Social media',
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

export function quotationTotals(lines: QuotationLine[], discountPercent: number) {
  const subtotal = lines.reduce((sum, line) => sum + Number(line.unit_price) * line.participant_count, 0)
  const discount = subtotal * (Number(discountPercent) / 100)
  return { subtotal, discount, total: subtotal - discount }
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
export interface NextStep { text: string; holder: 'Sales' | 'Sales Supervisor' | 'Business Owner' | 'Operations' | 'Customer' | null }

export function leadNextStep(inquiry: Pick<Inquiry, 'status' | 'owner_id'>, facts: { isOrder: boolean; hasQuotation: boolean }): NextStep {
  if (inquiry.status === 'won') return { text: 'Won. Follow the order.', holder: null }
  if (inquiry.status === 'lost') return { text: 'Lost. No step is open.', holder: null }
  if (inquiry.owner_id === null) return { text: 'Give this lead a Sales owner.', holder: 'Sales' }
  if (facts.hasQuotation) return { text: 'Work on the quotation.', holder: 'Sales' }
  if (inquiry.status === 'new' && !facts.isOrder) return { text: 'Qualify the lead.', holder: 'Sales' }
  return { text: 'Create the quotation.', holder: 'Sales' }
}

export function quotationNextStep(quotation: Pick<Quotation, 'status' | 'approval_status'>, facts: { lineCount: number; hasOrder: boolean }): NextStep {
  if (quotation.approval_status === 'pending') return { text: 'Decide the price below the approved list price.', holder: 'Business Owner' }
  if (quotation.status === 'draft') {
    if (facts.lineCount === 0) return { text: 'Add at least one course line.', holder: 'Sales' }
    if (quotation.approval_status === 'rejected') return { text: 'Raise the net price to within 10% of the list price, then submit again.', holder: 'Sales' }
    return { text: 'Submit the quotation.', holder: 'Sales' }
  }
  if (quotation.status === 'sent') return { text: 'Wait for the customer, then record the acceptance.', holder: 'Customer' }
  if (quotation.status === 'accepted') return facts.hasOrder ? { text: 'Follow the order.', holder: null } : { text: 'Create the order.', holder: 'Sales' }
  return { text: `${quotation.status === 'declined' ? 'Declined' : 'Expired'}. No step is open.`, holder: null }
}

export function orderNextStep(order: Pick<SalesOrder, 'status'>): NextStep {
  if (order.status === 'draft') return { text: 'Fill in the handoff facts, then send to Operations.', holder: 'Sales' }
  if (order.status === 'returned') return { text: 'Correct what Operations asked for, then send again.', holder: 'Sales' }
  if (order.status === 'pending_operations') return { text: 'Accept the handoff or return the order with a reason.', holder: 'Operations' }
  if (order.status === 'with_operations') return { text: 'Start fulfillment.', holder: 'Operations' }
  if (order.status === 'fulfillment') return { text: 'Deliver, then complete the order.', holder: 'Operations' }
  return { text: `${order.status === 'completed' ? 'Completed' : 'Cancelled'}. No step is open.`, holder: null }
}
