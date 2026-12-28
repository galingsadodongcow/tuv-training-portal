import type { DeliverySession } from '@/features/delivery/types'
import type { CourseWebshop, MarketingKind, MarketingRequest, MarketingStatus, MarketingWorkspace, SessionWebshop } from './types'

export const MARKETING_KINDS: Record<MarketingKind, string> = {
  campaign: 'Campaign',
  social_post: 'Social media post',
  email: 'Email',
  design: 'Design or print',
  webshop: 'Webshop change',
  other: 'Other',
}

export const MARKETING_STATUS_LABELS: Record<MarketingStatus, string> = {
  new: 'New',
  in_progress: 'In progress',
  awaiting_info: 'Awaiting information',
  done: 'Done',
  declined: 'Declined',
  cancelled: 'Cancelled',
}

type SellableSession = Pick<DeliverySession, 'offering_type' | 'publication_status' | 'status' | 'starts_at'>

export function isSellable(session: SellableSession, now: Date): boolean {
  return session.offering_type === 'public' && session.publication_status === 'published'
    && ['scheduled', 'open'].includes(session.status) && new Date(session.starts_at) > now
}

export type WebshopGap = 'product' | 'listing' | 'dates' | 'remove'

export const WEBSHOP_GAP_LABELS: Record<WebshopGap, string> = {
  product: 'Publish the PIMCore product',
  listing: 'Publish the Docebo session',
  dates: 'Update the dates in Docebo',
  remove: 'Take the session off Docebo',
}

// What the webshop still needs to match the training calendar.
export function webshopGaps(session: SellableSession, course: CourseWebshop | undefined, listing: SessionWebshop | undefined, now: Date): WebshopGap[] {
  if (!isSellable(session, now)) {
    return listing?.is_live && new Date(session.starts_at) > now ? ['remove'] : []
  }
  const gaps: WebshopGap[] = []
  if (!course?.is_live) gaps.push('product')
  if (!listing?.is_live) gaps.push('listing')
  else if (listing.listed_starts_at === null || Date.parse(listing.listed_starts_at) !== Date.parse(session.starts_at)) gaps.push('dates')
  return gaps
}

export function webshopRows(sessions: DeliverySession[], marketing: MarketingWorkspace, now: Date) {
  const courseById = new Map(marketing.courses.map((item) => [item.course_id, item]))
  const listingById = new Map(marketing.sessions.map((item) => [item.session_id, item]))
  return sessions
    .map((session) => {
      const course = courseById.get(session.course_id)
      const listing = listingById.get(session.id)
      return { session, course, listing, gaps: webshopGaps(session, course, listing, now), sellable: isSellable(session, now) }
    })
    .filter((row) => row.sellable || row.gaps.length)
    .sort((a, b) => a.session.starts_at.localeCompare(b.session.starts_at))
}

/** A request that waits for information is still open: the work is not done. */
export function isOpenRequest(request: Pick<MarketingRequest, 'status'>): boolean {
  return request.status === 'new' || request.status === 'in_progress' || request.status === 'awaiting_info'
}

/**
 * The address of the action queue for an address of the first queue (/marketing?tab=queue).
 * Saved links and older notifications keep working, with the search and the view they name.
 */
export function actionQueueHref(query: { view?: string; q?: string; kind?: string; source?: string; new?: string; act?: string; message?: string; error?: string }): string {
  if (query.act && /^[0-9a-f-]{36}$/i.test(query.act)) return `/marketing/requests/${query.act}`
  const views: Record<string, string> = { overdue: 'overdue', done: 'done', declined: 'closed', cancelled: 'closed', all: 'all' }
  const params = new URLSearchParams()
  const set = (key: string, value: string | undefined) => { if (value) params.set(key, value) }
  set('view', views[query.view ?? ''])
  set('q', query.q)
  set('kind', query.kind)
  set('origin', query.source === 'session' ? 'session_change' : query.source === 'person' ? 'person' : undefined)
  set('new', query.new)
  set('message', query.message)
  set('error', query.error)
  const text = params.toString()
  return text ? `/marketing/requests?${text}` : '/marketing/requests'
}

export function displayRequestNumber(value: number): string {
  return `MKT-${String(value).padStart(5, '0')}`
}
