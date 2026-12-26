import { describe, expect, it } from 'vitest'
import { deliverySection, financeSection, salesSection, withAllowedLinks } from './overview'

const today = '2027-03-10'
const value = (section: { items: { label: string; value: number }[] }, label: string) => section.items.find((item) => item.label === label)?.value

describe('salesSection', () => {
  it('counts open work and leaves closed leads out', () => {
    const section = salesSection({
      inquiries: [
        { status: 'new', owner_id: null, follow_up_on: null },
        { status: 'qualified', owner_id: 'a', follow_up_on: '2027-03-09' },
        { status: 'won', owner_id: 'a', follow_up_on: '2027-01-01' },
        { status: 'lost', owner_id: null, follow_up_on: null },
      ],
      quotations: [{ status: 'sent', approval_status: 'approved' }, { status: 'draft', approval_status: 'pending' }],
      orders: [{ status: 'pending_operations' }, { status: 'returned' }, { status: 'completed' }],
    } as never, today)
    expect(value(section, 'open leads')).toBe(2)
    expect(value(section, 'leads without an owner')).toBe(1)
    expect(value(section, 'follow-ups overdue')).toBe(1)
    expect(value(section, 'quotations with the customer')).toBe(1)
    expect(value(section, 'discounts waiting for approval')).toBe(1)
    expect(value(section, 'orders waiting for Operations')).toBe(1)
    expect(value(section, 'orders returned to Sales')).toBe(1)
  })
})

describe('deliverySection', () => {
  const session = (id: string, starts: string, extra = {}) => ({ id, status: 'scheduled', starts_at: `${starts}T01:00:00Z`, timezone: 'Asia/Manila', minimum_participants: 2, capacity: 10, go_status: 'pending', trainer_id: 't', ...extra })
  it('reads the next 30 days in the business date and counts seats once', () => {
    const section = deliverySection({
      sessions: [
        session('soon', '2027-03-12'),
        session('edge', '2027-04-09', { go_status: 'go', trainer_id: null }),
        session('late', '2027-04-10'),
        session('past', '2027-03-09'),
        session('cancelled', '2027-03-15', { status: 'cancelled' }),
        session('running', '2027-03-09', { status: 'in_progress' }),
      ],
      reservations: [{ session_id: 'soon', status: 'confirmed', confirmed_seats: 2, waitlisted_seats: 0 }],
      participants: [
        { session_id: 'running', status: 'registered', attendance_status: 'pending', assessment_status: 'pending', certificate_status: 'not_eligible', order_line_id: null },
        { session_id: 'x', status: 'completed', attendance_status: 'present', assessment_status: 'passed', certificate_status: 'eligible', order_line_id: null },
      ],
    } as never, today)
    expect(value(section, 'sessions in the next 30 days')).toBe(2)
    expect(value(section, 'of them below minimum seats')).toBe(1)
    expect(value(section, 'of them without a go or no-go decision')).toBe(1)
    expect(value(section, 'of them without a trainer')).toBe(1)
    expect(value(section, 'sessions in progress')).toBe(1)
    expect(value(section, 'certificates ready to issue')).toBe(1)
  })
})

describe('financeSection', () => {
  it('compares completed sessions with their PnL', () => {
    const section = financeSection({ sessions: [{ id: 'a', status: 'completed' }, { id: 'b', status: 'completed' }, { id: 'c', status: 'scheduled' }] } as never, [{ session_id: 'a', status: 'signed' }, { session_id: 'b', status: 'pending_approval' }] as never)
    expect(value(section, 'PnL waiting for sign-off')).toBe(1)
    expect(value(section, 'completed sessions without a signed PnL')).toBe(1)
    expect(value(section, 'PnL signed')).toBe(1)
  })
})

describe('withAllowedLinks', () => {
  it('keeps a link only to a page the role opens', () => {
    const [section] = withAllowedLinks([{ key: 's', title: 'S', note: '', items: [{ label: 'a', value: 1, href: '/leads?owner=unassigned' }, { label: 'b', value: 1, href: '/sales?tab=orders' }] }], ['/leads'])
    expect(section.items.map((item) => item.href)).toEqual(['/leads?owner=unassigned', null])
  })
})
