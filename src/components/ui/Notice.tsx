'use client'

import { useState, useSyncExternalStore } from 'react'
import { isLeftoverResult } from '@/lib/leftoverResult'

const subscribeToNothing = () => () => {}

/**
 * The result of the last action. Pinned to the top of the window so that it shows
 * wherever the page is scrolled, or, with `inline`, at the top of the panel it sits in.
 */
export function Notice({ message, error, inline = false }: { message?: string; error?: string; inline?: boolean }) {
  const text = error ?? message
  const [dismissed, setDismissed] = useState<string | null>(null)

  // After a reload the address still carries the last result. It is old news then.
  const leftover = useSyncExternalStore(subscribeToNothing, isLeftoverResult, () => false)

  if (!text || leftover || dismissed === text) return null
  return (
    <div className={`notice alert ${error ? 'alert-error' : 'alert-success'}${inline ? ' notice-inline' : ''}`} role={error ? 'alert' : 'status'}>
      <span>{text}</span>
      <button type="button" className="notice-close" aria-label="Dismiss message" onClick={() => setDismissed(text)}>×</button>
    </div>
  )
}
