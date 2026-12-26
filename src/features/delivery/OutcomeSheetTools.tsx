'use client'

import { useEffect, useRef, useSyncExternalStore } from 'react'
import { isLeftoverResult } from '@/lib/leftoverResult'

type Control = HTMLInputElement | HTMLSelectElement

function setValue(control: Control | null, next: string) {
  if (!control || control.value === next) return
  control.value = next
  // The form tracks unsaved changes through these events.
  control.dispatchEvent(new Event('input', { bubbles: true }))
}

function field(row: Element, name: string): Control | null {
  return row.querySelector<Control>(`[data-field="${name}"]`)
}

/**
 * Shortcuts above the attendance sheet. They fill only rows that are still empty,
 * so a result that is already recorded or typed is never overwritten.
 * On a course without an assessment, the assessment fills itself as not required.
 */
export function OutcomeSheetTools({ fullMinutes, assessed }: { fullMinutes: number; assessed: boolean }) {
  const anchor = useRef<HTMLDivElement>(null)

  const rows = () => Array.from(anchor.current?.closest('form')?.querySelectorAll('tr[data-participant]') ?? [])

  useEffect(() => {
    const form = anchor.current?.closest('form')
    if (!form) return
    const onChange = (event: Event) => {
      const target = event.target
      if (!(target instanceof HTMLSelectElement) || target.dataset.field !== 'attendance') return
      const row = target.closest('tr')
      if (!row) return
      const minutes = field(row, 'minutes')
      const assessment = field(row, 'assessment')
      if (target.value === 'absent') {
        setValue(minutes, '0')
        if (assessment && !assessment.value) setValue(assessment, 'not_required')
      } else if (!assessed && assessment && !assessment.value) setValue(assessment, 'not_required')
      if (target.value === 'absent') return
      if (target.value === 'present' && minutes && (minutes.value === '' || minutes.value === '0')) setValue(minutes, String(fullMinutes))
    }
    form.addEventListener('change', onChange)
    // A choice made before this script was ready got no minutes. Fill those rows now.
    for (const row of form.querySelectorAll('tr[data-participant]')) {
      const attendance = field(row, 'attendance')
      const minutes = field(row, 'minutes')
      const touched = attendance instanceof HTMLSelectElement && Array.from(attendance.options).some((option) => option.selected !== option.defaultSelected)
      // Only a choice the person just made. A recorded row keeps what is on file.
      if (touched && minutes && minutes.value === '') onChange({ target: attendance } as unknown as Event)
    }
    return () => form.removeEventListener('change', onChange)
  }, [fullMinutes, assessed])

  function markAllPresent() {
    for (const row of rows()) {
      const attendance = field(row, 'attendance')
      if (!attendance || attendance.value) continue
      setValue(attendance, 'present')
      const minutes = field(row, 'minutes')
      if (minutes && minutes.value === '') setValue(minutes, String(fullMinutes))
      const assessment = field(row, 'assessment')
      if (!assessed && assessment && !assessment.value) setValue(assessment, 'not_required')
    }
  }

  function fillAssessment(next: string) {
    for (const row of rows()) {
      const assessment = field(row, 'assessment')
      if (assessment && !assessment.value) setValue(assessment, next)
    }
  }

  return (
    <div className="sheet-tools" ref={anchor}>
      <button type="button" className="button button-secondary button-small" onClick={markAllPresent}>Mark all present</button>
      <span className="sheet-tools-label">Empty assessments:</span>
      <button type="button" className="button button-secondary button-small" onClick={() => fillAssessment('passed')}>Set to passed</button>
      {assessed ? null : <button type="button" className="button button-secondary button-small" onClick={() => fillAssessment('not_required')}>Set to not required</button>}
    </div>
  )
}

const subscribeToNothing = () => () => {}

/** Why one row of the sheet was not saved. Hidden after a reload, when the reason is old. */
export function RowProblem({ id, text }: { id: string; text: string }) {
  const leftover = useSyncExternalStore(subscribeToNothing, isLeftoverResult, () => false)
  if (leftover) return null
  return <span className="row-problem" id={id}>Not saved. {text}</span>
}
