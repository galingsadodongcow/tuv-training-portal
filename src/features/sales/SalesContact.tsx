import Link from 'next/link'
import { ActionForm } from '@/components/ui/ActionForm'
import { RecordSelect } from '@/components/ui/RecordSelect'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { setSalesContactAction } from './actions'
import type { Contact } from './types'

/**
 * The customer contact of a lead, its quotation and its order. One choice serves all three.
 * Without a contact Operations does not receive the order, so a missing one opens the form at once.
 */
export function SalesContact({ inquiryId, customerId, contactId, contacts, returnTo }: { inquiryId: string; customerId: string; contactId: string | null; contacts: Contact[]; returnTo: string }) {
  const choices = contacts.filter((item) => item.customer_id === customerId && (item.is_active || item.id === contactId))
  const addContact = <Link className="table-link" href={`/customers/${customerId}?tab=contacts&add=contact`}>Add a contact on the customer</Link>
  const form = choices.length ? <ActionForm name="sales-contact" action={setSalesContactAction} className="action-form">
    <input type="hidden" name="inquiry_id" value={inquiryId} /><input type="hidden" name="return_to" value={returnTo} />
    <label className="field"><span>Customer contact</span><RecordSelect name="contact_id" defaultValue={contactId ?? ''} required><option value="" disabled>Choose a contact</option>{choices.map((item) => <option key={item.id} value={item.id}>{[item.full_name, item.email ?? item.phone].filter(Boolean).join(' · ')}</option>)}</RecordSelect></label>
    <SubmitButton className="button-secondary">Save contact</SubmitButton>
  </ActionForm> : null
  if (contactId) return <details><summary>Change the customer contact</summary>{form}<p className="form-help">{addContact}</p></details>
  return <>
    <p className="td-warn" role="note">No customer contact yet. Operations receives the order only with a contact. {addContact}</p>
    {form}
  </>
}
