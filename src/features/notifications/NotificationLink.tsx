import Link from 'next/link'
import { countLabel } from './kinds'
import { getUnreadCount } from './queries'

/** The bell in the top bar. The page never waits for it, and a failed count shows the bell without a number. */
export async function NotificationLink() {
  const count = await getUnreadCount().catch(() => null)
  return <Bell count={count ?? 0} />
}

export function Bell({ count }: { count: number }) {
  return (
    <Link href="/notifications" className="bell" aria-label={count ? `Notifications, ${count} unread` : 'Notifications'}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /></svg>
      {count ? <span className="bell-count" aria-hidden="true">{countLabel(count)}</span> : null}
    </Link>
  )
}
