import { describe, expect, it } from 'vitest'
import { parseSalesFormAlert, readFormDate, readParticipants, readTin } from './parseAlert'

// All people, companies and numbers are made up. This repository is public.
const REGISTRATION_BLOCK = [
  'Request type: Registration', 'Training title: ISO 45001:2018 Internal Auditor Training', 'Mode of training: Face-to-Face/Onsite', 'Training start date: 02/15/2027',
  'Participants: ', 'Juan, Dela Cruz, juan@sample.example', 'Maria Santos, maria@sample.example', 'Pedro Reyes',
  'Food restrictions: No shellfish', 'Other requests: Parking for two cars', 'Sales representative: Alex Rep',
]
const CUSTOMER_BLOCK = [
  'Company name: Sample Foods', 'Registered business name: Sample Foods Manufacturing Corporation', 'TIN: 123-456-789-00000', 'Address: 12 Sample Street, Barangay One',
  'City: Makati', 'Postal code: 1200', 'Country: Philippines', 'Tax classification: Zero Rated', 'Registering agency: PEZA', 'Certificate number: SAMPLE-001',
  'Contact person: Ana Cruz', 'Designation: Training Manager', 'Email: Ana@Sample.example', 'Phone: +63 917 000 0000', 'Sales representative: Alex Rep',
]
const FIELDS: [string, string][] = [
  ['requestType', 'Registration'], ['company', 'Sample Foods'], ['companyTIN', '123-456-789'], ['tinBranchCode', '00000'], ['country', 'PH'], ['taxClassification', 'Zero Rated'],
  ['firstName', 'Ana'], ['lastName', 'Cruz'], ['emailAddress', 'ana@sample.example'], ['busPhone', '+63 917 000 0000'], ['jobRole1', '07'],
  ['trainingTitle', 'ISO 45001:2018 Internal Auditor Training'], ['trainingDate', '02/15/2027'], ['modeOfTraining', 'Face-to-Face/Onsite'],
  ['participantList', 'Juan, Dela Cruz, juan@sample.example\nMaria Santos, maria@sample.example\nPedro Reyes'], ['otherRequests', 'Parking for two cars'],
  ['salesRep', 'AX'], ['salesRepName', 'Alex Rep'], ['sourceUrl', 'rep=AX&type=register&utm_source=newsletter&utm_medium=email&utm_campaign=q1%20iso'],
]
const body = (...parts: string[]) => ({ body: parts.join('\r\n') })
const summaries = (colon = ': ') => [`requestSummary${colon}${REGISTRATION_BLOCK.join('\r\n')}`, `financeSummary${colon}${CUSTOMER_BLOCK.join('\r\n')}`]

const JOINED = 'Several people stand on one line of the list. Check the names and the number of participants.'
const EXPECTED = {
  requestType: 'registration', company: 'Sample Foods', contactName: 'Ana Cruz', contactTitle: 'Training Manager', contactEmail: 'ana@sample.example', contactPhone: '+63 917 000 0000',
  trainingTitle: 'ISO 45001:2018 Internal Auditor Training', learningType: 'classroom', startsOn: '2027-02-15', participantCount: 3, repCode: 'AX', repName: 'Alex Rep', source: 'newsletter / email / q1 iso',
  otherRequests: 'Parking for two cars', warnings: [],
  participants: [{ name: 'Juan Dela Cruz', email: 'juan@sample.example' }, { name: 'Maria Santos', email: 'maria@sample.example' }, { name: 'Pedro Reyes', email: '' }],
  billing: { registered_name: 'Sample Foods Manufacturing Corporation', tin: '123-456-789', branch_code: '00000', tax_classification: 'zero_rated', tax_agency: 'PEZA',
    tax_certificate_number: 'SAMPLE-001', address: '12 Sample Street, Barangay One', city: 'Makati', postal_code: '1200', country: 'Philippines' },
}

describe('sales form alert', () => {
  // The layout of the default alert is not in the form's hands, so each likely one is read.
  const layouts: [string, { body: string }][] = [
    ['name and colon on one line', body('A form was submitted.', ...FIELDS.map(([name, value]) => `${name}: ${value}`), ...summaries())],
    ['a table with tabs', body(...FIELDS.map(([name, value]) => `${name}\t${value}\t`), ...summaries('\t'))],
    ['the value on the line below', body(...FIELDS.flatMap(([name, value]) => [name, `\t${value}`, '']), 'requestSummary', ...REGISTRATION_BLOCK, '', 'financeSummary', ...CUSTOMER_BLOCK)],
    ['the blocks first and in the other order', body(...summaries().reverse(), ...FIELDS.map(([name, value]) => `${name}: ${value}`))],
    ['blank lines between all lines', { body: body(...FIELDS.map(([name, value]) => `${name}: ${value}`), ...summaries()).body.replaceAll('\r\n', '\r\n\r\n') }],
  ]
  it.each(layouts)('reads %s', (_, email) => {
    expect(parseSalesFormAlert(email)).toMatchObject(EXPECTED)
  })

  it('reads blocks that lost their line breaks', () => {
    const one = parseSalesFormAlert(body(`requestSummary: ${REGISTRATION_BLOCK.filter((line) => line !== 'Pedro Reyes').join(' ')}`, `financeSummary: ${CUSTOMER_BLOCK.join(' ')}`, 'salesRep: AX'))
    expect(one).toMatchObject({ ...EXPECTED, source: '', participantCount: 2, participants: EXPECTED.participants.slice(0, 2), foodRestrictions: 'No shellfish', warnings: [JOINED] })
  })

  it('reads the labels customers see, with empty fields printed or left out', () => {
    const labelled = (keep: (value: string) => boolean, list: string) => parseSalesFormAlert(body(...([
      ['Request type', 'Registration'], ['Company Name', 'Sample Foods'], ['First Name', 'Ana'], ['Last Name', 'Cruz'], ['E-Mail', 'ana@sample.example'], ['Training Title', 'Food Safety Awareness'],
      ['Training Start Date', '02/15/2027'], ['Mode of Training', 'Virtual'], ['Participants', list], ['Food Restrictions', ''], ['Other requests (seat arrangement, accessibility)', 'Front row'], ['Data Protection', 'on'],
    ] as [string, string][]).filter(([, value]) => keep(value)).map(([label, value]) => `${label}: ${value}`)))
    for (const alert of [labelled(() => true, 'Juan Dela Cruz\nMaria Santos'), labelled(Boolean, 'Juan Dela Cruz\nMaria Santos')]) {
      expect(alert).toMatchObject({ participantCount: 2, foodRestrictions: '', otherRequests: 'Front row', warnings: [] })
    }
    // The words "Email:" inside the list belong to the people, not to the contact.
    expect(labelled(Boolean, 'Name: Juan Dela Cruz\nEmail: juan@sample.example\nName: Maria Santos\nEmail: maria@sample.example')).toMatchObject({
      contactEmail: 'ana@sample.example', participants: EXPECTED.participants.slice(0, 2) })
  })

  it('reads a linked copy like the original, so the same request is known again', () => {
    const plain = body(...FIELDS.map(([name, value]) => `${name}: ${value}`), ...summaries())
    const linked = { body: plain.body.replace(/\S+@sample\.example/gi, (address) => `${address} <mailto:${address}>`) }
    expect(linked.body).not.toBe(plain.body)
    expect(parseSalesFormAlert(linked)).toEqual(parseSalesFormAlert(plain))
  })

  it('uses the code of the link when the form page does not know it', () => {
    const fields = FIELDS.filter(([name]) => !/^(salesRep|salesRepName|sourceUrl)$/.test(name)).map(([name, value]) => `${name}: ${value}`)
    expect(parseSalesFormAlert(body(...fields, 'salesRep: UNASSIGNED', 'sourceUrl: rep=zq&type=register'))).toMatchObject({ repCode: 'ZQ' })
    expect(parseSalesFormAlert(body(...fields, 'salesRep: UNASSIGNED', 'sourceUrl: rep=UNASSIGNED&type=register'))).toMatchObject({ repCode: '' })
  })

  it('keeps the customer when a signature or a remark names another company', () => {
    const signature = ['Company: Forwarding Office', 'Email: rep@office.example', '']
    expect(parseSalesFormAlert(body(...signature, ...FIELDS.map(([name, value]) => `${name}: ${value}`)))).toMatchObject({ company: 'Sample Foods', contactEmail: 'ana@sample.example' })
    const remark = 'Invoice to Company name: Other Corp'
    const alert = parseSalesFormAlert(body(...FIELDS.map(([name, value]) => `${name}: ${name === 'otherRequests' ? remark : value}`), ...summaries().map((block) => block.replace('Parking for two cars', remark))))
    expect(alert).toMatchObject({ company: 'Sample Foods', otherRequests: remark })
  })

  it('reads the single fields when an alert holds no blocks', () => {
    const alert = parseSalesFormAlert(body(...FIELDS.map(([name, value]) => `${name}: ${value}`)))
    // A designation arrives as a code, so it stays empty.
    expect(alert).toMatchObject({ requestType: 'registration', company: 'Sample Foods', contactName: 'Ana Cruz', contactTitle: '', startsOn: '2027-02-15', participants: EXPECTED.participants,
      billing: { tin: '123-456-789', branch_code: '00000', country: 'Philippines', tax_classification: 'zero_rated' } })
  })

  it('reads a proposal, suggests onsite, and mixes no value of the next block into the last one', () => {
    const alert = parseSalesFormAlert(body(
      'financeSummary: ' + CUSTOMER_BLOCK.filter((line) => !/^(Registered|TIN|Registering|Certificate|Sales)/.test(line)).join('\r\n').replace('Zero Rated', 'VAT Liable (12%)'),
      'requestSummary: Request type: Proposal request', 'Training title: Food Safety Awareness', 'Mode of training: Face-to-Face/Onsite', 'Preferred schedule: Week of 1 March 2027', 'Number of participants: 25', 'Sales representative: Unassigned',
      'notificationSubject: Proposal request | Sample Foods | Food Safety Awareness | Unassigned', 'salesRep: UNASSIGNED', 'salesRepName: '))
    expect(alert).toMatchObject({ requestType: 'proposal', learningType: 'onsite', startsOn: '', preferredSchedule: 'Week of 1 March 2027', participantCount: 25, participants: [], repCode: '', repName: '', contactPhone: '+63 917 000 0000',
      billing: { registered_name: '', tin: '', tax_classification: 'vat_liable' }, warnings: [] })
  })

  it('takes the typed list when the block lost the addresses', () => {
    const alert = parseSalesFormAlert(body(...summaries().map((block) => block.replace(/, \w+@sample\.example/gi, '')), 'participantList: Juan Dela Cruz <juan@sample.example>', 'Maria Santos <maria@sample.example>', 'Pedro Reyes'))
    expect(alert?.participants).toEqual(EXPECTED.participants)
  })

  it('names what is missing', () => {
    const alert = parseSalesFormAlert(body('requestSummary: Request type: Registration', 'Training title: Food Safety Awareness', 'Training start date: 13/45/2027', 'Sales representative: Unassigned', 'financeSummary: TIN: 12-3'))
    expect(alert?.warnings).toEqual(['The alert names no company.', 'The alert holds no email and no phone number of the contact.', 'The start date "13/45/2027" is not a date the portal reads. Enter it below.', 'The registration lists no participants.'])
  })

  it('leaves other emails alone', () => {
    expect(parseSalesFormAlert(body('Company: Sample Foods', 'E-Mail: ana@sample.example', 'Training Title: ISO 9001'))).toBeNull()
    expect(parseSalesFormAlert(body('Hello, please register me.'))).toBeNull()
  })
})

describe('single values', () => {
  it('reads participant lines', () => {
    expect(readParticipants('1. Juan Dela Cruz - juan@sample.example\n2) Maria, Santos; MARIA@sample.example\n• Pedro\tReyes\npedro@sample.example\n\n')).toEqual([
      { name: 'Juan Dela Cruz', email: 'juan@sample.example' }, { name: 'Maria Santos', email: 'maria@sample.example' }, { name: 'Pedro Reyes', email: 'pedro@sample.example' }])
    expect(readParticipants('noname@sample.example')).toEqual([{ name: '', email: 'noname@sample.example' }])
    expect(readParticipants('')).toEqual([])
  })
  it('reads a list pasted from a sheet, and names that stand on one line', () => {
    const two = [{ name: 'Juan Dela Cruz', email: 'juan@sample.example' }, { name: 'Maria Santos', email: 'maria@sample.example' }]
    expect(readParticipants('No.\tName\tEmail\n1\tJuan Dela Cruz\tjuan@sample.example\n2\tMaria Santos\tmaria@sample.example')).toEqual(two)
    expect(readParticipants('First Name, Last Name, Email\n(1) Juan, Dela Cruz, juan@sample.example\n#2 Maria Santos/maria@sample.example.')).toEqual(two)
    expect(readParticipants('Juan Dela Cruz; Maria Santos')).toEqual(two.map((person) => ({ ...person, email: '' })))
    expect(readParticipants('Juan Dela Cruz, juan@sample.example or juan2@sample.example\nMaria Santos – maria@sample.example')).toEqual(two)
    // Real parts of a name and of an address stay.
    expect(readParticipants('Ana Santos-Reyes, Jr., santos-reyes@sample.example')).toEqual([{ name: 'Ana Santos-Reyes Jr.', email: 'santos-reyes@sample.example' }])
  })
  it('reads dates and tax numbers', () => {
    expect([readFormDate('2/5/2027'), readFormDate('02/30/2027'), readFormDate('15 February')]).toEqual(['2027-02-05', '', ''])
    expect(readTin('123456789', '00001')).toEqual({ tin: '123-456-789', branch_code: '00001' })
    expect(readTin('123-456')).toEqual({ tin: '', branch_code: '' })
  })
})
