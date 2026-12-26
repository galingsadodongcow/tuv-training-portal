'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { customerChoices, matchCustomerChoices, type CustomerChoice } from './customerChoice'

interface ContactChoice { id: string; customerId: string; name: string }

const SHOWN = 50

/**
 * Customer and contact for a new inquiry. The customer is found by typing a name, an SAP
 * number or an email domain. The contact list holds the active contacts of that customer
 * only, and empties when the customer changes.
 */
export function CustomerContactFields({ customers, contacts, initialCustomerId }: { customers: Omit<CustomerChoice, 'label'>[]; contacts: ContactChoice[]; initialCustomerId?: string }) {
  // Fixed ids: the form shows once per page, and generated ids differed between server and browser on some loads.
  const listId = 'inquiry-customer-options'
  const hintId = 'inquiry-customer-hint'
  const choices = useMemo(() => customerChoices(customers), [customers])
  const initial = choices.find((item) => item.id === initialCustomerId)
  const [text, setText] = useState(initial?.label ?? '')
  const lookup = useRef<HTMLInputElement>(null)
  // Text typed before this script was ready has sent no event. Read the field once.
  useEffect(() => {
    const typed = lookup.current?.value ?? ''
    setText((current) => current === typed ? current : typed)
  }, [])
  const chosen = choices.find((item) => item.label === text.trim())
  const matches = useMemo(() => matchCustomerChoices(choices, text), [choices, text])
  const ownContacts = chosen ? contacts.filter((item) => item.customerId === chosen.id) : []

  const hint = chosen ? (ownContacts.length ? `${ownContacts.length} active ${ownContacts.length === 1 ? 'contact' : 'contacts'}` : 'No active contact on record')
    : !customers.length ? 'No customers yet. Create the company first.'
    : !text.trim() ? `Type to search ${customers.length} ${customers.length === 1 ? 'company' : 'companies'}`
    : matches.length === 0 ? 'No company matches. Open customers to create it.'
    : matches.length > SHOWN ? `${matches.length} matches. Keep typing to narrow the list.`
    : `${matches.length} ${matches.length === 1 ? 'match' : 'matches'}. Choose one from the list.`

  return <>
    <label className="field"><span>Customer</span>
      <input
        ref={lookup} name="customer_lookup" type="search" aria-describedby={hintId} list={listId} autoComplete="off" required
        placeholder="Name, SAP number or email domain" defaultValue={initial?.label ?? ''}
        // A restored form sets the field and sends an input event. Render at once, so the contact list is ready for its own value.
        onInput={(event) => {
          const field = event.currentTarget
          const value = field.value
          field.setCustomValidity(!value.trim() || choices.some((item) => item.label === value.trim()) ? '' : 'Choose a customer from the list.')
          flushSync(() => setText(value))
        }}
      />
      <datalist id={listId}>{matches.slice(0, SHOWN).map((item) => <option key={item.id} value={item.label} />)}</datalist>
      <small id={hintId} role="status">{hint}</small>
      <input type="hidden" name="customer_id" value={chosen?.id ?? ''} />
    </label>
    <label className="field"><span>Contact <small>optional</small></span>
      <select name="contact_id" defaultValue="" disabled={!chosen} key={chosen?.id ?? 'none'}>
        <option value="">{chosen ? 'Not selected' : 'Choose the customer first'}</option>
        {ownContacts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
  </>
}
