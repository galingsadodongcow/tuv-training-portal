'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import type { CalendarView } from './calendar'

const VIEW_KEY = 'academy:training-view'

/**
 * Wraps the calendar controls. A filter marked data-auto-submit applies as soon
 * as it changes, and the last view a person chose opens again on their next visit.
 * On a phone the filters fold away behind one button and the first visit opens the week.
 */
export function CalendarControls({ view, activeFilters, children }: { view: CalendarView; activeFilters: number; children: ReactNode }) {
  const router = useRouter()
  const params = useSearchParams()
  const chosen = params.get('view')
  const query = params.toString()
  const [filtersOpen, setFiltersOpen] = useState(false)

  useEffect(() => {
    try {
      if (chosen) {
        window.localStorage.setItem(VIEW_KEY, view)
        return
      }
      // A month of sessions is a very long page on a phone, so a phone starts on the week.
      const usual = window.localStorage.getItem(VIEW_KEY) ?? (window.matchMedia('(max-width: 640px)').matches ? 'week' : null)
      if (usual && usual !== view && ['month', 'week', 'list'].includes(usual)) {
        const next = new URLSearchParams(query)
        next.set('view', usual)
        router.replace(`/training?${next.toString()}`)
      }
    } catch {
      // Storage can be off. The calendar then opens in its default view.
    }
  }, [chosen, view, query, router])

  return (
    <div
      className="td-controls"
      data-filters={filtersOpen ? 'open' : 'closed'}
      onChange={(event) => {
        const target = event.target
        if (!(target instanceof HTMLSelectElement || target instanceof HTMLInputElement)) return
        if (!target.hasAttribute('data-auto-submit') || !target.value && target.type === 'date') return
        target.form?.requestSubmit()
      }}
    >
      <button type="button" className="button button-quiet td-filter-toggle" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}>
        {filtersOpen ? 'Hide filters' : 'Filters'}{activeFilters ? ` (${activeFilters})` : ''}
      </button>
      {children}
    </div>
  )
}
