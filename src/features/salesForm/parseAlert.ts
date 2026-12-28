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
  participantList: ['Participants', 'Participant List'], foodRestrictions: ['Food Restrictions'], otherRequests: ['Other Requests', 'Other requests (seat arrangement, accessibility)'],
  salesRep: ['Sales Rep'], salesRepName: ['Sales Rep Name'], sourceUrl: ['Source URL'],
  // Known, so that their text never runs into the field before them.
  optin: [], privacyPolicy1: ['Data Protection'], nextSteps: ['Next Steps'], requestSummary: ['Request Summary'], financeSummary: ['Finance Summary'], notificationSubject: ['Notification Subject'], campaignID: [],
  serviceNameID1: [], languageISO6391: [], trCountry: [], businessStream: [], businessField: [], campaignName: [], leadSource1: [], FormNameforReport: [], SalesforceCampaignID: [], elqFormName: [], elqSiteId: [], elqCampaignId: [],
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
    // "Email: ..." typed inside a list of people is no new field. The alert printed the contact's email before.
    if (match && field && !(fields[field] && fields[current] && LINES.has(current))) {
      current = fields[field] ? '' : field
      if (current) fields[field] = match[2].trim()
    } else if (current && line.trim() && (!fields[current] || LINES.has(current))) {
      fields[current] = [fields[current], line.trim()].filter(Boolean).join('\n')
    }
  }
  return fields
}

const ADDRESS = /[^\s@,;<>()[\]:/"“”]+@[^\s@,;<>()[\]/"“”]+\.[A-Za-z]{2,}/
const EVERY_ADDRESS = new RegExp(ADDRESS, 'g')
const NUMBERING = /^\s*(?:[(#]?\d{1,3}(?:\s*[.)]|(?=[\s,;]))[\s,;]*|[-*•]\s*)/
/** The column titles of a list pasted from a sheet. */
const TITLES = new Set(['no', 'number', 'name', 'names', 'full', 'first', 'last', 'middle', 'given', 'family', 'surname', 'email', 'e', 'mail', 'address', 'participant', 'participants', 'of', 'and'])
const EDGES = /^[\s:/–—"“”.-]+|[\s:/–—"“”-]+\.?$/g

const isTitleRow = (row: string) => !ADDRESS.test(row) && /name/i.test(row) && row.toLowerCase().split(/[^a-z]+/).filter(Boolean).every((word) => TITLES.has(word))
const addresses = (row: string) => new Set(row.toLowerCase().match(EVERY_ADDRESS) ?? []).size
const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length

/** One line per person: "First, Last, email", "First Last, email", or a name alone. */
export function readParticipants(text: string): FormParticipant[] {
  let rows = text.split('\n').map((row) => row.trim()).filter(Boolean)
  if (rows.length > 1 && isTitleRow(rows[0])) rows = rows.slice(1)
  rows = rows.flatMap((row) => {
    // One line with several addresses is a list that lost its line breaks. Each address ends a person.
    if (addresses(row) > 1) return row.replace(EVERY_ADDRESS, (address) => `${address}\n`).split('\n')
    // "Juan Dela Cruz; Maria Santos" names two people. "Santos; Maria" names one.
    const parts = row.split(';').map((part) => part.trim()).filter(Boolean)
    return !ADDRESS.test(row) && parts.length > 1 && parts.every((part) => wordCount(part) > 1) ? parts : [row]
  })
  const people: FormParticipant[] = []
  for (const row of rows) {
    const email = row.match(ADDRESS)?.[0].toLowerCase() ?? ''
    const name = tidyName(row.replace(NUMBERING, '').replace(EVERY_ADDRESS, ' ').replace(/(?:\bfull )?\bname\s*:|\be-?mail(?: address)?\s*:|mailto:|[<>()[\]]/gi, ' ')
      .split(/[,;|\t]/).map((piece) => piece.trim()).filter(Boolean).join(' ')).replace(EDGES, '')
    const last = people.at(-1)
    // A second address of the same person, as in "one@... or two@...", is no new person.
    if (last?.email && email && (/^(?:or|and|&)$/i.test(name) || (!name && email === last.email))) continue
    if (!name && email && last && !last.email) last.email = email
    else if (name || email) people.push({ name, email })
  }
  return people
}

/** True when several people probably stand on one line. No rule separates their names safely, so a person checks them. */
function looksJoined(text: string): boolean {
  return text.split('\n').some((row) => addresses(row) > 1 || (!ADDRESS.test(row) && (row.includes(';') || wordCount(row) > 7)))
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
  // Outlook writes a linked address twice, "ana@... <mailto:ana@...>".
  const text = email.body.replaceAll('\r\n', '\n').replaceAll('\r', '\n').replaceAll('\u00a0', ' ')
    .replace(/([^\s<>:]+@[^\s<>]+)[ \t]*<mailto:\1[^>\n]*>/gi, '$1').replace(/<mailto:([^>\n]*)>/gi, '<$1>')
  const requestStart = text.search(/Request type:\s*(?:Registration|Proposal request)\s+Training title:/)
  // The customer types "Company name:" elsewhere too, so the block counts only where the form starts it.
  const customerStart = text.search(/(?<=^[ \t>]*|[Ff]inance ?[Ss]ummary\s*[:=]?\s*)Company name:/m)
  const limit = (start: number, other: number) => other > start ? other : text.length
  const request = requestStart < 0 ? null : readBlock(text, requestStart, limit(requestStart, customerStart), REQUEST_LABELS)
  const customer = customerStart < 0 ? null : readBlock(text, customerStart, limit(customerStart, requestStart), CUSTOMER_LABELS)
  // What the blocks hold is cut out, so that their labels do not count as fields a second time.
  const rest = [request, customer].filter((block): block is Block => block !== null).sort((a, b) => b.start - a.start)
    .reduce((left, block) => `${left.slice(0, block.start)}\n${left.slice(block.end)}`, text)
  // The first value of a field counts. A signature above a forwarded alert also says "Company:" and "Email:",
  // so the part from the request type on goes first.
  const alertStart = rest.search(/^[ \t>]*request ?type\b/im)
  const fields = { ...readFields(rest), ...Object.fromEntries(Object.entries(readFields(alertStart < 0 ? '' : rest.slice(alertStart))).filter(([, value]) => value)) }
  if (!request && !(fields.requestType && fields.trainingTitle)) return null

  const about = (label: (typeof REQUEST_LABELS)[number], field: string) => request?.values[label] || fields[field] || ''
  const of = (label: (typeof CUSTOMER_LABELS)[number], field: string) => customer?.values[label] || fields[field] || ''
  const requestType = /^registration/i.test(about('Request type', 'requestType')) ? 'registration' : 'proposal'
  const isRegistration = requestType === 'registration'
  const warnings: string[] = []

  // The block drops an address in angle brackets and ends after 4,000 characters. The single field holds the list as typed.
  const typed = [request?.values.Participants ?? '', fields.participantList ?? '']
  const lists = typed.map(readParticipants)
  const weight = (list: FormParticipant[]) => list.length + list.filter((person) => person.email).length
  const longer = weight(lists[1]) > weight(lists[0]) ? 1 : 0
  const participants = isRegistration ? lists[longer] : []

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
  // The page writes UNASSIGNED for a code it does not know. The link still holds that code.
  const repCode = ((/^(?!unassigned$)[A-Za-z0-9_-]{2,20}$/i.test(fields.salesRep ?? '') ? fields.salesRep : '') || linkCode).toUpperCase()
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
  if (isRegistration && looksJoined(typed[longer])) warnings.push('Several people stand on one line of the list. Check the names and the number of participants.')
  if (participants.some((person) => !person.name)) warnings.push('A participant has no name. Complete the list below.')
  return alert
}
