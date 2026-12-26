import type { WebshopEnquiry } from './parseWebshopEmail'
import type { StoredOrder } from './types'

export function formatMoney(value: number | null): string {
  return value === null ? 'Not found' : new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(value)
}

function received(value: string | null): string {
  return value ? new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }).format(new Date(value)) : 'Not found'
}

function Facts({ items }: { items: [label: string, value: string, wide?: boolean][] }) {
  return <dl className="detail-grid">{items.map(([label, value, wide]) => <div key={label} className={wide ? 'detail-wide' : undefined}><dt>{label}</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{value || 'Not given'}</dd></div>)}</dl>
}

export function OrderFacts({ order, receivedAt }: { order: Omit<StoredOrder, 'lines'>; receivedAt: string | null }) {
  return <Facts items={[
    ['Booking number', order.bookingNumber],
    ['Booking date', received(receivedAt)],
    ['Company and address', order.addressLines.join('\n')],
    ['Contact', order.contactLines.join('\n')],
    ['VAT ID', order.vatId],
    ['Payment method', order.paymentMethod],
    ['Order total without VAT', formatMoney(order.netTotal)],
    ['Order total with VAT', formatMoney(order.grossTotal)],
  ]} />
}

export function EnquiryFacts({ enquiry, receivedAt }: { enquiry: WebshopEnquiry; receivedAt: string | null }) {
  return <Facts items={[
    ['Course', enquiry.courseTitle],
    ['Received', received(receivedAt)],
    ['Interested in', enquiry.interest],
    ['Participants', enquiry.participantCount?.toString() ?? ''],
    ['Questions or requests', enquiry.request, true],
    ['Course adjustment wanted', enquiry.individualAdjustment],
    ['Training location', Object.entries(enquiry.trainingLocation).map(([label, value]) => label === 'Selection' ? value : `${label}: ${value}`).join('\n')],
    ['Company and address', [enquiry.company, enquiry.street, `${enquiry.zipCode} ${enquiry.city}`.trim(), enquiry.country].filter(Boolean).join('\n')],
    ['Contact', [`${enquiry.firstName} ${enquiry.lastName}`.trim(), enquiry.phone, enquiry.email].filter(Boolean).join('\n')],
  ]} />
}
