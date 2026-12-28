import { describe, expect, it } from 'vitest'
import { formContent } from './match'
import { parseSalesFormAlert, readFormDate, readTin } from './parseAlert'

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

const JOINED = 'The list of names is not clear. Check the names and the number of participants.'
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

  it('leaves an empty field of a table empty', () => {
    const rows = FIELDS.flatMap(([name, value]) => name === 'jobRole1' ? ['taxAgency\t\t', `${name}\t${value}\t`] : [`${name}\t${value}\t`])
    expect(parseSalesFormAlert(body(...rows, 'foodRestrictions\t\t', 'optin\ton\t'))).toMatchObject({ foodRestrictions: '', billing: { tax_agency: '' } })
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
    it('reads every copy of one email alike, so the portal knows the request again', () => {
      const alert = eloqua('1. Maria Ana, Dela Cruz, ana@sample.example, 0917 123 4567 2. Bea Lim', { food: 'One vegetarian', other: 'Invoice to acct@sample.example, thank you. Front row for two people, and a ramp' }).body
      const content = formContent(parseSalesFormAlert({ body: alert })!)
      const note = 'Please take this one.\r\nCompany name: Sample Foods, second plant\r\nEmail: colleague@office.example\r\nCertificate Number: to follow\r\nBen Yu | https://office.example/?rep=BY&utm_source=signature\r\n\r\nFrom: Eloqua\r\n'
      const wrap = (width: number, mark = '') => alert.split('\r\n').map((line) => mark + line.replace(new RegExp(`(.{${width - 15},${width}}) `, 'g'), `$1\r\n${mark}`)).join('\r\n')
      const copies = { note: note + alert, wrapped: wrap(76), narrow: wrap(60), quoted: wrap(72, '> '), linked: alert.replace(/\S+@sample\.example/g, '$& <mailto:$&> ').replace(/0917 123 4567/g, '$& <tel:0917%20123%204567>') }
      for (const [name, copy] of Object.entries(copies)) {
        expect([name, copy === alert]).toEqual([name, false])
        expect([name, formContent(parseSalesFormAlert({ body: copy })!)]).toEqual([name, content])
      }
    })
    it('keeps an empty field empty when a remark repeats a label', () => {
      const unassigned = eloqua('Ana Santos', { other: 'Sales representative: Ben Yu' }).body.replaceAll('Phone: 917 000 0000 Sales representative: Alex Rep', 'Phone: 917 000 0000').replaceAll('salesRepName\r\nAlex Rep\r\n', 'salesRepName\r\n')
      expect(parseSalesFormAlert({ body: unassigned })).toMatchObject({ contactPhone: '917 000 0000', company: 'SAMPLE FOODS INC.' })
    })
    it('keeps an address in angle brackets in a remark, and says when a remark is too long', () => {
      const other = 'Copy Ben Yu <ben@sample.example> on the invoice'
      expect(parseSalesFormAlert({ body: eloqua('Ana Santos', { other }).body.replace(other, 'Copy Ben Yu  on the invoice') })).toMatchObject({ otherRequests: other, warnings: [] })
      expect(parseSalesFormAlert(eloqua('Ana Santos', { other: 'word '.repeat(500) }))?.warnings).toEqual(['A remark is longer than 2,000 characters. Its end is missing below.'])
    })
    it('takes the campaign and the code from the link of the form', () => {
      const linked = eloqua('Ana Santos').body.replace('?rep=AX', '?rep=AX&utm_source=linkedin&utm_campaign=2027_q1_iso_45001_internal_auditor').replace('\r\nrep=AX\r\n', '\r\nrep=AX&utm_source=linkedin&utm_campaign=2027_q1_iso_45001_inter\r\n')
      expect(parseSalesFormAlert({ body: linked })).toMatchObject({ source: 'linkedin / 2027_q1_iso_45001_internal_auditor', repCode: 'AX' })
    })
    it('reads a long email fast, also one that is no alert', () => {
      const start = performance.now()
      for (const run of [' ', '\r\n', 'a', '@', '- ', 'financeSummary ']) {
        parseSalesFormAlert({ body: `Good day,${run.repeat(200_000 / run.length)}Regards` })
        parseSalesFormAlert(eloqua(`1. Ana Santos${run.repeat(4000 / run.length)}2. Bea Lim`, { other: 'please prepare the seats '.repeat(1500) }))
      }
      // The first version needed minutes here. The limit is wide, because a build machine is slow.
      expect(performance.now() - start).toBeLessThan(5000)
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
  it('reads dates and tax numbers', () => {
    expect([readFormDate('2/5/2027'), readFormDate('02/30/2027'), readFormDate('15 February')]).toEqual(['2027-02-05', '', ''])
    expect(readTin('123456789', '00001')).toEqual({ tin: '123-456-789', branch_code: '00001' })
    expect(readTin('123-456')).toEqual({ tin: '', branch_code: '' })
  })
})
