import { describe, expect, it } from 'vitest'
import { IMPORT_FIELDS, mapColumns, matchSessions, type PortalCourse, type PortalSession } from './importing'
import { actionQueueHref, isOpenRequest } from './rules'

const course: PortalCourse = { id: 'c1', code: 'PH-C00-SAMPLE', title: 'Sample', pimcore_id: 'P-1', product_live: true, prices: [] }
const session: PortalSession = {
  id: 's1', session_number: 7, course_id: 'c1', learning_type: 'virtual', date: '2027-03-15', starts_at: '2027-03-15T01:00:00.000Z', ends_at: '2027-03-15T09:00:00.000Z',
  docebo_id: 'D-1', listing_live: true, listed_starts_at: '2027-03-15T01:00:00.000Z', webshop_url: 'https://academy.example.com/a', venue: 'Online room', open: true,
}
const headers = IMPORT_FIELDS.docebo_sessions.map((field) => field.key)
const columns = mapColumns('docebo_sessions', headers).columns
const row = (url: string) => matchSessions([['D-1', 'PH-C00-SAMPLE', '2027-03-15', '09:00', '17:00', 'Online', 'yes', url]], columns, [course], [session])[0]

describe('a Docebo row against the record', () => {
  it('is already on record when nothing differs, and proposes no change', () => {
    const result = row('https://academy.example.com/a')
    expect(result.match_status).toBe('unchanged')
    expect(result.changes.filter((change) => change.action === 'record' || change.action === 'replace')).toEqual([])
  })
  it('is an update when only the webshop address is new', () => {
    const result = row('https://academy.example.com/b')
    expect(result.match_status).toBe('matched')
    expect(result.action).toBe('update')
    expect(result.changes.find((change) => change.field === 'webshop_url')).toMatchObject({ existing: 'https://academy.example.com/a', imported: 'https://academy.example.com/b', action: 'replace' })
  })
  it('shows the venue of the portal session', () => {
    expect(row('').changes.find((change) => change.field === 'venue')?.existing).toBe('Online room')
  })
})

describe('the action queue', () => {
  it('counts a request that waits for information as open', () => {
    expect(isOpenRequest({ status: 'awaiting_info' })).toBe(true)
    expect(isOpenRequest({ status: 'done' })).toBe(false)
  })
  it('keeps the search and the view of an older link', () => {
    expect(actionQueueHref({})).toBe('/marketing/requests')
    expect(actionQueueHref({ q: 'MKT-00012' })).toBe('/marketing/requests?q=MKT-00012')
    expect(actionQueueHref({ view: 'declined', source: 'session' })).toBe('/marketing/requests?view=closed&origin=session_change')
    expect(actionQueueHref({ new: '1' })).toBe('/marketing/requests?new=1')
    expect(actionQueueHref({ act: '//evil.example' })).toBe('/marketing/requests')
  })
})
