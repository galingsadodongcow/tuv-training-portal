import type { OutlookEmail } from '../mailbox/readOutlookFile'
import { tidyName } from '../../lib/text'
import { ADDRESS, needsCheck, readParticipants } from './participants'
import type { FormParticipant, SalesFormAlert, TaxClassification } from './types'

/**
 * Reads the alert that Eloqua sends for the sales form. The alert prints every field of the form, in a layout that
 * the form does not control. Two fields hold a block the form page writes itself, one "Label: value" per line, so
 * they come first. The single fields fill what a block does not hold, and go first when the form cut the block.
 */

/** The labels of the two blocks in the order of the form, each with the single field that holds the same value. */
const REQUEST_BLOCK = { 'Request type': 'requestType', 'Training title': 'trainingTitle', 'Mode of training': 'modeOfTraining', 'Training start date': 'trainingDate', 'Preferred schedule': 'preferredSchedule',
  'Number of participants': 'numberOfParticipants', Participants: 'participantList', 'Food restrictions': 'foodRestrictions', 'Other requests': 'otherRequests', 'Sales representative': 'salesRepName' }
const CUSTOMER_BLOCK = { 'Company name': 'company', 'Registered business name': 'registeredBusinessName', TIN: 'companyTIN', Address: 'address1', City: 'city', 'Postal code': 'zipPostal', Country: 'country',
  'Tax classification': 'taxClassification', 'Registering agency': 'taxAgency', 'Certificate number': 'taxCertNo', 'Contact person': '', Designation: 'jobRole1', Email: 'emailAddress', Phone: 'busPhone', 'Sales representative': 'salesRepName' }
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

type Fields = Record<string, string>
/** The text with any white space between its words, because an email program wraps long lines. */
const loose = (text: string) => text.trim().split(/\s+/).map((word) => word.replace(/[^\w]/g, '\\$&')).join('\\s+')

function find(text: string, pattern: string, from: number, flags = 'g'): { at: number; end: number } | null {
  const search = new RegExp(pattern, flags)
  search.lastIndex = from
  const match = search.exec(text)
  return match && { at: match.index, end: search.lastIndex }
}
const findLabel = (text: string, label: string, from: number) => find(text, `(?<![A-Za-z-])${loose(label)}:`, from)

/** The form cuts each block here, so no longer value stands whole in it. */
const MAX_BLOCK = 4000

interface Block { start: number; end: number; values: Fields }

/**
 * The labels follow in a fixed order, and the form leaves out a label without a value. It also works when the line breaks are lost.
 * The next label is searched behind the value that the single field holds, because customers type "City:" or "Email:" in their address.
 */
function readBlock(text: string, start: number, limit: number, block: Record<string, string>, fields: Fields): Block {
  // The form cuts a block after 4,000 characters. Then nothing ends the last value but the name of the next block.
  const part = text.slice(0, limit).trimEnd().replace(/(?:finance|request) ?summary\s{0,3}[:=]?$/i, '')
  const labels = Object.keys(block)
  const found: { label: string; at: number; end: number }[] = []
  let from = start
  labels.forEach((label, index) => {
    const place = findLabel(part, label, from)
    if (!place) return
    // Behind a label that comes later in the order, it belongs to another part of the email.
    if (labels.slice(index + 1).some((later) => (findLabel(part, later, from)?.at ?? Infinity) < place.at)) return
    found.push({ label, ...place })
    const typed = fields[block[label]]
    from = (typed && typed.length <= MAX_BLOCK && find(part, `\\s*${loose(typed)}`, place.end, 'y')?.end) || place.end
  })
  const values: Fields = {}
  let end = start
  found.forEach(({ label, end: from }, index) => {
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
function readFields(text: string): Fields {
  const fields: Fields = {}
  let current = ''
  // True below a label that stands alone. The next line is its value, also when the customer typed "Email: ..." there.
  let below = false
  for (const line of text.split('\n')) {
    const match = /^\s*([A-Za-z][^:\t=]{0,60}?)\s*([:=]|\t|$)\s*(.*)$/.exec(line)
    const field: string | undefined = match && !(below && match[2]) ? FIELD_OF.get(plainKey(match[1])) : undefined
    // "Email: ..." typed inside a list of people is no new field. The alert printed the contact's email before.
    if (match && field && !(fields[field] && fields[current] && LINES.has(current))) {
      current = fields[field] ? '' : field
      if (current) fields[field] = match[3].trim()
      below = Boolean(current) && !match[2] && !line.trimStart().includes('\t') && !/Summary$/.test(field)
      continue
    }
    if (line.trim()) below = false
    if (current && line.trim() && (!fields[current] || LINES.has(current))) {
      fields[current] = [fields[current], line.trim()].filter(Boolean).join('\n')
    }
  }
  return fields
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

const MAX_REMARK = 2000

/** Null when the email is not an alert of the sales form. */
export function parseSalesFormAlert(email: Pick<OutlookEmail, 'body'>): SalesFormAlert | null {
  const text = email.body.replaceAll('\r\n', '\n').replaceAll('\r', '\n').replaceAll('\u00a0', ' ')
    // Mail programs write a link behind its own text, "ana@... <mailto:ana@...>" or "0917 ... <tel:0917...>".
    .replace(/[ \t]{0,9}<(mailto:|https?:\/\/|tel:|x-apple-data-detectors:)([^>\n]{1,500})>/gi, (whole, kind: string, link: string, at: number, all: string) => {
      const target = link.split('?')[0].replace(/\/$/, '').toLowerCase()
      if (/^(?:tel|x-apple)/i.test(kind) || all.slice(Math.max(0, at - target.length), at).toLowerCase() === target) return ''
      return kind.toLowerCase() === 'mailto:' ? ` <${link}>` : whole
    })
    .replace(/^[ \t]*>[ \t>]*/gm, '')
  const requestStart = text.search(/Request\s+type:\s*(?:Registration|Proposal\s+request)\s+Training\s+title:/)
  // Customers and colleagues type "Company name:" elsewhere too, so the block counts only where the form starts it.
  const named = /(finance ?summary\s*(?:[:=]\s*)?)Company\s+name:/i.exec(text) ?? /^([ \t]*)Company name:/m.exec(text)
  const customerStart = named ? named.index + named[1].length : -1
  // A block ends where the other one starts, or where the list of single fields starts.
  const limit = (start: number, other: number) => Math.min(find(text, '^[ \\t]*request ?type[ \\t]*$', start, 'gim')?.at ?? text.length, other > start ? other : text.length)
  const read = (known: Fields) => {
    const request = requestStart < 0 ? null : readBlock(text, requestStart, limit(requestStart, customerStart), REQUEST_BLOCK, known)
    const customer = customerStart < 0 ? null : readBlock(text, customerStart, limit(customerStart, requestStart), CUSTOMER_BLOCK, known)
    // What the blocks hold is cut out, so that their labels do not count as fields a second time.
    const rest = [request, customer].filter((block): block is Block => block !== null).sort((a, b) => b.start - a.start)
      .reduce((left, block) => `${left.slice(0, block.start)}\n${left.slice(block.end)}`, text)
    // Only what stands below the start of the form data counts. A signature or a note above a forwarded alert also says "Company:" and "Email:".
    const formStart = rest.search(/^[ \t]*data provided in form[ \t]*$/im)
    const fields = readFields(rest.slice(Math.max(0, formStart < 0 ? rest.search(/^[ \t]*request ?type\b/im) : formStart)))
    return { request, customer, fields }
  }
  // The single fields tell where the values of the blocks end, so the blocks are read a second time.
  const { request, customer, fields } = read(read({}).fields)
  if (!request && !(fields.requestType && fields.trainingTitle)) return null

  // Eloqua prints each value on one line. A line break inside a value comes from a mail program that wraps long lines.
  const isFlat = /^[ \t]*data provided in form[ \t]*$/im.test(text)
  const whole = (value: string) => isFlat ? value.replace(/\s*\n\s*/g, ' ') : value
  // The representative ends the block. Without that line the block was cut, and the single fields hold the whole text.
  const isCut = !request?.values['Sales representative']
  const about = (label: keyof typeof REQUEST_BLOCK) => {
    const [block, single] = [request?.values[label], fields[REQUEST_BLOCK[label]]]
    // The block also drops everything in angle brackets.
    const isSame = plainKey((single ?? '').replace(/<[^>]*>/g, '')) === plainKey(block ?? '')
    return whole((isCut || isSame ? single || block : block || single) || '')
  }
  const of = (label: keyof typeof CUSTOMER_BLOCK) => customer?.values[label] || fields[CUSTOMER_BLOCK[label]] || ''
  const requestType = /^registration/i.test(about('Request type')) ? 'registration' : 'proposal'
  const isRegistration = requestType === 'registration'
  const warnings: string[] = []

  // The block drops an address in angle brackets. The single field holds the list as typed.
  const typed = [request?.values.Participants ?? '', fields.participantList ?? ''].map(whole)
  const lists = typed.map(readParticipants)
  const weight = (list: FormParticipant[]) => list.length + list.filter((person) => person.email).length
  const longer = weight(lists[1]) > weight(lists[0]) || (isCut && lists[1].length) ? 1 : 0
  const participants = isRegistration ? lists[longer] : []

  const mode = about('Mode of training')
  const startText = isRegistration ? about('Training start date') : ''
  const startsOn = readFormDate(startText)
  const countText = isRegistration ? '' : about('Number of participants')
  const count = /^\d{1,3}$/.test(countText) ? Number(countText) || null : null
  const [food, other] = [about('Food restrictions'), about('Other requests')]
  const tinText = of('TIN')
  const billing = {
    registered_name: of('Registered business name'),
    ...readTin(tinText, customer?.values.TIN ? '' : fields.tinBranchCode),
    tax_classification: readTaxClassification(of('Tax classification')),
    tax_agency: of('Registering agency'),
    tax_certificate_number: of('Certificate number'),
    address: of('Address'),
    city: of('City'),
    postal_code: of('Postal code'),
    country: countryName(of('Country')),
  }
  const designation = customer?.values.Designation || (/^\d+$/.test(fields.jobRole1 ?? '') ? '' : fields.jobRole1 ?? '')
  // The link of the form itself. A link in the signature of a colleague says nothing about the request.
  const link = /^[ \t]*URL Of Form\s+(\S+)/im.exec(text)?.[1] || fields.sourceUrl || text
  const linkCode = /(?:^|[?&\s"'=])rep=([A-Za-z0-9_-]{2,20})/.exec(link)?.[1] ?? ''
  // The page writes UNASSIGNED for a code it does not know. The link still holds that code.
  const repCode = ((/^(?!unassigned$)[A-Za-z0-9_-]{2,20}$/i.test(fields.salesRep ?? '') ? fields.salesRep : '') || linkCode).toUpperCase()
  const repName = fields.salesRepName || request?.values['Sales representative'] || ''

  const alert: SalesFormAlert = {
    requestType,
    company: of('Company name'),
    contactName: customer?.values['Contact person'] || tidyName(`${fields.firstName ?? ''} ${fields.lastName ?? ''}`),
    contactTitle: designation,
    contactEmail: (of('Email').match(ADDRESS)?.[0] ?? '').toLowerCase(),
    contactPhone: of('Phone'),
    trainingTitle: about('Training title').slice(0, 300),
    mode,
    learningType: /virtual/i.test(mode) ? 'virtual' : /face|onsite/i.test(mode) ? (isRegistration ? 'classroom' : 'onsite') : '',
    startsOn,
    preferredSchedule: isRegistration ? '' : about('Preferred schedule').slice(0, 300),
    participantCount: isRegistration ? participants.length || null : count,
    participants,
    foodRestrictions: food.slice(0, MAX_REMARK),
    otherRequests: other.slice(0, MAX_REMARK),
    repCode: repCode === 'UNASSIGNED' ? '' : repCode,
    repName: 'unassigned'.startsWith(repName.toLowerCase()) ? '' : repName,
    source: campaign(link),
    billing,
    warnings,
  }
  if (!alert.company) warnings.push('The alert names no company.')
  if (!alert.contactEmail && !alert.contactPhone) warnings.push('The alert holds no email and no phone number of the contact.')
  if (startText && !startsOn) warnings.push(`The start date "${startText}" is not a date the portal reads. Enter it below.`)
  if (tinText && !billing.tin) warnings.push('The TIN is not complete. Check it with the customer.')
  if (isRegistration && !participants.length) warnings.push('The registration lists no participants.')
  if (isRegistration && needsCheck(typed[longer], participants)) warnings.push('The list of names is not clear. Check the names and the number of participants.')
  if (countText && !count) warnings.push(`The number of participants "${countText}" is not one number. Enter it below.`)
  if (Math.max(food.length, other.length) > MAX_REMARK) warnings.push('A remark is longer than 2,000 characters. Its end is missing below.')
  if (participants.some((person) => !person.name)) warnings.push('A participant has no name. Complete the list below.')
  return alert
}
