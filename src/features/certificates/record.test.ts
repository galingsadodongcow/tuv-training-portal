import { describe, expect, it } from 'vitest'
import type { DeliveryWorkspace, Participant } from '../delivery/types'
import { certificateRecord, TRAINER_NOT_AVAILABLE } from './record'

const session = { id: 's1', session_number: 7, course_id: 'c1', trainer_id: 't1', order_id: null, ends_at: '2026-12-31T20:30:00Z' }
const workspace = (sessionChange = {}, change = {}) => ({
  sessions: [{ ...session, ...sessionChange }],
  courses: [{ id: 'c1', code: 'ISO', title: 'Course' }],
  orders: [{ id: 'o1', customer_id: 'k2' }],
  customers: [{ id: 'k1', name: 'Public customer' }, { id: 'k2', name: 'Order customer' }],
  trainers: [{ id: 't1', name: 'Active trainer', is_active: true }],
  ...change,
}) as unknown as DeliveryWorkspace
const person = { id: 'p1', session_id: 's1', customer_id: 'k1', certificate_issued_at: '2026-12-27T06:00:00Z' } as Participant

describe('certificate record', () => {
  it('opens for a public session, with the customer of the person', () => {
    const record = certificateRecord(workspace(), person)
    expect(record?.customer.name).toBe('Public customer')
    expect(record?.trainer.name).toBe('Active trainer')
    expect(record?.completedAt).toBe('January 1, 2027')
  })

  it('keeps the customer of the order for a private session', () => {
    expect(certificateRecord(workspace({ order_id: 'o1' }), person)?.customer.name).toBe('Order customer')
  })

  it('still opens after the trainer left', () => {
    expect(certificateRecord(workspace({}, { trainers: [] }), person, 'Former trainer')?.trainer.name).toBe('Former trainer')
    expect(certificateRecord(workspace({}, { trainers: [] }), person)?.trainer.name).toBe(TRAINER_NOT_AVAILABLE)
  })
})
