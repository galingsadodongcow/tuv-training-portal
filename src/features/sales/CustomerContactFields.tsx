'use client'

import { useEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import type { CustomerLookup } from './customerLookup'
import { useCustomerLookup } from './useCustomerLookup'

/**
 * Customer and contact for a new inquiry. The customer is found by typing a name, an SAP
 * number or an email domain. The contact list holds the active contacts of that customer
 * only, and empties when the customer changes.
 */
export function CustomerContactFields({ lookup, initialCustomerId }: { lookup: CustomerLookup; initialCustomerId?: string }) {
  // Fixed ids: the form shows once per page, and generated ids differed between server and browser on some loads.
  const listId = 'inquiry-customer-options'
  const hintId = 'inquiry-customer-hint'
  const { initialText, chosen, matches, hint, setText } = useCustomerLookup(lookup, initialCustomerId)
  const field = useRef<HTMLInputElement>(null)
  // The field is the truth. Text typed before this script was ready sends no event, and the form around it
  // puts values in and clears them without one. So read the field after every render and after a reset.
  useEffect(() => { setText(field.current?.value ?? '') })
  useEffect(() => {
    const form = field.current?.form
    const read = () => queueMicrotask(() => setText(field.current?.value ?? ''))
    form?.addEventListener('reset', read)
    return () => form?.removeEventListener('reset', read)
  }, [setText])
  // The browser refuses the form until the text is one of the companies. A server answer also changes this.
  useEffect(() => { field.current?.setCustomValidity(!field.current.value.trim() || chosen ? '' : 'Choose a customer from the list.') })

  const contactHint = chosen ? (chosen.contacts.length ? `${chosen.contacts.length} active ${chosen.contacts.length === 1 ? 'contact' : 'contacts'}` : 'No active contact on record') : hint

  return <>
    <label className="field"><span>Customer</span>
      <input
        ref={field} name="customer_lookup" type="search" aria-describedby={hintId} list={listId} autoComplete="off" required
        placeholder="Name, SAP number or email domain" defaultValue={initialText}
        // A restored form sets the field and sends an input event. Render at once, so the contact list is ready for its own value.
        onInput={(event) => { const value = event.currentTarget.value; flushSync(() => setText(value)) }}
      />
      <datalist id={listId}>{matches.map((item) => <option key={item.id} value={item.label} />)}</datalist>
      <small id={hintId} role="status">{contactHint}</small>
      <input type="hidden" name="customer_id" value={chosen?.id ?? ''} />
    </label>
    <label className="field"><span>Contact <small>optional</small></span>
      <select name="contact_id" defaultValue="" disabled={!chosen} key={chosen?.id ?? 'none'}>
        <option value="">{chosen ? 'Not selected' : 'Choose the customer first'}</option>
        {(chosen?.contacts ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
  </>
}
