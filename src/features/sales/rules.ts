import type { Inquiry, LeadChannel, OrderLine, QuotationLine } from './types'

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

// Ownership is part of the quotation key, so it is fixed once a quotation exists.
export function canReassignInquiry(inquiry: Inquiry): boolean {
  return inquiry.status === 'new' || inquiry.status === 'qualified'
}

export function quotationTotals(lines: QuotationLine[], discountPercent: number) {
  const subtotal = lines.reduce((sum, line) => sum + Number(line.unit_price) * line.participant_count, 0)
  const discount = subtotal * (Number(discountPercent) / 100)
  return { subtotal, discount, total: subtotal - discount }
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
