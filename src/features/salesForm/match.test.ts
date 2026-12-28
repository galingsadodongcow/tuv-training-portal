import { describe, expect, it } from 'vitest'
import { financeText, missingForFinance } from './financeText'
import { formContent, formSummary, matchFormCourse } from './match'
import { parseSalesFormAlert } from './parseAlert'
import { waitingNames } from './types'

// Made-up data. This repository is public.
const courses = [
  { id: 'ohs', code: 'OHS-IA', title: 'ISO 45001:2018 Internal Auditor Training Course' },
  { id: 'qms', code: 'QMS-IA', title: 'ISO 9001:2015 Internal Auditor Training Course' },
  { id: 'food', code: 'FS-01', title: 'Food Safety Awareness' },
  { id: 'ims-doc', code: 'IMS-DOC', title: 'Integrated Management Systems Documentation (ISO 9001, ISO 14001, ISO 45001)' },
  { id: 'ims-aw', code: 'IMS-AW', title: 'Integrated Management Systems Awareness (ISO 9001, ISO 14001, ISO 45001)' },
]

describe('course of a form request', () => {
  it('takes the same title without filler words, or the code in the title', () => {
    expect(matchFormCourse(courses, 'ISO 45001:2018 Internal Auditor Training')).toEqual({ courseId: 'ohs', closest: [] })
    expect(matchFormCourse(courses, 'Awareness session (FS-01)').courseId).toBe('food')
    // The code of another course that only starts the same.
    expect(matchFormCourse(courses, 'QMS-IA-REF').courseId).toBeNull()
  })
  it('takes the same words in another order, because customers type the title', () => {
    expect(matchFormCourse(courses, 'Integrated Management Systems (ISO 9001, ISO 14001, ISO 45001) Documentation Training')).toEqual({ courseId: 'ims-doc', closest: [] })
    expect(matchFormCourse(courses, 'Documentation of an Integrated Management System, ISO 9001, 14001 and 45001').courseId).toBe('ims-doc')
    // One word less or another year is another title, so a person chooses. The nearest course comes first.
    const near = matchFormCourse(courses, 'Integrated Management Systems Documentation (ISO 9001, ISO 14001)')
    expect([near.courseId, near.closest[0], near.closest[1]]).toEqual([null, 'ims-doc', 'ims-aw'])
    expect(matchFormCourse(courses, 'Internal Auditor ISO 9001:2026').courseId).toBeNull()
  })
  it('suggests, and does not decide, when titles only come close', () => {
    expect(matchFormCourse(courses, 'ISO 45001 Internal Auditor')).toEqual({ courseId: null, closest: ['ohs', 'qms'] })
    expect(matchFormCourse([...courses, { id: 'twin', code: 'FS-02', title: 'Food safety awareness course' }], 'Food Safety Awareness').courseId).toBeNull()
    expect(matchFormCourse(courses, 'Forklift Operation')).toEqual({ courseId: null, closest: [] })
    expect(matchFormCourse(courses, '')).toEqual({ courseId: null, closest: [] })
  })
})

const alertOf = (extra: string) => parseSalesFormAlert({ body: [
  'Request type: Registration', 'Training title: Food Safety Awareness', 'Mode of training: Virtual', 'Training start date: 02/15/2027', 'Participants: ', 'Juan Dela Cruz, juan@sample.example',
  'Food restrictions: No shellfish', 'Sales representative: Alex Rep', '', 'Company name: Sample Foods', 'TIN: 123-456-789-00000', 'Contact person: Ana Cruz', 'Email: ana@sample.example', 'Phone: 09170000000', extra].join('\n') })!

describe('lead text and fingerprint', () => {
  it('keeps people, remarks and tax details out of the lead text', () => {
    expect(formSummary(alertOf(''), '2027-02-15', '')).toBe('Sales form registration: Food Safety Awareness. Virtual. Starts 2027-02-15')
    expect(formSummary({ requestType: 'proposal', trainingTitle: 'X'.repeat(300), mode: '' }, '', 'Y'.repeat(900))).toHaveLength(1000)
  })
  it('is the same for each copy of one submission and differs for a corrected one', () => {
    expect(formContent(alertOf('Unsubscribe here'))).toBe(formContent(alertOf('')))
    expect(formContent(alertOf('foodRestrictions: Vegan'))).toBe(formContent(alertOf('')))
    expect(formContent({ ...alertOf(''), participants: [] })).not.toBe(formContent(alertOf('')))
  })
})

describe('text for Finance', () => {
  const billing = { registered_name: 'Sample Foods Corporation', tin: '123-456-789', branch_code: '00000', tax_classification: 'zero_rated', tax_agency: 'PEZA', tax_certificate_number: 'SAMPLE-1', address: '12 Sample Street', city: 'Makati', postal_code: null, country: 'Philippines' }
  it('uses the labels of the form and leaves out what is empty', () => {
    expect(financeText({ company: 'Sample Foods', billing, contact: { full_name: 'Ana Cruz', job_title: null, email: 'ana@sample.example', phone: null }, salesOwner: 'Alex Rep' })).toBe([
      'Company name: Sample Foods', 'Registered business name: Sample Foods Corporation', 'TIN: 123-456-789-00000', 'Address: 12 Sample Street', 'City: Makati', 'Country: Philippines',
      'Tax classification: Zero-rated', 'Registering agency: PEZA', 'Certificate number: SAMPLE-1', 'Contact person: Ana Cruz', 'Email: ana@sample.example', 'Sales representative: Alex Rep'].join('\n'))
  })
  it('names what is still missing', () => {
    expect(missingForFinance(billing)).toEqual([])
    expect(missingForFinance({ ...billing, tin: null, tax_agency: null })).toEqual(['TIN', 'registering agency'])
    expect(missingForFinance({ ...billing, tax_classification: 'vat_liable', tax_agency: null, tax_certificate_number: null })).toEqual([])
  })
})

describe('names that wait for a roster', () => {
  const person = (position: number, participant_id: string | null) => ({ position, full_name: `Person ${position}`, email: null, participant_id })
  const participants = [person(1, 'a'), person(2, 'b'), person(3, null)]
  it('counts a name without a record, and a name whose session was cancelled', () => {
    expect(waitingNames({ participants, roster: { session_id: 's', problem: null, states: { 1: 'registered', 2: 'cancelled' } } })).toBe(1)
    expect(waitingNames({ participants, roster: { session_id: 's', problem: null, states: { 1: 'session_cancelled', 2: 'session_cancelled' } } })).toBe(3)
    expect(waitingNames({ participants, roster: null })).toBe(1)
  })
})
