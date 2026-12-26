'use client'

import { useEffect, type ReactNode } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import type { CalendarView } from './calendar'

const VIEW_KEY = 'academy:training-view'

/**
 * Wraps the calendar controls. A filter marked data-auto-submit applies as soon
 * as it changes, and the last view a person chose opens again on their next visit.
 */
export function CalendarControls({ view, children }: { view: CalendarView; children: ReactNode }) {
  const router = useRouter()
  const params = useSearchParams()
  const chosen = params.get('view')
  const query = params.toString()

  useEffect(() => {
    try {
      if (chosen) {
        window.localStorage.setItem(VIEW_KEY, view)
        return
      }
      const saved = window.localStorage.getItem(VIEW_KEY)
      if (saved && saved !== view && ['month', 'week', 'list'].includes(saved)) {
        const next = new URLSearchParams(query)
        next.set('view', saved)
        router.replace(`/training?${next.toString()}`)
      }
    } catch {
      // Storage can be off. The calendar then opens in its default view.
    }
  }, [chosen, view, query, router])

  return (
    <div
      className="td-controls"
      onChange={(event) => {
        const target = event.target
        if (!(target instanceof HTMLSelectElement || target instanceof HTMLInputElement)) return
        if (!target.hasAttribute('data-auto-submit') || !target.value && target.type === 'date') return
        target.form?.requestSubmit()
      }}
    >
      {children}
    </div>
  )
}
