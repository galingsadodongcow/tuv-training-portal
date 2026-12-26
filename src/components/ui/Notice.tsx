'use client'

import { useState } from 'react'

/**
 * The result of the last action, pinned to the top of the window so that it
 * shows wherever the page is scrolled.
 */
export function Notice({ message, error }: { message?: string; error?: string }) {
  const text = error ?? message
  const [dismissed, setDismissed] = useState<string | null>(null)
  if (!text || dismissed === text) return null
  return (
    <div className={`notice alert ${error ? 'alert-error' : 'alert-success'}`} role={error ? 'alert' : 'status'}>
      <span>{text}</span>
      <button type="button" className="notice-close" aria-label="Dismiss message" onClick={() => setDismissed(text)}>×</button>
    </div>
  )
}
