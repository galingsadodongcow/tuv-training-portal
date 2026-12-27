'use client'

import { useEffect } from 'react'

// Puts the cursor in one field after the page is ready, and only when the person has not chosen a field yet.
// The autofocus attribute moves the cursor late on some engines. A password typed early then landed in the Email field.
export function FocusWhenIdle({ fieldId }: { fieldId: string }) {
  useEffect(() => {
    const active = document.activeElement
    if (active && active !== document.body) return
    const field = document.getElementById(fieldId)
    if (field instanceof HTMLInputElement && !field.value) field.focus()
  }, [fieldId])
  return null
}
