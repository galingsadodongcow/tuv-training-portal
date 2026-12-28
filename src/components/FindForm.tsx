'use client'

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useRouter } from 'next/navigation'
import { matchPages, type JumpItem } from '@/features/search/match'

async function read(address: string, signal?: AbortSignal): Promise<JumpItem[]> {
  const answer = await fetch(address, { signal, cache: 'no-store' })
  if (!answer.ok) throw new Error('The search did not answer.')
  return (await answer.json() as { items: JumpItem[] }).items
}

// The pages of the signed-in person, read once per visit of the portal. The next person in the same tab reads their own,
// and a failed read is tried again with the next words.
let pages: { user: string; list: Promise<JumpItem[]> } | null = null
function pagesOf(user: string): Promise<JumpItem[]> {
  if (pages?.user !== user) pages = { user, list: read('/api/find').catch(() => { pages = null; return [] }) }
  return pages.list
}

/**
 * The search field of the menu. It is a plain form, so the search works before the scripts of the page have loaded.
 * With them it offers pages, tasks and records while the person types. Ctrl K goes to the field from anywhere.
 */
export function FindForm({ id, user, value }: { id: string; user: string; value?: string }) {
  const router = useRouter()
  // Made from the fixed id of the field. A generated id differs between the server and the browser on the test server.
  const listId = `${id}-list`
  const form = useRef<HTMLFormElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const [typed, setTyped] = useState('')
  const [shown, setShown] = useState<{ pages: JumpItem[]; records: JumpItem[]; words: string } | null>(null)
  // The address of the line the arrow keys reached. A place in the list would move when more records arrive.
  const [reached, setReached] = useState('')
  const inMenu = id === 'find-menu'

  useEffect(() => {
    if (inMenu) return
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || !field.current?.offsetParent) return
      event.preventDefault()
      field.current.focus()
      field.current.select()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [inMenu])

  // The records follow a short pause in the typing. An answer to older words is thrown away.
  useEffect(() => {
    const asked = typed.trim()
    if (!asked) return
    const own = new AbortController()
    const wait = window.setTimeout(() => {
      void pagesOf(user).then((all) => { if (!own.signal.aborted) setShown((last) => ({ pages: matchPages(all, asked), records: last?.records ?? [], words: asked })) })
      if (asked.length < 2) { setShown((last) => last ? { ...last, records: [] } : last); return }
      read(`/api/find?q=${encodeURIComponent(asked)}`, own.signal)
        .then((records) => setShown((last) => ({ pages: last?.words === asked ? last.pages : [], records, words: asked })))
        .catch(() => { if (!own.signal.aborted) setShown((last) => last ? { ...last, records: [] } : last) })
    }, 160)
    return () => { window.clearTimeout(wait); own.abort() }
  }, [typed, user])

  // Without words the effect above also stops its request.
  const close = () => { setTyped(''); setShown(null); setReached('') }
  const words = typed.trim()
  const items = shown && words ? [...shown.pages, ...shown.records] : []
  const all = `/search?find=${encodeURIComponent(words)}`
  // The last line sends the words to the search page, the same as Enter in the field.
  const lines = words && shown ? [...items, { label: `Search all records for “${words}”`, detail: 'Enter', href: all }] : []
  const open = lines.length > 0
  const chosen = lines.findIndex((item) => item.href === reached)

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(); return }
    if (!open || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return
    if (event.key === 'Enter') {
      if (chosen < 0) return
      event.preventDefault()
      form.current?.querySelector<HTMLAnchorElement>(`#${CSS.escape(`${listId}-${chosen}`)}`)?.click()
      return
    }
    event.preventDefault()
    const next = event.key === 'ArrowDown' ? (chosen + 1) % lines.length : (chosen <= 0 ? lines.length : chosen) - 1
    setReached(lines[next].href)
  }

  const line = (item: JumpItem, index: number) => (
    // The links are lines of one list, so the field keeps the focus and the Tab key passes them.
    <a key={`${item.href}-${index}`} id={`${listId}-${index}`} role="option" aria-selected={index === chosen} tabIndex={-1} href={item.href}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        close()
        // A line can lead to another part of the same page. The menu of the phone then has to close by itself.
        const own = event.currentTarget.closest('form')
        own?.reset()
        own?.closest('details')?.removeAttribute('open')
        router.push(item.href)
      }}>
      <span>{item.label}</span> <small>{item.detail}</small>
    </a>
  )

  return (
    <form ref={form} className="find-form" action="/search" method="get" role="search" aria-label={inMenu ? 'Whole portal, menu' : 'Whole portal'}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) close() }}>
      <label className="sr-only" htmlFor={id}>Find a record or a page</label>
      <input ref={field} id={id} name="find" type="text" defaultValue={value} placeholder="Find a record or a page" title={inMenu ? undefined : 'Ctrl K'} maxLength={80} autoComplete="off" enterKeyHint="search" required
        role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={open && chosen >= 0 ? `${listId}-${chosen}` : undefined} aria-keyshortcuts={inMenu ? undefined : 'Control+K'}
        onChange={(event) => { setTyped(event.target.value); setReached('') }} onKeyDown={onKeyDown} />
      <button type="submit" className="find-button" aria-label="Find">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><path d="M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z" /><path d="M15.5 15.5L20 20" /></svg>
      </button>
      <div id={listId} role="listbox" aria-label="Pages and records" className="find-list" hidden={!open}>
        {open && shown?.pages.length ? <div role="group" aria-label="Pages"><p aria-hidden="true">Pages</p>{shown.pages.map((item, index) => line(item, index))}</div> : null}
        {open && shown?.records.length ? <div role="group" aria-label="Records"><p aria-hidden="true">Records</p>{shown.records.map((item, index) => line(item, shown.pages.length + index))}</div> : null}
        {open ? line(lines[items.length], items.length) : null}
      </div>
    </form>
  )
}
