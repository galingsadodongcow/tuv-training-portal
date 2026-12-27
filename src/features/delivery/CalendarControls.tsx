'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { CALENDAR_VIEW_COOKIE, type CalendarView } from './calendar'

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
    if (chosen) {
      // The server reads this on the next visit and opens the page in that view, without a second navigation.
      document.cookie = `${CALENDAR_VIEW_COOKIE}=${view}; path=/training; max-age=31536000; samesite=lax`
      return
    }
    // A phone already starts on the week. A narrow window on a computer is only known here, so its first visit moves once.
    if (view === 'month' && !document.cookie.includes(`${CALENDAR_VIEW_COOKIE}=`) && window.matchMedia('(max-width: 640px)').matches) {
      const next = new URLSearchParams(query)
      next.set('view', 'week')
      router.replace(`/training?${next.toString()}`)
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
