import type { OutlookEmail } from '../mailbox/readOutlookFile'
import { tidyName } from '../../lib/text'
import type { FormParticipant, SalesFormAlert, TaxClassification } from './types'

/**
 * Reads the alert that Eloqua sends for the sales form. The alert prints every field of the form, in a layout that
 * the form does not control. Two fields hold a block the form page writes itself, one "Label: value" per line, so
 * they come first. The single fields fill what a block does not hold.
 */

const REQUEST_LABELS = ['Request type', 'Training title', 'Mode of training', 'Training start date', 'Preferred schedule', 'Number of participants',
  'Participants', 'Food restrictions', 'Other requests', 'Sales representative'] as const
const CUSTOMER_LABELS = ['Company name', 'Registered business name', 'TIN', 'Address', 'City', 'Postal code', 'Country', 'Tax classification',
  'Registering agency', 'Certificate number', 'Contact person', 'Designation', 'Email', 'Phone', 'Sales representative'] as const
/** Values in which a line break means something. */
const LINES = new Set(['Participants', 'Food restrictions', 'Other requests', 'participantList', 'foodRestrictions', 'otherRequests'])

/** Field name in the form, and the label customers see. An alert prints one or the other. */
const FIELD_NAMES: Record<string, string[]> = {
  requestType: ['Request type'], company: ['Company Name', 'Company'], registeredBusinessName: ['Registered Business Name (if different)', 'Registered Business Name'],
  address1: ['Company Address', 'Address 1'], city: ['City'], zipPostal: ['Postal Code', 'Zip or Postal Code'], country: ['Country'], companyTIN: ['Company TIN'], tinBranchCode: ['Branch Code'],
  taxClassification: ['Tax classification'], taxAgency: ['Registering Agency'], taxCertNo: ['Certificate Number'], firstName: ['First Name'], lastName: ['Last Name'],
  emailAddress: ['E-Mail', 'Email Address', 'Email'], busPhone: ['Contact Number', 'Business Phone'], jobRole1: ['Designation'], trainingTitle: ['Training Title'],
  preferredSchedule: ['Preferred Schedule'], numberOfParticipants: ['Number of Participants'], trainingDate: ['Training Start Date'], modeOfTraining: ['Mode of Training'],
  participantList: ['Participants', 'Participant List'], foodRestrictions: ['Food Restrictions'], otherRequests: ['Other Requests'],
  salesRep: ['Sales Rep'], salesRepName: ['Sales Rep Name'], sourceUrl: ['Source URL'],
  // Known, so that their text never runs into the field before them.
  optin: [], privacyPolicy1: [], nextSteps: ['Next Steps'], requestSummary: ['Request Summary'], financeSummary: ['Finance Summary'], notificationSubject: ['Notification Subject'], campaignID: [],
}
const plainKey = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')
const FIELD_OF = new Map(Object.entries(FIELD_NAMES).flatMap(([name, labels]) => [name, ...labels].map((text) => [plainKey(text), name] as const)))

function labelAt(text: string, label: string, from: number): number {
  const pattern = new RegExp(`(?<![A-Za-z-])${label}:`, 'g')
  pattern.lastIndex = from
  return pattern.exec(text)?.index ?? -1
}

interface Block { start: number; end: number; values: Record<string, string> }

/** The labels follow in a fixed order, and the form leaves out a label without a value. It also works when the line breaks are lost. */
function readBlock(text: string, start: number, limit: number, labels: readonly string[]): Block {
  const part = text.slice(0, limit)
  const found: { label: string; at: number }[] = []
  let from = start
  labels.forEach((label, index) => {
    const at = labelAt(part, label, from)
    if (at < 0) return
    // Behind a label that comes later in the order, it belongs to another part of the email.
    if (labels.slice(index + 1).some((later) => { const next = labelAt(part, later, from); return next >= 0 && next < at })) return
    found.push({ label, at })
    from = at + label.length + 1
  })
  const values: Record<string, string> = {}
  let end = start
  found.forEach(({ label, at }, index) => {
    const from = at + label.length + 1
    const next = found[index + 1]?.at
    let raw = part.slice(from, next)
    // Nothing marks the end of the last value, so it ends with its line. Remarks stay whole.
    if (next === undefined && !LINES.has(label)) raw = raw.replace(/^\s*/, '').split('\n')[0]
    values[label] = LINES.has(label) ? raw.trim() : tidyName(raw)
    end = Math.max(end, next ?? from + part.slice(from).indexOf(raw) + raw.length)
  })
  return { start, end, values }
}

/** "Name: value", "Name<tab>value", or the value on the line below. */
function readFields(text: string): Record<string, string> {
  const fields: Record<string, string> = {}
  let current = ''
  for (const line of text.split('\n')) {
    const match = /^\s*([A-Za-z][^:\t=]{0,60}?)\s*(?:[:=]|\t|$)\s*(.*)$/.exec(line)
    const field = match ? FIELD_OF.get(plainKey(match[1])) : undefined
    if (match && field) {
      current = fields[field] ? '' : field
      if (current) fields[field] = match[2].trim()
    } else if (current && line.trim() && (!fields[current] || LINES.has(current))) {
      fields[current] = [fields[current], line.trim()].filter(Boolean).join('\n')
    }
  }
  return fields
}

const ADDRESS = /[^\s@,;<>()[\]:]+@[^\s@,;<>()[\]]+\.[A-Za-z]{2,}/
const EVERY_ADDRESS = new RegExp(ADDRESS, 'g')

/** One line per person: "First, Last, email", "First Last, email", or a name alone. */
export function readParticipants(text: string): FormParticipant[] {
  let rows = text.split('\n').map((row) => row.trim()).filter(Boolean)
  // One line with several addresses is a list that lost its line breaks. Each address ends a person.
  rows = rows.flatMap((row) => (row.match(EVERY_ADDRESS)?.length ?? 0) > 1 ? row.replace(EVERY_ADDRESS, (address) => `${address}\n`).split('\n') : [row])
  const people: FormParticipant[] = []
  for (const row of rows) {
    const email = row.match(ADDRESS)?.[0].toLowerCase() ?? ''
    const name = tidyName(row.replace(/^\s*(?:\d{1,3}\s*[.)]|[-*•])\s*/, '').replace(ADDRESS, ' ').replace(/mailto:|[<>()[\]]/gi, ' ')
      .split(/[,;|\t]/).map((piece) => piece.trim()).filter(Boolean).join(' ')).replace(/[\s:-]+$/, '').replace(/^[\s:-]+/, '')
    const last = people.at(-1)
    if (!name && email && last && !last.email) last.email = email
    else if (name || email) people.push({ name, email })
  }
  return people
}

/** MM/DD/YYYY as the form asks for it. An impossible date gives an empty text. */
export function readFormDate(text: string): string {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim())
  if (!match) return ''
  const [month, day, year] = match.slice(1).map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : ''
}

/** "123-456-789-00000" or the two parts apart. */
export function readTin(tin: string, branch = ''): { tin: string; branch_code: string } {
  const digits = tin.replace(/\D/g, '')
  const number = digits.slice(0, 9)
  const rest = branch.replace(/\D/g, '') || digits.slice(9)
  return { tin: number.length === 9 ? number.replace(/^(\d{3})(\d{3})(\d{3})$/, '$1-$2-$3') : '', branch_code: rest.length === 5 ? rest : '' }
}

export function readTaxClassification(text: string): TaxClassification | '' {
  const key = plainKey(text)
  return key.startsWith('vatliable') || key.startsWith('vatregistered') ? 'vat_liable' : key.startsWith('zerorated') ? 'zero_rated' : key.startsWith('vatexempt') ? 'vat_exempt' : ''
}

function countryName(text: string): string {
  if (!/^[A-Z]{2}$/.test(text)) return text
  try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(text) ?? text } catch { return text }
}

function campaign(text: string): string {
  const values = [...text.matchAll(/utm_(?:source|medium|campaign|content|term)=([^&\s"'<>]+)/g)].map((match) => {
    try { return decodeURIComponent(match[1].replaceAll('+', ' ')) } catch { return match[1] }
  })
  return [...new Set(values)].join(' / ').slice(0, 300)
}

/** Null when the email is not an alert of the sales form. */
export function parseSalesFormAlert(email: Pick<OutlookEmail, 'body'>): SalesFormAlert | null {
  const text = email.body.replaceAll('\r\n', '\n').replaceAll('\r', '\n').replaceAll('\u00a0', ' ')
  const requestStart = text.search(/Request type:\s*(?:Registration|Proposal request)\s+Training title:/)
  const customerStart = text.search(/Company name:/)
  const limit = (start: number, other: number) => other > start ? other : text.length
  const request = requestStart < 0 ? null : readBlock(text, requestStart, limit(requestStart, customerStart), REQUEST_LABELS)
  const customer = customerStart < 0 ? null : readBlock(text, customerStart, limit(customerStart, requestStart), CUSTOMER_LABELS)
  // What the blocks hold is cut out, so that their labels do not count as fields a second time.
  const rest = [request, customer].filter((block): block is Block => block !== null).sort((a, b) => b.start - a.start)
    .reduce((left, block) => `${left.slice(0, block.start)}\n${left.slice(block.end)}`, text)
  const fields = readFields(rest)
  if (!request && !(fields.requestType && fields.trainingTitle)) return null

  const about = (label: (typeof REQUEST_LABELS)[number], field: string) => request?.values[label] || fields[field] || ''
  const of = (label: (typeof CUSTOMER_LABELS)[number], field: string) => customer?.values[label] || fields[field] || ''
  const requestType = /^registration/i.test(about('Request type', 'requestType')) ? 'registration' : 'proposal'
  const isRegistration = requestType === 'registration'
  const warnings: string[] = []

  // The block drops an address in angle brackets and ends after 4,000 characters. The single field holds the list as typed.
  const lists = [request?.values.Participants, fields.participantList].map((list) => readParticipants(list ?? ''))
  const weight = (list: FormParticipant[]) => list.length + list.filter((person) => person.email).length
  const participants = isRegistration ? (weight(lists[1]) > weight(lists[0]) ? lists[1] : lists[0]) : []

  const mode = about('Mode of training', 'modeOfTraining')
  const startText = isRegistration ? about('Training start date', 'trainingDate') : ''
  const startsOn = readFormDate(startText)
  const count = Number(about('Number of participants', 'numberOfParticipants'))
  const tinText = of('TIN', 'companyTIN')
  const billing = {
    registered_name: of('Registered business name', 'registeredBusinessName'),
    ...readTin(tinText, customer?.values.TIN ? '' : fields.tinBranchCode),
    tax_classification: readTaxClassification(of('Tax classification', 'taxClassification')),
    tax_agency: of('Registering agency', 'taxAgency'),
    tax_certificate_number: of('Certificate number', 'taxCertNo'),
    address: of('Address', 'address1'),
    city: of('City', 'city'),
    postal_code: of('Postal code', 'zipPostal'),
    country: countryName(of('Country', 'country')),
  }
  const designation = customer?.values.Designation || (/^\d+$/.test(fields.jobRole1 ?? '') ? '' : fields.jobRole1 ?? '')
  const linkCode = /(?:^|[?&\s"'=])rep=([A-Za-z0-9_-]{2,20})/.exec(text)?.[1] ?? ''
  const repCode = ((/^[A-Za-z0-9_-]{2,20}$/.test(fields.salesRep ?? '') ? fields.salesRep : '') || linkCode).toUpperCase()
  const repName = request?.values['Sales representative'] || fields.salesRepName || ''

  const alert: SalesFormAlert = {
    requestType,
    company: of('Company name', 'company'),
    contactName: customer?.values['Contact person'] || tidyName(`${fields.firstName ?? ''} ${fields.lastName ?? ''}`),
    contactTitle: designation,
    contactEmail: (of('Email', 'emailAddress').match(ADDRESS)?.[0] ?? '').toLowerCase(),
    contactPhone: of('Phone', 'busPhone'),
    trainingTitle: about('Training title', 'trainingTitle').slice(0, 300),
    mode,
    learningType: /virtual/i.test(mode) ? 'virtual' : /face|onsite/i.test(mode) ? (isRegistration ? 'classroom' : 'onsite') : '',
    startsOn,
    preferredSchedule: isRegistration ? '' : about('Preferred schedule', 'preferredSchedule').slice(0, 300),
    participantCount: isRegistration ? participants.length || null : Number.isInteger(count) && count > 0 && count < 1000 ? count : null,
    participants,
    foodRestrictions: about('Food restrictions', 'foodRestrictions').slice(0, 2000),
    otherRequests: about('Other requests', 'otherRequests').slice(0, 2000),
    repCode: repCode === 'UNASSIGNED' ? '' : repCode,
    repName: /^unassigned$/i.test(repName) ? '' : repName,
    source: campaign(text),
    billing,
    warnings,
  }
  if (!alert.company) warnings.push('The alert names no company.')
  if (!alert.contactEmail && !alert.contactPhone) warnings.push('The alert holds no email and no phone number of the contact.')
  if (startText && !startsOn) warnings.push(`The start date "${startText}" is not a date the portal reads. Enter it below.`)
  if (tinText && !billing.tin) warnings.push('The TIN is not complete. Check it with the customer.')
  if (isRegistration && !participants.length) warnings.push('The registration lists no participants.')
  if (participants.some((person) => !person.name)) warnings.push('A participant has no name. Complete the list below.')
  return alert
}
