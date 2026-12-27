'use client'

import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { controlIsDirty } from './ActionForm'

/**
 * A search and filter form that applies itself: a select at once, typed text after a
 * short pause or on Enter. The list updates in place, so the search field keeps the focus.
 * Without scripts the form still works through its Apply button.
 */
export function AutoFilters({ path, keep = {}, label, children }: { path: string; keep?: Record<string, string | undefined>; label: string; children: ReactNode }) {
  const router = useRouter()
  const form = useRef<HTMLFormElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mounted = useRef(false)
  const applyRef = useRef<() => void>(() => {})

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  // A link can change the filters too (a count, Reset, back). Show what the address says,
  // except in the field the person is typing in.
  const address = useSearchParams().toString()
  useEffect(() => {
    const element = form.current
    if (!element) return
    const params = new URLSearchParams(address)
    if (!mounted.current) {
      // First run. A value that differs from what the page showed was chosen or typed before this
      // script was ready. Apply it. The address is no measure here: a default choice is not in it.
      mounted.current = true
      const early = Array.from(element.elements).some((control) => !!control.getAttribute('name') && controlIsDirty(control))
      if (early) applyRef.current()
      return
    }
    // Typed text waits to go out. The answer to an earlier choice does not know it yet, so it stays.
    if (timer.current) return
    for (const control of Array.from(element.elements)) {
      if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement)) continue
      if (!control.name || control.type === 'hidden' || control === document.activeElement) continue
      const next = params.get(control.name) ?? ''
      if (control.value !== next) control.value = next
    }
  }, [address])

  function apply() {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const element = form.current
    if (!element) return
    const params = new URLSearchParams()
    for (const [key, raw] of new FormData(element)) {
      if (typeof raw === 'string' && raw.trim()) params.set(key, raw.trim())
    }
    const text = params.toString()
    router.replace(text ? `${path}?${text}` : path, { scroll: false })
  }

  // Set before the effects above run, so that the first one can call it.
  useLayoutEffect(() => { applyRef.current = apply })

  return (
    <form
      ref={form}
      className="list-filters"
      action={path}
      role="search"
      aria-label={label}
      onSubmit={(event) => { event.preventDefault(); apply() }}
      onChange={(event) => { if (event.target instanceof HTMLSelectElement) apply() }}
      onInput={(event) => {
        if (!(event.target instanceof HTMLInputElement)) return
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(apply, 400)
      }}
    >
      {Object.entries(keep).map(([key, value]) => value ? <input key={key} type="hidden" name={key} value={value} /> : null)}
      {children}
      <noscript><button className="button button-secondary" type="submit">Apply</button></noscript>
    </form>
  )
}
