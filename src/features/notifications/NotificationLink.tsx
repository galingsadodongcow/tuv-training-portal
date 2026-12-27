'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { countLabel } from './kinds'

/**
 * The bell in the top bar. The browser asks for the number after the page is there, and again on every address,
 * so no page waits for it. A failed read shows the bell without a number.
 * The number does not come through a Suspense boundary in the page: the development server's React
 * broke off the answer of whole pages on that boundary.
 */
export function NotificationLink() {
  const address = `${usePathname()}?${useSearchParams()}`
  const [count, setCount] = useState(0)

  useEffect(() => {
    const request = new AbortController()
    fetch('/api/notifications/count', { signal: request.signal, cache: 'no-store' })
      .then((answer) => (answer.ok ? answer.json() : null))
      .then((body: { count: number | null } | null) => setCount(body?.count ?? 0))
      .catch(() => { if (!request.signal.aborted) setCount(0) })
    return () => request.abort()
  }, [address])

  return (
    <Link href="/notifications" className="bell" aria-label={count ? `Notifications, ${count} unread` : 'Notifications'}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /></svg>
      {count ? <span className="bell-count" aria-hidden="true">{countLabel(count)}</span> : null}
    </Link>
  )
}
