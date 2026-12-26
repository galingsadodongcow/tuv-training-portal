'use client'

import type { ButtonHTMLAttributes } from 'react'
import { useFormStatus } from 'react-dom'

/**
 * A submit button that locks and says so while its form is saving. In a form with several
 * named buttons, all lock, and only the pressed one shows the saving text.
 */
export function SubmitButton({ className = '', children, pendingLabel = 'Saving…', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { pendingLabel?: string }) {
  const { pending, data } = useFormStatus()
  const pressed = !props.name || !data || data.get(props.name) === props.value
  return (
    <button {...props} type="submit" className={`button ${className}`.trim()} disabled={pending || props.disabled} aria-busy={pending}>
      {pending && pressed ? pendingLabel : children}
    </button>
  )
}
