'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'

export const CALENDAR_RETURN_KEY = 'academy:training-return'

const LEAVE_QUESTION = 'You have changes in this panel that are not saved. Leave without saving?'

function panelHasUnsavedChanges(): boolean {
  return document.querySelector('.td-panel form[data-dirty="true"]') !== null
}

/**
 * The parts of the calendar that need the browser:
 * - keyboard: focus moves into the session panel when it opens and back to the session
 *   when it closes, and Escape closes it;
 * - a question before unsaved panel changes are left behind;
 * - a loading sign while the next month, filter or session is on its way;
 * - the selected training stays in view beside the floating panel;
 * - the calendar address is kept for the way back from the full session page.
 */
export function CalendarAssist({ sessionId, closeHref }: { sessionId: string; closeHref: string }) {
  const router = useRouter()
  const query = useSearchParams().toString()
  // Loading holds the address it was asked from. A new address means the page has arrived.
  const [askedFrom, setAskedFrom] = useState<string | null>(null)
  const loading = askedFrom === query
  const previous = useRef('')
  // The part of a training that was clicked. A training over a weekend has one bar per week, and one card per day on a phone.
  const opened = useRef<HTMLElement | null>(null)

  // The full session page links back to the calendar as it was left: month, filters and open session.
  useEffect(() => {
    const keep = new URLSearchParams(query)
    for (const key of ['message', 'error', 'stale', 'form', 'tried', 'clash']) keep.delete(key)
    try {
      window.sessionStorage.setItem(CALENDAR_RETURN_KEY, `/training?${keep.toString()}`)
    } catch {
      // Storage can be off. The link then opens the calendar on today.
    }
  }, [query])

  // In the same step that shows the panel. A later step would take the focus, and what is
  // typed, away from a field that the person reached first.
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = sessionId
    if (sessionId && sessionId !== before) {
      // After a refused save the page comes back with the reason under its field: go there, not to the top.
      const refusal = document.querySelector<HTMLElement>('.td-panel .field-refusal')
      if (refusal) {
        refusal.closest('form')?.querySelector<HTMLElement>('button:not([type="button"])')?.focus({ preventScroll: true })
        refusal.scrollIntoView({ block: 'center' })
      } else {
        document.getElementById('td-panel-title')?.focus()
      }
    } else if (!sessionId && before) {
      const links = Array.from(document.querySelectorAll<HTMLElement>(`[data-session="${before}"]`)).filter((link) => link.offsetParent !== null)
      ;(links.find((link) => link === opened.current) ?? links[0] ?? document.querySelector<HTMLElement>('.td-heading h1'))?.focus()
    }
  }, [sessionId])

  // The panel floats over the right side of the calendar. Give the calendar that much
  // room to slide sideways, and slide the selected training out from under the panel.
  useEffect(() => {
    const bench = document.querySelector<HTMLElement>('.td-workbench')
    if (!bench) return
    const place = () => {
      const panel = document.querySelector<HTMLElement>('.td-panel')
      const grid = Array.from(document.querySelectorAll<HTMLElement>('.td-month')).find((item) => item.offsetParent !== null)
      const edge = panel && panel.offsetWidth < window.innerWidth ? panel.getBoundingClientRect().left - 12 : null
      const space = grid && edge !== null ? Math.max(0, Math.ceil(grid.getBoundingClientRect().right - edge)) : 0
      bench.style.setProperty('--td-panel-space', `${space}px`)
      return { grid, edge, space }
    }
    const { grid, edge, space } = place()
    if (grid && edge !== null && space > 0) {
      const bars = Array.from(grid.querySelectorAll<HTMLElement>('.td-bar-selected'))
      const bar = bars.find((item) => item === opened.current) ?? bars[0]
      if (bar) {
        const box = bar.getBoundingClientRect()
        const hidden = box.right - edge
        // Never push the start of the training out on the left. The 8 pixels keep its margin and frame in view.
        const room = box.left - grid.getBoundingClientRect().left - 8
        if (hidden > 0) grid.scrollLeft += Math.min(hidden, Math.max(0, room))
        if (box.top < 72 || box.bottom > window.innerHeight) bar.scrollIntoView({ block: 'center' })
      }
    } else if (grid) {
      grid.scrollLeft = 0
    }
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [sessionId, query])

  useEffect(() => {
    if (!loading) return
    const timer = window.setTimeout(() => setAskedFrom(null), 10_000)
    return () => window.clearTimeout(timer)
  }, [loading])

  useEffect(() => {
    const root = document.querySelector('.td')
    if (!root) return
    // Tells tests, and nothing else, that the keyboard and guard handlers are in place.
    root.setAttribute('data-ready', 'true')
    if (loading) root.setAttribute('aria-busy', 'true')
    else root.removeAttribute('aria-busy')
  }, [loading])

  useEffect(() => {
    const leaving = (target: URL): boolean => target.origin === window.location.origin
      && (target.pathname !== window.location.pathname || target.search !== window.location.search)

    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null
      if (!link || link.target === '_blank' || link.hasAttribute('download')) return
      const target = new URL(link.href, window.location.href)
      if (!leaving(target)) return
      if (panelHasUnsavedChanges() && !window.confirm(LEAVE_QUESTION)) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (link.dataset.session) opened.current = link
      if (target.pathname === '/training' && link.closest('.td')) setAskedFrom(query)
    }

    const onSubmit = (event: SubmitEvent) => {
      const form = event.target
      // Only the search, filter and date forms change the page. A save form has no method attribute.
      if (!(form instanceof HTMLFormElement) || form.getAttribute('method')?.toLowerCase() !== 'get' || !form.closest('.td')) return
      if (panelHasUnsavedChanges() && !window.confirm(LEAVE_QUESTION)) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      setAskedFrom(query)
    }

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !document.querySelector('.td-panel')) return
      if (panelHasUnsavedChanges() && !window.confirm(LEAVE_QUESTION)) return
      setAskedFrom(query)
      router.push(closeHref, { scroll: false })
    }

    const onLeave = (event: BeforeUnloadEvent) => {
      if (panelHasUnsavedChanges()) event.preventDefault()
    }

    document.addEventListener('click', onClick, true)
    document.addEventListener('submit', onSubmit, true)
    document.addEventListener('keydown', onKey)
    window.addEventListener('beforeunload', onLeave)
    return () => {
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('submit', onSubmit, true)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('beforeunload', onLeave)
    }
  }, [router, closeHref, query])

  return <p className="td-loading" role="status">{loading ? 'Loading…' : ''}</p>
}
