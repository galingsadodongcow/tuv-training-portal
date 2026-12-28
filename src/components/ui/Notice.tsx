'use client'

import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useSearchParams } from 'next/navigation'
import { isLeftoverResult } from '@/lib/leftoverResult'

const subscribeToNothing = () => () => {}

/** Takes the result out of the address, so that neither a reload nor the Back button brings it back. */
function dismiss() {
  const address = new URL(window.location.href)
  address.searchParams.delete('message')
  address.searchParams.delete('error')
  window.history.replaceState(null, '', address.pathname + address.search.replaceAll('%3A', ':') + address.hash)
}

/**
 * The result of the last action. Pinned to the top of the window so that it shows
 * wherever the page is scrolled, or, with `inline`, at the top of the panel it sits in,
 * or, with `field`, as a plain line under the field it is about.
 */
export function Notice({ message, error, inline = false, field = false }: { message?: string; error?: string; inline?: boolean; field?: boolean }) {
  const text = error ?? message
  const fieldNote = useRef<HTMLParagraphElement>(null)

  // A refusal under its field can sit below the fold of a long panel.
  useEffect(() => {
    if (field && text) fieldNote.current?.scrollIntoView({ block: 'nearest' })
  }, [field, text])

  // After a reload the address still carries the last result. It is old news then.
  const leftover = useSyncExternalStore(subscribeToNothing, isLeftoverResult, () => false)

  // The result came with the address. Once the address moves on, to another record in the panel, the result is old too.
  // The line under a field adds words of its own, so it follows the page.
  const address = useSearchParams()
  const carried = address.get(error ? 'error' : 'message') === text

  if (!text || leftover || (!field && !carried)) return null
  if (field) return <p ref={fieldNote} className="field-refusal" role={error ? 'alert' : 'status'}>{text}</p>
  return (
    <div className={`notice alert ${error ? 'alert-error' : 'alert-success'}${inline ? ' notice-inline' : ''}`} role={error ? 'alert' : 'status'}>
      <span>{text}</span>
      <button type="button" className="notice-close" aria-label="Dismiss message" onClick={dismiss}>×</button>
    </div>
  )
}
