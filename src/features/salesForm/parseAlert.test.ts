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

const JOINED = 'The list of names stands on one line. Check the names and the number of participants.'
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
    expect(one).toMatchObject({ ...EXPECTED, source: '', participantCount: 2, participants: EXPECTED.participants.slice(0, 2), foodRestrictions: 'No shellfish', warnings: [] })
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

  describe('in the layout of Eloqua', () => {
    // As Eloqua sent it in December 2026: the label, its value on the next line, and no line at all for an empty field.
    // Line breaks inside a value become spaces, in the two blocks and in the list of names.
    const flat = (lines: string[]) => lines.join(' ')
    const eloqua = (list: string, { food = '', other = '', address = 'Sample Street, Zone II, Barangay', cut = 4000 } = {}) => body(...[
      ' <https://images.example//EloquaLogo32.png> ', '\t', 'Eloqua Notification System', 'Your personal notification of activity on your website. Target prospects, identify visitors, and develop sales relationships with your online visitors.',
      'First Name', 'Ana', 'Last Name', 'Cruz', 'Email Address', 'ana@sample.example', 'Company', 'SAMPLE FOODS INC.', 'Pages Viewed', '5', 'Submit Time', '1/5/2027 2:54:06 AM', 'Form Name', 'TRPH-sales-training-request',
      'URL Of Form', 'https://form.example/training-registration?rep=AX', 'Data Provided in Form',
      'nextSteps', '1. Review this request and contact the customer. 2. Confirm the booking: fees, schedule, and participants. 3. New client? After you confirm the booking, forward the financeSummary below to Finance for a new SAP Customer Number. Attach the tax certificate for zero-rated or VAT-exempt clients. Existing clients need no Finance action.',
      'requestSummary', flat(['Request type: Registration', 'Training title: Integrated Systems (ISO 9001, ISO 14001) Documentation Training', 'Mode of training: Virtual', 'Training start date: 01/20/2027', 'Participants: ', list,
        ...(food ? [`Food restrictions: ${food}`] : []), ...(other ? [`Other requests: ${other}`] : []), 'Sales representative: Alex Rep']).slice(0, cut),
      'financeSummary', flat(['Company name: SAMPLE FOODS INC.', 'TIN: 123-456-789-00080', `Address: ${address}`, 'City: Lapu-Lapu - Cebu', 'Postal code: 6015', 'Country: Philippines', 'Tax classification: VAT Liable (12%)',
        'Contact person: Ana Cruz', 'Designation: Head of Department', 'Email: ana@sample.example', 'Phone: 917 000 0000', 'Sales representative: Alex Rep']),
      'Request type', 'Registration', 'Company Name', 'SAMPLE FOODS INC.', 'Registered Business Name (if different)', 'Company Address', address, 'City', 'Lapu-Lapu - Cebu', 'Postal Code', '6015', 'Country', 'PH',
      'Company TIN', '123-456-789', 'Branch Code', '00080', 'Tax classification', 'VAT Liable (12%)', 'Registering Agency', 'Certificate Number', 'First Name', 'Ana', 'Last Name', 'Cruz', 'E-Mail', 'ana@sample.example', 'Contact Number', '917 000 0000',
      'Designation', '24', 'Training Title', 'Integrated Systems (ISO 9001, ISO 14001) Documentation Training', 'Preferred Schedule', 'Number of Participants', 'Training Start Date', '01/20/2027', 'Mode of Training', 'Virtual', 'Participants', list,
      'Food restrictions', food, 'Other requests (seat arrangement, accessibility)', other, 'salesRep', 'AX', 'salesRepName', 'Alex Rep', 'sourceUrl', 'rep=AX', 'Notification Subject', 'Registration | SAMPLE FOODS INC. | Integrated Systems (ISO 9001, ISO 14001) Documentation Training | Alex',
      'Opt-In', 'on', 'Data Protection', 'on', 'DO NOT EDIT/DELETE hidden-Campaign ID', 'DO NOT EDIT/DELETE hidden-ServiceName (automatically filled from page title)', 'Training Request | Sample', 'DO NOT EDIT/DELETE hidden-TR_Country', 'PH',
      'DO NOT EDIT/DELETE hidden-Lead Source / Channel (automatically filled from CampaignID url parame', 'DO NOT DELETE hidden-Salesforce Campaign ID', '?', "View This Contact's Activity <https://links.example/?url=https%3A%2F%2Fform.example>  ", 'All rights reserved.',
    ].filter((line) => line !== ''))
    const people = (...names: string[]) => names.map((name) => ({ name, email: '' }))

    it('reads every field, and one person per number', () => {
      expect(parseSalesFormAlert(eloqua('1. Ana B. Santos 2. Bea Lim 3. Carlo Reyes 4. Dina Ella Cruz'))).toEqual({
        requestType: 'registration', company: 'SAMPLE FOODS INC.', contactName: 'Ana Cruz', contactTitle: 'Head of Department', contactEmail: 'ana@sample.example', contactPhone: '917 000 0000',
        trainingTitle: 'Integrated Systems (ISO 9001, ISO 14001) Documentation Training', mode: 'Virtual', learningType: 'virtual', startsOn: '2027-01-20', preferredSchedule: '',
        participantCount: 4, participants: people('Ana B. Santos', 'Bea Lim', 'Carlo Reyes', 'Dina Ella Cruz'), foodRestrictions: '', otherRequests: '', repCode: 'AX', repName: 'Alex Rep', source: '', warnings: [],
        billing: { registered_name: '', tin: '123-456-789', branch_code: '00080', tax_classification: 'vat_liable', tax_agency: '', tax_certificate_number: '', address: 'Sample Street, Zone II, Barangay', city: 'Lapu-Lapu - Cebu', postal_code: '6015', country: 'Philippines' },
      })
    })
    it('keeps the remarks apart from the names', () => {
      expect(parseSalesFormAlert(eloqua('1. Ana Santos 2. Bea Lim', { food: 'No pork, 2 vegetarian', other: '1. Front row 2. Ramp' }))).toMatchObject({
        participants: people('Ana Santos', 'Bea Lim'), foodRestrictions: 'No pork, 2 vegetarian', otherRequests: '1. Front row 2. Ramp', warnings: [] })
    })
    it('reads the list as the form asks for it, first name, last name, email', () => {
      expect(parseSalesFormAlert(eloqua('Ana, Santos, ana.s@sample.example Bea, Lim, bea@sample.example'))).toMatchObject({
        participantCount: 2, participants: [{ name: 'Ana Santos', email: 'ana.s@sample.example' }, { name: 'Bea Lim', email: 'bea@sample.example' }], warnings: [] })
      expect(parseSalesFormAlert(eloqua('Ma. Ana, Dela Cruz, ana.s@sample.example Bea, Lim, bea@sample.example'))).toMatchObject({ participantCount: 2, warnings: [] })
    })
    it('asks for a check when nothing separates the names', () => {
      for (const list of ['Ana Santos Bea Lim', 'Ana Santos, Bea Lim, Carlo Reyes', 'Ana Santos Bea Lim, bea@sample.example Carlo Reyes, carlo@sample.example']) expect(parseSalesFormAlert(eloqua(list))?.warnings).toEqual([JOINED])
      expect(parseSalesFormAlert(eloqua('Ana Dela Cruz'))).toMatchObject({ participantCount: 1, warnings: [] })
    })
    it('asks for a check when something else than names stands in the list', () => {
      for (const list of [
        'Ana Santos, ana@sample.example, Manager Bea Lim, bea@sample.example, Engineer', 'Ana Santos, ana@sample.example Bea Lim', '1. Ana Santos, ana@sample.example, Manager 2. Bea Lim',
        '- Ana Santos - Manager - Bea Lim - Engineer', '1. Ana Santos (Manager) 2. Bea Lim (Engineer)', '1. Ana Santos - Manager 2. Bea Lim - Engineer', '1. Ana Santos 2. Bea Lim 4. Carlo Reyes', '1. Ana Santos 2. Bea Lim 3 Carlo Reyes',
        'QA: 1. Ana Santos 2. Bea Lim HR: 1. Carlo Reyes', 'Team leader: Ana Santos Members: 1. Bea Lim 2. Carlo Reyes', 'Ana Santos ana@sample.example Others: 1. Bea Lim 2. Carlo Reyes', '1. Ana Santos 2. Bea Lim Total: 2 pax',
      ]) expect([list, parseSalesFormAlert(eloqua(list))?.warnings]).toEqual([list, [JOINED]])
      expect(parseSalesFormAlert(eloqua('Team leader: Ana Santos Members: 1. Bea Lim 2. Carlo Reyes'))?.participantCount).toBe(3)
    })
    it('counts no one when the names follow later', () => {
      for (const list of ['TBA', 'To follow', 'Names to follow', 'To be determined', 'N/A', '10 pax']) expect(parseSalesFormAlert(eloqua(list))).toMatchObject({ participantCount: null, participants: [], warnings: ['The registration lists no participants.'] })
    })
    it('keeps the labels a customer types inside a value', () => {
      for (const address of ['12 Sample Street, City: Makati', '12 Sample Street, Email: accounting@sample.example', '12 Sample Street, Contact person: Ben Yu', '12 Sample Street (Phone: 02 8000 0000)']) {
        expect(parseSalesFormAlert(eloqua('Ana Santos', { address }))).toMatchObject({ contactName: 'Ana Cruz', contactTitle: 'Head of Department', contactEmail: 'ana@sample.example', contactPhone: '917 000 0000',
          billing: { address, city: 'Lapu-Lapu - Cebu', postal_code: '6015' }, warnings: [] })
      }
      expect(parseSalesFormAlert(eloqua('Ana Santos', { food: 'No pork. Other requests: prayer room', other: 'Certificate number: print on slides' }))).toMatchObject({
        foodRestrictions: 'No pork. Other requests: prayer room', otherRequests: 'Certificate number: print on slides', billing: { tax_certificate_number: '' } })
    })
    it('reads the whole list when the block was cut', () => {
      const list = '1. Ana Santos, ana@sample.example 2. Bea Lim, bea@sample.example'
      const uncut = parseSalesFormAlert(eloqua(list, { food: 'No pork' }))
      for (let cut = 200; cut < 330; cut += 1) expect(parseSalesFormAlert(eloqua(list, { food: 'No pork', cut }))).toEqual(uncut)
    })
    it('keeps the customer when a colleague writes above a forwarded alert', () => {
      const alert = eloqua('Ana Santos')
      const forwarded = body('Please take this one.', 'Company name: Sample Foods, second plant', 'Email: colleague@office.example', '', 'From: Eloqua', alert.body)
      expect(parseSalesFormAlert(forwarded)).toEqual(parseSalesFormAlert(alert))
    })
    it('reads a copy with quote marks and wrapped lines', () => {
      const alert = eloqua('Ana Santos')
      const wrapped = { body: alert.body.split('\r\n').map((line) => `> ${line.replace(/(.{40,60}) /g, '$1\r\n> ')}`).join('\r\n') }
      const { billing, ...rest } = parseSalesFormAlert(alert)!
      expect(parseSalesFormAlert(wrapped)).toMatchObject({ ...rest, billing })
    })
    it('reads a proposal with a number typed in the schedule', () => {
      const proposal = (schedule: string, count: string) => parseSalesFormAlert(body('requestSummary', flat(['Request type: Proposal request', 'Training title: Food Safety Awareness', 'Mode of training: Virtual', `Preferred schedule: ${schedule}`,
        `Number of participants: ${count}`, 'Sales representative: Alex Rep']), 'financeSummary', flat(CUSTOMER_BLOCK), 'Request type', 'Proposal request', 'Training Title', 'Food Safety Awareness', 'Preferred Schedule', schedule, 'Number of Participants', count, 'Mode of Training', 'Virtual'))
      for (const schedule of ['March 2027, Number of participants: 20 per batch', 'Week of 1 March 2027. Participants: 20 to 25']) expect(proposal(schedule, '40')).toMatchObject({ preferredSchedule: schedule, participantCount: 40, participants: [], warnings: [] })
      expect(proposal('March 2027', '20-25')).toMatchObject({ participantCount: null, warnings: ['The number of participants "20-25" is not one number. Enter it below.'] })
    })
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
    const three = [{ name: 'Ana Santos', email: 'ana2.s@sample.example' }, { name: 'Bea Lim', email: '' }, { name: 'Carlo Reyes', email: 'carlo@sample.example' }]
    expect(readParticipants('1. Ana Santos, ana2.s@sample.example 2. Bea Lim 3. Carlo Reyes, carlo@sample.example')).toEqual(three)
    expect(readParticipants('1 Ana Santos ana2.s@sample.example 2 Bea Lim 3 Carlo Reyes carlo@sample.example')).toEqual(three)
    expect(readParticipants('(1) Ana Santos ana2.s@sample.example (2) Bea Lim (3) Carlo Reyes carlo@sample.example')).toEqual(three)
    expect(readParticipants('Names: 1.Ana Santos ana2.s@sample.example 2.Bea Lim 3.Carlo Reyes carlo@sample.example')).toEqual(three)
    expect(readParticipants('• Ana Santos ana2.s@sample.example • Bea Lim • Carlo Reyes carlo@sample.example')).toEqual(three)
    expect(readParticipants('- Ana Santos ana2.s@sample.example - Bea Lim - Carlo Reyes carlo@sample.example')).toEqual(three)
    expect(readParticipants(Array.from({ length: 12 }, (_, index) => `${index + 1}. Person ${'ABCDEFGHIJKL'[index]}`).join(' '))).toHaveLength(12)
    const names = three.map((person) => ({ ...person, email: '' }))
    for (const list of ['1.) Ana Santos 2.) Bea Lim 3.) Carlo Reyes', '1- Ana Santos 2- Bea Lim 3- Carlo Reyes', '1: Ana Santos 2: Bea Lim 3: Carlo Reyes', 'Participants 1. Ana Santos 2. Bea Lim 3. Carlo Reyes',
      '3 pax: 1. Ana Santos 2. Bea Lim 3. Carlo Reyes', '1. Ana Santos\n2. Bea Lim\n3. Carlo Reyes\nTotal: 3 pax\nThank you']) expect(readParticipants(list)).toEqual(names)
    // People who share one address, and phone numbers behind an address.
    expect(readParticipants('Ana Santos, hr@sample.example Bea Lim, hr@sample.example')).toEqual(names.slice(0, 2).map((person) => ({ ...person, email: 'hr@sample.example' })))
    expect(readParticipants('Ana Santos, ana@sample.example, 09171234567 Bea Lim, bea@sample.example, +63 917 123 4567')).toEqual([{ name: 'Ana Santos', email: 'ana@sample.example' }, { name: 'Bea Lim', email: 'bea@sample.example' }])
    expect(readParticipants('• Ana Santos - Manager • Bea Lim - Engineer')).toHaveLength(2)
    // A number that does not run on belongs to the text.
    expect(readParticipants('1. Ana Santos, Plant 4. North 2. Bea Lim')).toEqual([{ name: 'Ana Santos Plant 4. North', email: '' }, { name: 'Bea Lim', email: '' }])
    // Real parts of a name and of an address stay.
    expect(readParticipants('Ana Santos-Reyes, Jr., santos-reyes@sample.example')).toEqual([{ name: 'Ana Santos-Reyes Jr.', email: 'santos-reyes@sample.example' }])
  })
  it('reads dates and tax numbers', () => {
    expect([readFormDate('2/5/2027'), readFormDate('02/30/2027'), readFormDate('15 February')]).toEqual(['2027-02-05', '', ''])
    expect(readTin('123456789', '00001')).toEqual({ tin: '123-456-789', branch_code: '00001' })
    expect(readTin('123-456')).toEqual({ tin: '', branch_code: '' })
  })
})
