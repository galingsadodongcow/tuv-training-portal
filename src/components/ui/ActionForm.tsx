'use client'

import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { useFormStatus } from 'react-dom'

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

function PendingUnlock({ lockRef, onSettled }: { lockRef: { current: boolean }; onSettled: () => void }) {
  const { pending } = useFormStatus()
  useEffect(() => {
    if (pending) return
    lockRef.current = false
    // React clears the form when the action ends, so put the values back after that.
    onSettled()
  }, [pending, lockRef, onSettled])
  return null
}

/**
 * A server-action form that ignores a second submit while the first is running,
 * and puts back what the person typed when the action answers with an error.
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

  const query = useSearchParams().toString()

  const restore = useCallback(() => {
    const element = form.current
    if (!element) return
    const stored = readStored()
    if (!stored || stored.path !== window.location.pathname || stored.name !== name) return
    // The address can still show the result of an earlier save while this one runs,
    // so the stored values are kept until the next save replaces them or they age out.
    if (Date.now() - stored.at > KEEP_MS) return
    if (!new URLSearchParams(window.location.search).has('error')) return
    for (const [field, value] of Object.entries(stored.values)) {
      const control = element.elements.namedItem(field)
      if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement) {
        if (control.type !== 'hidden' && control.type !== 'file') control.value = value
      }
    }
    const panel = element.closest('details')
    if (panel) panel.open = true
  }, [name])

  // The action answers by changing the address on the same page, so run on every change of it.
  useEffect(() => {
    restore()
  }, [restore, query])

  return (
    <form
      ref={form}
      action={action}
      className={className}
      aria-label={ariaLabel}
      onSubmit={(event) => {
        if (lock.current) {
          event.preventDefault()
          return
        }
        lock.current = true
        const values: Record<string, string> = {}
        for (const [field, value] of new FormData(event.currentTarget)) {
          if (typeof value === 'string') values[field] = value
        }
        try {
          window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ path: window.location.pathname, name, values, at: Date.now() } satisfies StoredForm))
        } catch {
          // Storage can be off. The save still runs.
        }
      }}
    >
      <PendingUnlock lockRef={lock} onSettled={restore} />
      {children}
    </form>
  )
}
