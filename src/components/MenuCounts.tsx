'use client'

import { useEffect, useSyncExternalStore } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'

export type MenuCountArea = 'leads' | 'order-queue' | 'approvals'
export type MenuCountValues = Partial<Record<MenuCountArea, number>>

const KEY = 'academy:menu-counts'
const FRESH_MS = 60_000
const TEXT: Record<MenuCountArea, string> = { leads: 'without an owner', 'order-queue': 'waiting for acceptance', approvals: 'waiting for a decision' }

const NONE: MenuCountValues = {}
let values: MenuCountValues = NONE
let readAt = 0
let reader = ''
const listeners = new Set<() => void>()
const listen = (changed: () => void) => { listeners.add(changed); return () => { listeners.delete(changed) } }
function put(next: MenuCountValues, user: string, at: number) {
  values = next
  reader = user
  readAt = at
  for (const changed of listeners) changed()
}

/**
 * Reads what waits in the shared lists for the menu. The browser asks after the page is there, at most once a minute,
 * and again after a save. No page waits for it. The numbers stay in this browser tab between full page loads.
 */
export function MenuCounts({ user }: { user: string }) {
  const search = useSearchParams()
  const saved = search.get('message') ?? ''
  const address = `${usePathname()}?${search}`

  useEffect(() => {
    if (reader !== user) {
      try {
        const kept = JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null') as { user: string; at: number; values: MenuCountValues } | null
        put(kept?.user === user ? kept.values : NONE, user, kept?.user === user ? kept.at : 0)
      } catch {
        put(NONE, user, 0)
      }
    }
    // A save makes the numbers old until an answer is here, also when the address moves on before that.
    if (saved) readAt = 0
    if (Date.now() - readAt < FRESH_MS) return
    const request = new AbortController()
    fetch('/api/menu-counts', { signal: request.signal, cache: 'no-store' })
      .then((answer) => (answer.ok ? answer.json() as Promise<{ counts: MenuCountValues }> : null))
      .then((body) => {
        if (!body) return
        const at = Date.now()
        put(body.counts, user, at)
        window.sessionStorage.setItem(KEY, JSON.stringify({ user, at, values: body.counts }))
      })
      .catch(() => { /* The menu then keeps the last numbers. */ })
    return () => request.abort()
  }, [address, saved, user])

  return null
}

/** The square with the number beside a page of the menu. Nothing waits: no square. */
export function NavCount({ area, id }: { area: string; id: string }) {
  const count = useSyncExternalStore(listen, () => values, () => NONE)[area as MenuCountArea]
  // Hidden from the name of the link. The link points here for its description.
  return count ? <span id={id} className="nav-count" aria-hidden="true">{count > 99 ? '99+' : count}<span className="sr-only"> {TEXT[area as MenuCountArea]}</span></span> : null
}
