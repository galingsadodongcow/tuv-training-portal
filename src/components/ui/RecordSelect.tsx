import type { ComponentPropsWithRef } from 'react'

/**
 * A dropdown that shows a stored value inside a save form.
 *
 * React applies a changed defaultValue to text fields, but not to a <select> that stays on the
 * page. After a save the form then resets the dropdown to the value before the save, and the next
 * save sends that old value. The key makes a new element whenever the stored value changes.
 */
export function RecordSelect(props: Omit<ComponentPropsWithRef<'select'>, 'value' | 'multiple'>) {
  return <select key={String(props.defaultValue ?? '')} {...props} />
}
