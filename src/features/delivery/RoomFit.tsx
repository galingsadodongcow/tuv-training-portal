'use client'

import { useEffect, useRef, useState } from 'react'
import { roomLimit, type RoomSpace, type VenueSpace } from './rules'

/**
 * Warns while a person plans: do the seats in this form fit the chosen venue and room?
 * Reads the fields of its own form, either "place" ("venue" or "venue|room") or "venue_id" and "room_id".
 * A draft still saves. The database refuses the publication and the Go decision.
 */
export function RoomFit({ venues, rooms, confirmed = false }: { venues: VenueSpace[]; rooms: RoomSpace[]; confirmed?: boolean }) {
  const line = useRef<HTMLParagraphElement>(null)
  const [over, setOver] = useState<{ seats: number; limit: number } | null>(null)

  useEffect(() => {
    const form = line.current?.closest('form')
    if (!form) return
    const read = () => {
      const data = new FormData(form)
      const [venueId, roomId] = data.has('place') ? String(data.get('place')).split('|') : [String(data.get('venue_id') ?? ''), String(data.get('room_id') ?? '')]
      const seats = Number(data.get('capacity'))
      const limit = roomLimit(venues.find((venue) => venue.id === venueId), rooms.find((room) => room.id === roomId))
      setOver(limit !== null && seats > limit ? { seats, limit } : null)
    }
    // A form reset puts the fields back after the event.
    const later = () => window.setTimeout(read)
    read()
    form.addEventListener('input', read)
    form.addEventListener('reset', later)
    return () => { form.removeEventListener('input', read); form.removeEventListener('reset', later) }
  }, [venues, rooms])

  return (
    <p ref={line} className={over ? 'td-warn field-wide' : 'sr-only'} aria-live="polite">
      {over ? `${over.seats} seats do not fit. The place holds ${over.limit}. ${confirmed ? 'This session is published or confirmed, so the save is refused.' : 'A draft saves. Publication and Go are refused until the seats fit.'}` : ''}
    </p>
  )
}
