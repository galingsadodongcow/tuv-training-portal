'use client'

import { useState } from 'react'
import { isPastDue, PAST_DUE_WARNING } from './rules'

/** The due date of a customer request. A date in the past is allowed, because requests are recorded late, but never by accident. */
export function DueDateField({ today, defaultValue = '' }: { today: string; defaultValue?: string }) {
  const [typed, setTyped] = useState(defaultValue)
  return <div className="field"><label className="field"><span>Due date</span><input name="due_on" type="date" required defaultValue={defaultValue} onChange={(event) => setTyped(event.currentTarget.value)} /></label>
    <span role="status">{isPastDue(typed, today) ? <span className="td-warn">{PAST_DUE_WARNING}</span> : null}</span></div>
}
