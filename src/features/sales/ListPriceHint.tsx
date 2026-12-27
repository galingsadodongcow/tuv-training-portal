'use client'

import { useEffect, useRef, useState } from 'react'
import type { PriceOption } from './types'

const money = (price: PriceOption) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: price.currency }).format(Number(price.amount))

/** The approved list price of the course and modality chosen in the form around it. */
export function ListPriceHint({ prices }: { prices: PriceOption[] }) {
  const line = useRef<HTMLParagraphElement>(null)
  const [choice, setChoice] = useState({ course: '', modality: '' })
  useEffect(() => {
    const form = line.current?.closest('form')
    if (!form) return
    const read = () => {
      const data = new FormData(form)
      setChoice({ course: String(data.get('course_id') ?? ''), modality: String(data.get('learning_type') ?? '') })
    }
    const later = () => queueMicrotask(read)
    read()
    form.addEventListener('change', read)
    form.addEventListener('input', read)
    form.addEventListener('reset', later)
    return () => { form.removeEventListener('change', read); form.removeEventListener('input', read); form.removeEventListener('reset', later) }
  }, [])
  const found = prices.filter((price) => price.course_id === choice.course && price.learning_type === choice.modality)
  return <p ref={line} className="form-help" role="status" data-testid="list-price-hint">{!choice.course ? 'Choose a course to see its approved list price.'
    : found.length ? `Approved list price: ${found.map(money).join(' or ')} per participant.`
    : 'No approved list price for this course and modality. A Manager decides the price.'}</p>
}
