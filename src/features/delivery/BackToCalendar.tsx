'use client'

import Link from 'next/link'
import { useSyncExternalStore, type ReactNode } from 'react'
import { CALENDAR_RETURN_KEY } from './CalendarAssist'

const subscribeToNothing = () => () => {}

function savedCalendar(): string {
  try {
    const saved = window.sessionStorage.getItem(CALENDAR_RETURN_KEY)
    return saved?.startsWith('/training?') ? saved : '/training'
  } catch {
    return '/training'
  }
}

/** A link to the training calendar as this person left it: same month, filters and open session. */
export function BackToCalendar({ children }: { children: ReactNode }) {
  const href = useSyncExternalStore(subscribeToNothing, savedCalendar, () => '/training')
  return <Link href={href}>{children}</Link>
}
