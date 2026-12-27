'use client'

import { useState } from 'react'

/**
 * Seats and minimum for the session panel. Going above the usual limit is allowed,
 * so the field warns while the person types and the save still goes through.
 */
export function SeatFields({ capacity, minimum, occupied, limit }: {
  capacity: number
  minimum: number
  occupied: number
  limit: { seats: number; label: string } | null
}) {
  const [seats, setSeats] = useState(String(capacity))
  const over = limit && Number(seats) > limit.seats
  return (
    <>
      <div className="td-field-pair">
        <label className="field"><span>Seats <em>required</em></span><input name="capacity" type="number" inputMode="numeric" min={Math.max(1, occupied)} step={1} required defaultValue={capacity} aria-describedby={limit ? 'td-seat-limit' : undefined} onInput={(event) => setSeats(event.currentTarget.value)} /></label>
        <label className="field"><span>Minimum <em>required</em></span><input name="minimum_participants" type="number" inputMode="numeric" min={1} step={1} required defaultValue={minimum} /></label>
      </div>
      {limit ? (
        <p id="td-seat-limit" className={over ? 'td-warn' : 'td-help'} role={over ? 'status' : undefined}>
          {over ? `${seats} seats is above the usual ${limit.seats} for ${limit.label}. This limit is advice only.` : `Usual limit: ${limit.seats} seats for ${limit.label}.`}
        </p>
      ) : null}
    </>
  )
}
