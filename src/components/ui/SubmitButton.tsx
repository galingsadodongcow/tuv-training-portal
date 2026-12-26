'use client'

import type { ButtonHTMLAttributes } from 'react'
import { useFormStatus } from 'react-dom'

/** A submit button that locks and says so while its form is saving. */
export function SubmitButton({ className = '', children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const { pending } = useFormStatus()
  return (
    <button {...props} type="submit" className={`button ${className}`.trim()} disabled={pending || props.disabled} aria-busy={pending}>
      {pending ? 'Saving…' : children}
    </button>
  )
}
