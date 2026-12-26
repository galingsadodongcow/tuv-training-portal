import type { OutlookEmail } from './readOutlookFile'

export type DeliveryType = 'classroom' | 'virtual' | 'e_learning'

export interface WebshopParticipant {
  name: string
  email: string
  remark: string
}

export interface WebshopOrderLine {
  title: string
  eventNumber: string
  courseCode: string
  startsOn: string | null
  endsOn: string | null
  location: string
  deliveryType: DeliveryType | null
  netPrice: number | null
  grossPrice: number | null
  /** Net price per participant, once the order total shows how the webshop counted. */
  unitPrice: number | null
  participantCount: number | null
  participants: WebshopParticipant[]
}

export interface WebshopOrder {
  kind: 'order'
  bookingNumber: string
  addressLines: string[]
  contactLines: string[]
  contactName: string
  contactPhone: string
  contactEmail: string
  vatId: string
  paymentMethod: string
  lines: WebshopOrderLine[]
  netTotal: number | null
  grossTotal: number | null
  warnings: string[]
}

export interface WebshopEnquiry {
  kind: 'enquiry'
  courseTitle: string
  interest: string
  participantCount: number | null
  request: string
  individualAdjustment: string
  company: string
  street: string
  zipCode: string
  city: string
  country: string
  trainingLocation: Record<string, string>
  firstName: string
  lastName: string
  email: string
  phone: string
  warnings: string[]
}

const EVENT_LINE = /^(.+?)\s*\(Event number:\s*(.+)\)$/
const DATE_RANGE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s*[–-]\s*(\d{1,2})\/(\d{1,2})\/(\d{4})$/
const PARTICIPANT = /^(.*?),\s*E-Mail-Adresse:\s*(.*?),\s*Remark:\s*(.*)$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function toLines(body: string): string[] {
  return body.split(/\r?\n/).map((line) => line.replace(/\u00a0/g, ' ').trim())
}

function amount(raw: string | undefined): number | null {
  const match = raw?.match(/^₱\s*([\d,]+(?:\.\d+)?)$/)
  return match ? Number(match[1].replaceAll(',', '')) : null
}

// The webshop writes dates as month/day/year.
function isoDate(month: string, day: string, year: string): string | null {
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)))
  if (date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) return null
  return date.toISOString().slice(0, 10)
}

function labelled(lines: string[], label: string): string {
  const line = lines.find((item) => item.startsWith(label))
  return line ? line.slice(label.length).trim() : ''
}

function blockAfter(lines: string[], heading: string): string[] {
  const start = lines.indexOf(heading)
  if (start < 0) return []
  const end = lines.indexOf('', start + 1)
  return lines.slice(start + 1, end < 0 ? undefined : end)
}

function table(lines: string[], heading: string): Record<string, string> {
  return Object.fromEntries(blockAfter(lines, heading).map((line) => {
    const [label, ...rest] = line.split('\t')
    return [label.trim(), rest.join(' ').trim()]
  }))
}

function deliveryType(raw: string): DeliveryType | null {
  if (/e-?learning/i.test(raw)) return 'e_learning'
  if (/virtual/i.test(raw)) return 'virtual'
  if (/classroom|face.to.face|presence/i.test(raw)) return 'classroom'
  return null
}

function parseOrderLine(title: string, eventNumber: string, lines: string[]): WebshopOrderLine {
  const range = lines.map((line) => line.match(DATE_RANGE)).find(Boolean)
  const netLabel = lines.findIndex((line) => line.startsWith('Net price'))
  const grossLabel = lines.findIndex((line) => line.startsWith('Gross price'))
  const count = lines.map((line) => line.match(/^(\d+)\s+Participants?$/)).find(Boolean)
  // Event numbers of scheduled courses end with the full course title.
  const suffix = `-${title}`
  return {
    title,
    eventNumber,
    courseCode: eventNumber.endsWith(suffix) ? eventNumber.slice(0, -suffix.length) : eventNumber,
    startsOn: range ? isoDate(range[1], range[2], range[3]) : null,
    endsOn: range ? isoDate(range[4], range[5], range[6]) : null,
    location: netLabel >= 3 ? lines[netLabel - 3] : '',
    deliveryType: netLabel >= 2 ? deliveryType(lines[netLabel - 2]) : null,
    netPrice: amount(lines[netLabel - 1]),
    grossPrice: amount(lines[grossLabel - 1]),
    unitPrice: null,
    participantCount: count ? Number(count[1]) : null,
    participants: lines.map((line) => line.match(PARTICIPANT)).filter((match) => match !== null)
      .map((match) => ({ name: match[1].trim(), email: match[2].trim().toLowerCase(), remark: match[3].trim() })),
  }
}

// The email does not say if a course price covers one participant or the whole line.
// The order total does.
function setUnitPrices(lines: WebshopOrderLine[], netTotal: number): boolean {
  const total = (value: (line: WebshopOrderLine) => number) => lines.reduce((sum, line) => sum + value(line), 0)
  const matches = (sum: number) => Math.abs(sum - netTotal) < 0.01
  const count = (line: WebshopOrderLine) => line.participantCount || 1
  if (matches(total((line) => (line.netPrice ?? 0) * count(line)))) {
    for (const line of lines) line.unitPrice = line.netPrice
    return true
  }
  if (matches(total((line) => line.netPrice ?? 0))) {
    for (const line of lines) line.unitPrice = line.netPrice === null ? null : Math.round(line.netPrice / count(line) * 100) / 100
    return true
  }
  return false
}

export function parseWebshopOrder(email: OutlookEmail): WebshopOrder {
  const lines = toLines(email.body)
  const starts = lines.flatMap((line, index) => EVENT_LINE.test(line) ? [index] : [])
  const totalIndex = lines.findIndex((line) => line.startsWith('Order total:'))
  const orderLines = starts.map((start, position) => {
    const [, title, eventNumber] = lines[start].match(EVENT_LINE)!
    const end = starts[position + 1] ?? (totalIndex > start ? totalIndex : lines.length)
    return parseOrderLine(title, eventNumber.trim(), lines.slice(start + 1, end).filter(Boolean))
  })

  const contactLines = blockAfter(lines, 'Your contact data')
  const emailIndex = contactLines.findIndex((line) => EMAIL.test(line))
  const phoneIndex = contactLines.findIndex((line) => /^\+?[\d\s()./-]{7,}$/.test(line))
  const nameEnd = phoneIndex >= 0 ? phoneIndex : emailIndex
  const total = lines[totalIndex]?.match(/(₱[\d,.]+) excl\. VAT, (₱[\d,.]+) incl\. VAT/)
  const order: WebshopOrder = {
    kind: 'order',
    bookingNumber: email.subject.match(/booking (\d+)/)?.[1] ?? lines.join('\n').match(/for your booking (\d+)/)?.[1] ?? '',
    addressLines: blockAfter(lines, 'Address of your company / authority'),
    contactLines,
    contactName: nameEnd > 0 ? contactLines[nameEnd - 1] : '',
    contactPhone: contactLines[phoneIndex] ?? '',
    contactEmail: contactLines[emailIndex]?.toLowerCase() ?? '',
    vatId: labelled(lines, 'Your VAT ID:'),
    paymentMethod: labelled(lines, 'Payment method:'),
    lines: orderLines,
    netTotal: amount(total?.[1]),
    grossTotal: amount(total?.[2]),
    warnings: [],
  }

  const { warnings } = order
  if (!order.bookingNumber) warnings.push('No booking number found.')
  if (!order.addressLines.length) warnings.push('No company address found.')
  if (!order.contactName || !order.contactEmail) warnings.push('The contact name or email is missing.')
  if (!orderLines.length) warnings.push('No courses found.')
  for (const line of orderLines) {
    if (line.netPrice === null) warnings.push(`No net price found for ${line.title}.`)
    if (!line.deliveryType) warnings.push(`Delivery type not recognised for ${line.title}.`)
    if (!line.startsOn && line.deliveryType !== 'e_learning') warnings.push(`No dates found for ${line.title}.`)
    if (line.participantCount !== line.participants.length) {
      warnings.push(`${line.title} states ${line.participantCount ?? 'no'} participants but lists ${line.participants.length}.`)
    }
  }
  if (order.netTotal === null) warnings.push('No order total found.')
  else if (!setUnitPrices(orderLines, order.netTotal)) warnings.push('The course prices do not add up to the order total.')
  return order
}

export function parseWebshopEnquiry(email: OutlookEmail): WebshopEnquiry {
  const lines = toLines(email.body)
  const address = table(lines, 'Address of your company / authority')
  const contact = table(lines, 'Your contact details')
  const requestStart = lines.findIndex((line) => line.startsWith('Your questions or requests:'))
  const adjustmentLabel = 'I would like an individual adjustment of the course:'
  const requestEnd = lines.findIndex((line, index) => index > requestStart && line.startsWith(adjustmentLabel))
  const count = Number(labelled(lines, 'Number of participants:'))
  const enquiry: WebshopEnquiry = {
    kind: 'enquiry',
    courseTitle: blockAfter(lines, 'New request for an in-house seminar or for a bookable seminar date:').join(' '),
    interest: labelled(lines, 'Interested in:'),
    participantCount: Number.isInteger(count) && count > 0 ? count : null,
    request: requestStart >= 0 && requestEnd > requestStart ? lines.slice(requestStart + 1, requestEnd).join('\n').trim() : '',
    individualAdjustment: labelled(lines, adjustmentLabel),
    company: address.Company ?? '',
    street: address.Street ?? '',
    zipCode: address['ZIP Code'] ?? '',
    city: address.City ?? '',
    country: address.Country ?? '',
    trainingLocation: table(lines, 'Where should the course take place?'),
    firstName: contact.Firstname ?? '',
    lastName: contact.Lastname ?? '',
    email: (contact['E-mail'] ?? '').toLowerCase(),
    phone: contact.Phone ?? '',
    warnings: [],
  }
  if (!enquiry.courseTitle) enquiry.warnings.push('No course title found.')
  if (!enquiry.company) enquiry.warnings.push('No company name found.')
  if (!enquiry.lastName || !enquiry.email) enquiry.warnings.push('The contact name or email is missing.')
  return enquiry
}

export function parseWebshopEmail(email: OutlookEmail): WebshopOrder | WebshopEnquiry {
  if (/^\s*New request for an in-house seminar or for a bookable seminar date:/m.test(email.body)) return parseWebshopEnquiry(email)
  if (/details you need for your booking \d+/.test(email.body)) return parseWebshopOrder(email)
  throw new Error('This email is not a webshop booking or a training request.')
}
