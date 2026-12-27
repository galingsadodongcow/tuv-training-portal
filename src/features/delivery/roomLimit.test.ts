import { describe, expect, it } from 'vitest'
import { isConfirmedSession, roomLimit, sessionRoomLimit } from './rules'

const hall = { id: 'hall', venue_type: 'physical', capacity: 40 }
const online = { id: 'online', venue_type: 'virtual', capacity: null }
const small = { id: 'small', capacity: 10 }
const wide = { id: 'wide', capacity: 60 }

describe('roomLimit', () => {
  it('is the smaller of venue and room, and none for a virtual venue', () => {
    expect(roomLimit(hall)).toBe(40)
    expect(roomLimit(hall, small)).toBe(10)
    expect(roomLimit(hall, wide)).toBe(40)
    expect(roomLimit(online)).toBeNull()
    expect(roomLimit(undefined, small)).toBeNull()
  })
  it('takes the smallest place over all days', () => {
    const blocks = [{ venue_id: 'hall', room_id: null }, { venue_id: 'hall', room_id: 'small' }]
    expect(sessionRoomLimit(blocks, [hall, online], [small])).toBe(10)
    expect(sessionRoomLimit([{ venue_id: 'online', room_id: null }], [hall, online], [small])).toBeNull()
  })
  it('counts a session as confirmed from publication, Go or open registration', () => {
    const draft = { publication_status: 'draft', go_status: 'pending', status: 'scheduled' } as const
    expect(isConfirmedSession(draft)).toBe(false)
    expect(isConfirmedSession({ ...draft, publication_status: 'published' })).toBe(true)
    expect(isConfirmedSession({ ...draft, go_status: 'go' })).toBe(true)
    expect(isConfirmedSession({ ...draft, status: 'open' })).toBe(true)
  })
})
