'use client'

import { useEffect, useRef } from 'react'
import type { CustomerLookup } from '@/features/sales/customerLookup'
import { useCustomerLookup } from '@/features/sales/useCustomerLookup'

/** Customer filter of the reports. A short customer list is a plain choice. A long one is searched. */
export function CustomerFilterField({ lookup, customerId }: { lookup: CustomerLookup; customerId: string }) {
  const { initialText, chosen, matches, hint, setText } = useCustomerLookup(lookup, customerId)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => { field.current?.setCustomValidity(!field.current.value.trim() || chosen ? '' : 'Choose a customer from the list, or clear the field.') })

  if (lookup.total <= lookup.customers.length) {
    return <label className="field"><span>Customer</span><select name="customer" defaultValue={customerId}><option value="">All customers</option>{lookup.customers.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
  }
  return <label className="field"><span>Customer</span>
    <input ref={field} type="search" list="report-customer-options" aria-describedby="report-customer-hint" autoComplete="off" placeholder="All customers" defaultValue={initialText} onInput={(event) => setText(event.currentTarget.value)} />
    <datalist id="report-customer-options">{matches.map((item) => <option key={item.id} value={item.label} />)}</datalist>
    <small id="report-customer-hint" role="status">{chosen ? 'One customer chosen' : hint}</small>
    <input type="hidden" name="customer" value={chosen?.id ?? ''} />
  </label>
}
