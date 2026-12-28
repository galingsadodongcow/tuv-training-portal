'use client'

import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { listAddress } from '@/lib/listMemory'
import { parseOpen } from './open'

// Most pages open without a record, so the body of the panel loads with the first one.
const RecordView = lazy(() => import('./RecordView'))

// The record in the address bar. The Back button changes it at once, before the page around it is told.
const listeners = new Set<() => void>()
const tell = () => { for (const changed of listeners) changed() }
const listen = (changed: () => void) => {
  listeners.add(changed)
  window.addEventListener('popstate', changed)
  return () => { listeners.delete(changed); window.removeEventListener('popstate', changed) }
}
const inAddress = () => {
  const open = parseOpen(new URLSearchParams(window.location.search).get('open'))
  return open ? `${open.kind}:${open.id}` : ''
}
/** A press on these does its own thing and never opens the row behind it. */
const OWN_PRESS = 'a, button, input, select, textarea, label, summary, [contenteditable]'

/**
 * Opens a record beside the list it stands in. A row, or a link with data-open, names the record as "lead:<id>".
 * The address keeps it, so a reload, the way back and a save all show the same record again.
 * The list itself is not read again.
 */
export function RecordPanel() {
  const path = usePathname()
  const search = useSearchParams().toString()
  const located = useSyncExternalStore(listen, inAddress, () => '')
  // On the way to another page the address bar still names the old record for a moment. The new page does not.
  const name = new URLSearchParams(search).has('open') ? located : ''
  const open = parseOpen(name)
  // The control that opened the panel gets the focus back.
  const opener = useRef<HTMLElement | null>(null)

  // The list gets narrower when the panel opens, so the lines above it take more room. The page moves by the same
  // amount, and the row that was pressed stays under the pointer.
  const anchor = useRef<{ row: Element; top: number } | null>(null)
  const hold = useCallback((from: Element | null) => {
    const row = from?.closest('tr') ?? null
    anchor.current = row ? { row, top: row.getBoundingClientRect().top } : null
  }, [])
  const settle = useCallback(() => {
    if (!anchor.current?.row.isConnected) return
    const moved = anchor.current.row.getBoundingClientRect().top - anchor.current.top
    if (Math.abs(moved) > 1) window.scrollBy({ top: moved, behavior: 'instant' })
  }, [])
  useLayoutEffect(settle, [name, settle])

  const show = useCallback((next: string, from: HTMLElement | null) => {
    opener.current = from
    hold(from)
    const address = new URL(listAddress(window.location.pathname, window.location.search), window.location.origin)
    address.searchParams.set('open', next)
    // The first record is a step the Back button undoes. Going from record to record is not.
    const replace = new URLSearchParams(window.location.search).has('open')
    window.history[replace ? 'replaceState' : 'pushState'](null, '', address.pathname + address.search.replaceAll('%3A', ':'))
    tell()
  }, [hold])

  const close = useCallback(() => {
    const last = inAddress()
    const row = last ? document.querySelector<HTMLElement>(`a[data-open="${last}"]`) : null
    const target = opener.current?.isConnected ? opener.current : row
    hold(target)
    window.history.replaceState(null, '', listAddress(window.location.pathname, window.location.search))
    tell()
    ;(target ?? document.getElementById('main-content'))?.focus({ preventScroll: Boolean(target) })
    opener.current = null
  }, [hold])

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return
      const link = event.target.closest<HTMLElement>('a[data-open]')
      const row = link ? null : event.target.closest<HTMLElement>('tr[data-open]')
      const next = parseOpen((link ?? row)?.dataset.open)
      if (!next) return
      // Marking text in a row to copy it is no press on the row.
      if (row && (event.target.closest(OWN_PRESS) || window.getSelection()?.toString())) return
      event.preventDefault()
      // Taken before the link itself hears of the press, or it would leave the list as well.
      event.stopPropagation()
      show(`${next.kind}:${next.id}`, link ?? row?.querySelector<HTMLElement>('a[data-open]') ?? null)
    }
    // A button also answers to the space bar.
    const onKey = (event: KeyboardEvent) => {
      const button = event.key === ' ' && event.target instanceof Element ? event.target.closest<HTMLElement>('a[role="button"][data-open]') : null
      if (!button) return
      event.preventDefault()
      button.click()
    }
    document.addEventListener('click', onClick, true)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('click', onClick, true); document.removeEventListener('keydown', onKey) }
  }, [show])

  // The row of the open record is marked, wherever the list came from.
  useEffect(() => {
    if (!name) return
    const rows = Array.from(document.querySelectorAll<HTMLElement>(`tr[data-open="${name}"]`))
    const mark = (row: HTMLElement, on: boolean) => {
      if (on) row.dataset.current = 'true'
      else delete row.dataset.current
      row.querySelector('a[role="button"][data-open]')?.setAttribute('aria-expanded', String(on))
    }
    for (const row of rows) mark(row, true)
    return () => { for (const row of rows) mark(row, false) }
  })

  if (!open) return null
  return (
    <Suspense fallback={null}>
      <RecordView key={path} open={open} address={`${path}?${search}`} onClose={close} onShow={show} onPlaced={settle} />
    </Suspense>
  )
}
