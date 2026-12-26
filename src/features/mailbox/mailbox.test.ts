import { burn } from '@kenjiuno/msgreader/lib/Burner'
import { TypeEnum } from '@kenjiuno/msgreader/lib/Reader'
import { describe, expect, it } from 'vitest'
import { matchCourse, matchSession, requirementSummary } from './match'
import { parseWebshopEmail, type WebshopOrder } from './parseWebshopEmail'
import { readOutlookFile, type OutlookEmail } from './readOutlookFile'

// All names, companies and numbers below are made up. This repository is public.
const ORDER_BODY = [
  'Below you will receive all the details you need for your booking 60000000000001:', '',
  'Address of your company / authority', 'Example College, Inc', '1 Sample St, Manila', '1000 Manila', 'Pilipinas ', '',
  'Your contact data', 'Dr.', 'Alex Q. Santos', '09170000000', 'Alex@example.com ', '',
  'Your VAT ID: 000 ', '', 'Payment method: Invoice', '', '',
  'Sample Awareness (Event number: PH-X01-Aw-Sample Awareness) ', '',
  '02/15/2027 – 02/16/2027', 'Virtual Classroom ', 'Virtual learning ', '₱5,000.00 ', 'Net price (plus VAT) ', '₱5,600.00 ', 'Gross price (including VAT) ',
  '1 Participants \t', 'Participant: ', 'Dr. Alex Q. Santos, E-Mail-Adresse: alex@example.com, Remark: ', '',
  'Sample Lead Auditor (eLearning / Self-study) (Event number: PH-X01-LA-EL) ', '',
  'Always available', 'Online ', 'E-learning ', '₱50,000.00 ', 'Net price (plus VAT) ', '₱56,000.00 ', 'Gross price (including VAT) ',
  '1 Participants \t', 'Participant: ', 'Jamie Cruz, E-Mail-Adresse: jamie@example.com, Remark: Vegetarian', '',
  'Order total: ₱55,000.00 excl. VAT, ₱61,600.00 incl. VAT ', '',
].join('\r\n')

const ENQUIRY_BODY = [
  'New request for an in-house seminar or for a bookable seminar date: ', 'Sample Transition ', '',
  'Interested in: In-house offer', '', 'Number of participants: 80', '',
  'Your questions or requests: ', 'First question.', '', 'Second question.', '', '',
  'I would like an individual adjustment of the course: No', '',
  'Address of your company / authority \t', 'Company\t Example Works, Inc.\t ', 'Street\t 2 Sample Park\t ', 'ZIP Code\t 4000\t ', 'City\t Cavite\t ', 'Country\t PH\t ', '',
  'Where should the course take place? \t', 'Selection\t Address as above\t ', '',
  'Your contact details \t', 'Firstname\t Robin\t ', 'Lastname\t Reyes\t ', 'E-mail\t robin@example.com\t ', 'Phone\t 09180000000\t ', '',
].join('\r\n')

function email(body: string, subject = ''): OutlookEmail {
  return { messageId: null, subject, senderEmail: 'shop@example.com', sentAt: null, body }
}

function outlookFile(subject: string, body: string): ArrayBuffer {
  const text = (name: string, value: string) => {
    const bytes = new Uint8Array(Buffer.from(value, 'utf16le'))
    return { name, type: TypeEnum.DOCUMENT, binaryProvider: () => bytes, length: bytes.length }
  }
  const file = burn([
    { name: 'Root Entry', type: TypeEnum.ROOT, length: 0, children: [1, 2] },
    text('__substg1.0_0037001F', subject),
    text('__substg1.0_1000001F', body),
  ])
  return new Uint8Array(file).buffer
}

describe('webshop order email', () => {
  it('reads the booking, contact, courses and participants', () => {
    const order = parseWebshopEmail(email(ORDER_BODY, 'Details of your booking 60000000000001 at Example'))
    expect(order).toMatchObject({
      kind: 'order', bookingNumber: '60000000000001', vatId: '000', paymentMethod: 'Invoice',
      contactName: 'Alex Q. Santos', contactPhone: '09170000000', contactEmail: 'alex@example.com',
      addressLines: ['Example College, Inc', '1 Sample St, Manila', '1000 Manila', 'Pilipinas'],
      netTotal: 55000, grossTotal: 61600, warnings: [],
      lines: [
        { title: 'Sample Awareness', courseCode: 'PH-X01-Aw', startsOn: '2027-02-15', endsOn: '2027-02-16', deliveryType: 'virtual', netPrice: 5000, grossPrice: 5600, participantCount: 1 },
        { title: 'Sample Lead Auditor (eLearning / Self-study)', courseCode: 'PH-X01-LA-EL', startsOn: null, deliveryType: 'e_learning', netPrice: 50000, participants: [{ name: 'Jamie Cruz', email: 'jamie@example.com', remark: 'Vegetarian' }] },
      ],
    })
  })

  it('warns when the totals or participant counts disagree', () => {
    expect(parseWebshopEmail(email(ORDER_BODY.replace('₱55,000.00', '₱54,000.00'))).warnings).toEqual(['The course prices do not add up to the order total.'])
    expect(parseWebshopEmail(email(ORDER_BODY.replace('1 Participants', '2 Participants'))).warnings).toContain('Sample Awareness states 2 participants but lists 1.')
  })
})

describe('unit price', () => {
  const twoSeats = (total: string) => parseWebshopEmail(email(ORDER_BODY.replace('1 Participants', '2 Participants').replace('₱55,000.00', total))) as WebshopOrder

  it('uses the order total to tell a price per participant from a line price', () => {
    expect(twoSeats('₱60,000.00').lines.map((line) => line.unitPrice)).toEqual([5000, 50000])
    expect(twoSeats('₱55,000.00').lines.map((line) => line.unitPrice)).toEqual([2500, 50000])
    expect(twoSeats('₱99,000.00').lines.map((line) => line.unitPrice)).toEqual([null, null])
  })
})

describe('catalogue matching', () => {
  const courses = [{ id: 'aw', code: 'PH-X01-AW', title: 'Sample Awareness' }, { id: 'tr', code: 'PH-X02-TR', title: 'Sample Transition' }]
  const session = { id: 'one', session_number: 1, course_id: 'aw', learning_type: 'virtual' as const, starts_at: '2027-02-15T00:30:00Z', capacity: 20, minimum_participants: 8, status: 'open', offering_type: 'public' as const, publication_status: 'published' as const }

  it('matches a course by code, then by title', () => {
    expect(matchCourse(courses, 'PH-X01-Aw', 'Other title')?.id).toBe('aw')
    expect(matchCourse(courses, '', 'sample transition')?.id).toBe('tr')
    expect(matchCourse(courses, 'PH-X01-LA-EL', 'Sample Lead Auditor')).toBeUndefined()
  })

  it('matches one published session on the Manila start date', () => {
    const line = { startsOn: '2027-02-15', deliveryType: 'virtual' as const }
    expect(matchSession([session], 'aw', line)?.id).toBe('one')
    expect(matchSession([session, { ...session, id: 'two' }], 'aw', line)).toBeUndefined()
    expect(matchSession([session], 'aw', { ...line, startsOn: '2027-02-16' })).toBeUndefined()
  })

  it('keeps the summary within the database limit', () => {
    expect(requirementSummary(parseWebshopEmail(email(ORDER_BODY, 'booking 60000000000001')))).toContain('Webshop booking 60000000000001')
    expect(requirementSummary(parseWebshopEmail(email(ENQUIRY_BODY.replace('First question.', 'x'.repeat(3000))))).length).toBe(1000)
  })
})

describe('training request email', () => {
  it('reads the request, company and contact', () => {
    expect(parseWebshopEmail(email(ENQUIRY_BODY))).toMatchObject({
      kind: 'enquiry', courseTitle: 'Sample Transition', interest: 'In-house offer', participantCount: 80,
      request: 'First question.\n\nSecond question.', individualAdjustment: 'No',
      company: 'Example Works, Inc.', street: '2 Sample Park', zipCode: '4000', city: 'Cavite', country: 'PH',
      trainingLocation: { Selection: 'Address as above' },
      firstName: 'Robin', lastName: 'Reyes', email: 'robin@example.com', phone: '09180000000', warnings: [],
    })
  })

  it('rejects other emails', () => {
    expect(() => parseWebshopEmail(email('Hello'))).toThrow('not a webshop booking')
  })
})

describe('Outlook file', () => {
  it('reads the subject and text of a .msg file', () => {
    const message = readOutlookFile(outlookFile('Request', ENQUIRY_BODY))
    expect(message.subject).toBe('Request')
    expect(parseWebshopEmail(message).kind).toBe('enquiry')
  })

  it('rejects files that are not Outlook messages', () => {
    expect(() => readOutlookFile(new TextEncoder().encode('plain text').buffer)).toThrow('.msg')
    expect(() => readOutlookFile(new ArrayBuffer(0))).toThrow('.msg')
  })
})
