'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { unstable_rethrow, useSearchParams } from 'next/navigation'
import { useFormStatus } from 'react-dom'
import { isLeftoverResult, markSaveSent } from '@/lib/leftoverResult'

const STORAGE_KEY = 'academy:last-form'
const KEEP_MS = 120_000

interface StoredForm {
  path: string
  name: string
  values: Record<string, string>
  at: number
}

function readStored(): StoredForm | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) as StoredForm : null
  } catch {
    return null
  }
}

/** True when a field differs from the value the page last showed. */
export function controlIsDirty(control: Element): boolean {
  if (control instanceof HTMLInputElement) {
    if (['hidden', 'submit', 'button', 'file'].includes(control.type)) return false
    if (control.type === 'checkbox' || control.type === 'radio') return control.checked !== control.defaultChecked
    return control.value !== control.defaultValue
  }
  if (control instanceof HTMLTextAreaElement) return control.value !== control.defaultValue
  if (control instanceof HTMLSelectElement) {
    const options = Array.from(control.options)
    // Without a default the browser shows the first choice, and that is no change.
    if (!control.multiple && !options.some((option) => option.defaultSelected)) return control.selectedIndex > options.findIndex((option) => !option.disabled)
    return options.some((option) => option.selected !== option.defaultSelected)
  }
  return false
}

export function formIsDirty(form: HTMLFormElement): boolean {
  return Array.from(form.elements).some(controlIsDirty)
}

function PendingUnlock({ lockRef, onSettled }: { lockRef: { current: boolean }; onSettled: () => void }) {
  const { pending } = useFormStatus()
  // Open the lock in the same step that enables the button again. A later step leaves a moment
  // in which the button takes a click and the form drops it.
  useLayoutEffect(() => {
    if (!pending) lockRef.current = false
  }, [pending, lockRef])
  useEffect(() => {
    if (pending) return
    // React clears the form when the action ends, so put the values back after that.
    onSettled()
  }, [pending, onSettled])
  return null
}

/**
 * A server-action form that ignores a second submit while the first is running,
 * puts back what the person typed when the save is refused or cannot reach the server,
 * and marks itself with data-dirty while it holds changes that are not saved.
 */
export function ActionForm({
  name,
  action,
  className,
  'aria-label': ariaLabel,
  children,
}: {
  name: string
  action: (formData: FormData) => void | Promise<void>
  className?: string
  'aria-label'?: string
  children: ReactNode
}) {
  const form = useRef<HTMLFormElement>(null)
  const lock = useRef(false)
  const unreachable = useRef(false)
  const submitter = useRef<HTMLElement | null>(null)
  const [failed, setFailed] = useState(false)

  const query = useSearchParams().toString()

  // A field that React adds to an open page keeps its first value when the record behind it
  // changes: the browser counts it as typed. So a field the person left alone gets the new value here.
  const shown = useRef(new WeakMap<Element, string>())
  useLayoutEffect(() => {
    for (const control of Array.from(form.current?.elements ?? [])) {
      if (!(control instanceof HTMLTextAreaElement || (control instanceof HTMLInputElement && !['hidden', 'submit', 'button', 'file', 'checkbox', 'radio'].includes(control.type)))) continue
      const before = shown.current.get(control)
      if (before !== undefined && before !== control.defaultValue && control.value === before) control.value = control.defaultValue
      shown.current.set(control, control.defaultValue)
    }
  })

  const markDirty = useCallback(() => {
    const element = form.current
    if (!element) return
    if (formIsDirty(element)) element.dataset.dirty = 'true'
    else delete element.dataset.dirty
  }, [])

  const restore = useCallback(() => {
    const element = form.current
    if (!element) return
    const stored = readStored()
    const search = new URLSearchParams(window.location.search)
    // A stale screen was refused: the page now shows the latest values, and those must stay.
    // The same holds after a reload, when the error in the address is old.
    const refused = search.has('error') && !search.has('stale') && !isLeftoverResult()
    // Do not wait for the browser to drop what was typed: put the form that was refused back
    // to the values of the page, which are the latest ones.
    if (search.has('stale') && stored && stored.name === name && stored.path === window.location.pathname) {
      unreachable.current = false
      element.reset()
      markDirty()
      return
    }
    if (stored && stored.path === window.location.pathname && stored.name === name
      // The address can still show the result of an earlier save while this one runs,
      // so the stored values are kept until the next save replaces them or they age out.
      && Date.now() - stored.at <= KEEP_MS
      && (refused || unreachable.current)) {
      for (const [field, value] of Object.entries(stored.values)) {
        const control = element.elements.namedItem(field)
        if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement) {
          if (control.type !== 'hidden' && control.type !== 'file' && control.value !== value) {
            control.value = value
            // Lets a field that shows a hint for its value, such as the seat limit, catch up.
            control.dispatchEvent(new Event('input', { bubbles: true }))
          }
        }
      }
      const panel = element.closest('details')
      if (panel) panel.open = true
    }
    markDirty()
  }, [name, markDirty])

  const settled = useCallback(() => {
    restore()
    // The button is off while the save runs, so the browser drops the focus. Give it back.
    const button = submitter.current
    if (button && button.isConnected && (!document.activeElement || document.activeElement === document.body)) button.focus()
  }, [restore])

  // The action answers by changing the address on the same page, so run on every change of it.
  useEffect(() => {
    restore()
  }, [restore, query])

  const run = useCallback(async (formData: FormData) => {
    try {
      await action(formData)
    } catch (error) {
      // A redirect is how a save answers. Only a lost connection or a server fault stays here.
      unstable_rethrow(error)
      unreachable.current = true
      setFailed(true)
    }
  }, [action])

  return (
    <form
      ref={form}
      action={run}
      className={className}
      aria-label={ariaLabel}
      onInput={markDirty}
      onChange={markDirty}
      onSubmit={(event) => {
        if (lock.current) {
          event.preventDefault()
          return
        }
        lock.current = true
        markSaveSent()
        unreachable.current = false
        setFailed(false)
        const by = (event.nativeEvent as SubmitEvent).submitter
        submitter.current = by instanceof HTMLElement ? by : event.currentTarget.querySelector<HTMLElement>('button[type="submit"]')
        const values: Record<string, string> = {}
        // Only what the person changed. A field left alone follows the record, so that putting
        // the entries back after a refusal never brings back a value a colleague has replaced.
        const changed = new Set(Array.from(event.currentTarget.elements).filter(controlIsDirty).map((control) => control.getAttribute('name')))
        for (const [field, value] of new FormData(event.currentTarget)) {
          if (typeof value === 'string' && changed.has(field)) values[field] = value
        }
        try {
          window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ path: window.location.pathname, name, values, at: Date.now() } satisfies StoredForm))
        } catch {
          // Storage can be off. The save still runs.
        }
      }}
    >
      <PendingUnlock lockRef={lock} onSettled={settled} />
      {children}
      {failed ? <p className="form-failed" role="alert">Not saved. The server did not answer. Check your connection and save again. Your entries are still here.</p> : null}
    </form>
  )
}
