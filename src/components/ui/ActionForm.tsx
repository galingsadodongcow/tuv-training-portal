'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { useFormStatus } from 'react-dom'

const STORAGE_KEY = 'academy:last-form'

interface StoredForm {
  path: string
  name: string
  values: Record<string, string>
}

function readStored(): StoredForm | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) as StoredForm : null
  } catch {
    return null
  }
}

function PendingUnlock({ lockRef }: { lockRef: { current: boolean } }) {
  const { pending } = useFormStatus()
  useEffect(() => {
    if (!pending) lockRef.current = false
  }, [pending, lockRef])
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
  children,
}: {
  name: string
  action: (formData: FormData) => void | Promise<void>
  className?: string
  children: ReactNode
}) {
  const form = useRef<HTMLFormElement>(null)
  const lock = useRef(false)

  useEffect(() => {
    const element = form.current
    if (!element) return
    const stored = readStored()
    if (!stored || stored.path !== window.location.pathname || stored.name !== name) return
    const failed = new URLSearchParams(window.location.search).has('error')
    if (!failed) {
      window.sessionStorage.removeItem(STORAGE_KEY)
      return
    }
    for (const [field, value] of Object.entries(stored.values)) {
      const control = element.elements.namedItem(field)
      if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement) {
        if (control.type !== 'hidden' && control.type !== 'file') control.value = value
      }
    }
    const panel = element.closest('details')
    if (panel) panel.open = true
  }, [name])

  return (
    <form
      ref={form}
      action={action}
      className={className}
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
          window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ path: window.location.pathname, name, values } satisfies StoredForm))
        } catch {
          // Storage can be off. The save still runs.
        }
      }}
    >
      <PendingUnlock lockRef={lock} />
      {children}
    </form>
  )
}
