'use client'

import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { listAddress } from '@/lib/listMemory'
import { parseOpen, recordHref, type OpenRecord } from './open'

/** The panel without its script: a new version went live since the page was opened, or the connection was gone. */
function PanelMissing({ open, onClose }: { open: OpenRecord; onClose: () => void }) {
  return (
    <aside className="record-panel" aria-label="Record">
      <p role="alert">The panel could not be loaded. <a className="table-link" href={recordHref(open)}>Open the full page</a></p>
      <p><button type="button" className="button button-secondary" onClick={onClose}>Close</button></p>
    </aside>
  )
}

// Most pages open without a record, so the body of the panel loads with the first one.
const RecordView = lazy(() => import('./RecordView').catch(() => ({ default: PanelMissing })))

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
/** The list on the screen, without the record beside it. */
const plainAddress = () => listAddress(window.location.pathname, window.location.search)

const rowOf = (record: string) => document.querySelector<HTMLElement>(`tr[data-open="${record}"]`)
/** The control that opens a record. The one in its row comes first, because a button outside the table hides beside the panel. */
function openerOf(record: string): HTMLElement | undefined {
  const inRow = Array.from(document.querySelectorAll<HTMLElement>(`tr[data-open="${record}"] a[data-open="${record}"]`))
  return [...inRow, ...Array.from(document.querySelectorAll<HTMLElement>(`main a[data-open="${record}"]`))].find(isVisible)
}
function isVisible(element: HTMLElement | null | undefined): element is HTMLElement {
  return Boolean(element?.isConnected && element.getClientRects().length)
}

// What has to outlive this component. The answer to a save builds the page again, with a new panel in it.
/**
 * A save that runs or has ended a moment ago: the page and the address it was made on, and the address of its answer.
 * An answer can also lead to another page, and that one starts at its top. A save can end without any answer.
 * The place in the list is kept until the page is back at it.
 */
let save: { until: number; path: string; from: string; answer: string; place: number | null } = { until: 0, path: '', from: '', answer: '', place: null }
/** While the panel is not back yet the list is wider and the page shorter, so the browser stops above the place. */
const backToPlace = () => {
  if (save.place === null) return
  window.scrollTo({ top: save.place, behavior: 'instant' })
  if (Math.abs(window.scrollY - save.place) <= 1) save.place = null
}
/** The list in the step of the history below this one, when the panel itself added this one. */
let beneath = ''
/** The panel was closed on its own step, so the same list stands in both. */
let passOver = false

/** Below this width the panel lies over the list. The same width stands in the styles. */
const COVERS = '(max-width: 1199px)'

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
  /** The control in the page that opened the panel, and the record shown last. One of them gets the focus back. */
  const opener = useRef<HTMLElement | null>(null)
  const last = useRef('')
  /** A save of the panel is on its way. The record stays until the answer is here, so that a refusal is seen. */
  const saving = useRef(false)

  // The list gets narrower when the panel opens, so the lines above it take more room. The page moves by the same
  // amount, and the row that was pressed stays under the pointer.
  const anchor = useRef<{ row: Element; top: number } | null>(null)
  const hold = useCallback((from: Element | null | undefined) => {
    const row = from?.closest('tr') ?? null
    anchor.current = row ? { row, top: row.getBoundingClientRect().top } : null
  }, [])
  const settle = useCallback(() => {
    if (save.answer && Date.now() <= save.until) backToPlace()
    if (!anchor.current?.row.isConnected) return
    const moved = anchor.current.row.getBoundingClientRect().top - anchor.current.top
    if (Math.abs(moved) > 1) window.scrollBy({ top: moved, behavior: 'instant' })
  }, [])
  useLayoutEffect(settle, [name, settle])

  // The answer to a save is a new address, and a new address starts at the top of the page. The list stays where it was.
  // The answer can come in several steps, and each of them can move the page. The next address after it moves as usual.
  const seen = useRef(search)
  useLayoutEffect(() => {
    seen.current = search
    if (Date.now() > save.until) return
    if (path !== save.path || (save.answer && save.answer !== search)) { save.until = 0; return }
    if (search !== save.from && /(^|&)(message|error)=/.test(search)) save.answer = search
    const top = save.place ?? window.scrollY
    // The router moves the page at once in the production build, and one step later on the test server. This comes after both.
    queueMicrotask(() => queueMicrotask(() => {
      if (save.place === null) window.scrollTo({ top, behavior: 'instant' })
      else if (save.answer) backToPlace()
    }))
  })

  // The list under the panel is switched off, so that the Tab key does not walk through what nobody sees.
  useLayoutEffect(() => {
    const main = document.getElementById('main-content')
    if (!name || !main) return
    const covers = window.matchMedia(COVERS)
    const apply = () => { main.inert = covers.matches }
    apply()
    covers.addEventListener('change', apply)
    return () => { covers.removeEventListener('change', apply); main.inert = false }
  }, [name])

  // The panel is gone: the focus goes back to where the person came from. A field that has the focus by now keeps it.
  useLayoutEffect(() => {
    if (name) { last.current = name; return }
    if (!last.current) return
    const target = isVisible(opener.current) ? opener.current : openerOf(last.current)
    last.current = ''
    opener.current = null
    if (document.activeElement && document.activeElement !== document.body) return
    ;(target ?? document.getElementById('main-content'))?.focus({ preventScroll: Boolean(target) })
  }, [name])

  // Opening the first record adds a step that the Back button undoes. Closing keeps that step, now with the plain list.
  // The same list then stands twice in the history: the next record uses the step again, and Back passes over it.
  useEffect(() => {
    // Another list is on the screen, so the step below is not the same list any more.
    if (beneath !== plainAddress()) { beneath = ''; passOver = false }
  }, [path, search])
  useEffect(() => {
    const onBack = () => {
      const twice = passOver && !inAddress() && !window.location.hash && plainAddress() === beneath
      beneath = ''
      passOver = false
      if (twice) window.history.back()
    }
    window.addEventListener('popstate', onBack)
    return () => window.removeEventListener('popstate', onBack)
  }, [])

  const show = useCallback((next: string, from: HTMLElement | null | undefined) => {
    if (saving.current) return
    // A link inside the panel goes away with its record, so the way back leads to the row before it.
    const inside = Boolean(from?.closest('.record-panel'))
    if (!inside) opener.current = from ?? null
    hold(from)
    const plain = plainAddress()
    const address = new URL(plain, window.location.origin)
    address.searchParams.set('open', next)
    // Going along the list is no step of its own. A link inside the panel is one, and Back returns to the record it stood in.
    const shown = inAddress()
    const replace = shown ? !inside : beneath === plain
    window.history[replace ? 'replaceState' : 'pushState'](null, '', address.pathname + address.search.replaceAll('%3A', ':'))
    if (!replace) beneath = shown ? '' : plain
    passOver = false
    tell()
  }, [hold])

  const close = useCallback(() => {
    if (saving.current) return
    hold(isVisible(opener.current) ? opener.current : rowOf(inAddress()))
    const plain = plainAddress()
    window.history.replaceState(null, '', plain)
    passOver = beneath === plain
    tell()
  }, [hold])

  // The list stays free to move while a save is on its way. The last place before the answer counts.
  useEffect(() => {
    const onScroll = () => { if (save.until === Infinity && !save.answer && window.location.pathname === save.path) save.place = window.scrollY }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const onSaving = useCallback((on: boolean) => {
    saving.current = on
    if (on) save = { until: Infinity, path: window.location.pathname, from: seen.current, answer: '', place: window.scrollY }
    else save.until = Date.now() + 1000
  }, [])

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return
      // A press on the list under the panel goes to the row at that place. Anywhere else it closes the panel.
      const main = document.getElementById('main-content')
      if (main?.inert && event.target === main.parentElement) {
        main.inert = false
        const under = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('tr[data-open]')?.dataset.open
        main.inert = true
        if (under) show(under, openerOf(under))
        else close()
        return
      }
      const link = event.target.closest<HTMLElement>('a[data-open]')
      const row = link ? null : event.target.closest<HTMLElement>('tr[data-open]')
      const next = parseOpen((link ?? row)?.dataset.open)
      if (!next) return
      // Marking text in a row to copy it is no press on the row.
      if (row && (event.target.closest(OWN_PRESS) || window.getSelection()?.toString())) return
      event.preventDefault()
      // Taken before the link itself hears of the press, or it would leave the list as well.
      event.stopPropagation()
      const record = `${next.kind}:${next.id}`
      show(record, link ?? openerOf(record))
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
  }, [show, close])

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
      <RecordView key={path} open={open} address={`${path}?${search}`} onClose={close} onShow={show} onPlaced={settle} onSaving={onSaving} />
    </Suspense>
  )
}
