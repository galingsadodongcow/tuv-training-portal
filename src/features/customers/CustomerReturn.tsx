'use client'

import Link from 'next/link'
import { useEffect, useSyncExternalStore } from 'react'

const KEY = 'academy:customer-return'
const subscribeToNothing = () => () => {}

/** Remembers the customer page as it was left: which customer and which tab. */
export function RememberCustomer({ id, name, href }: { id: string; name: string; href: string }) {
  useEffect(() => {
    try {
      window.sessionStorage.setItem(KEY, JSON.stringify({ id, name, href }))
    } catch {
      // Storage can be off. Records then show their usual way back only.
    }
  }, [id, name, href])
  return null
}

function saved(): string {
  try {
    return window.sessionStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

/**
 * On a lead, quotation or order: a way back to the customer page the person came from,
 * on the tab they left. Shows only for a record of that same customer.
 */
export function BackToCustomer({ customerId }: { customerId: string }) {
  const raw = useSyncExternalStore(subscribeToNothing, saved, () => '')
  if (!raw) return null
  let from: { id?: unknown; name?: unknown; href?: unknown }
  try {
    from = JSON.parse(raw)
  } catch {
    return null
  }
  if (from.id !== customerId || typeof from.name !== 'string' || typeof from.href !== 'string' || !from.href.startsWith(`/customers/${customerId}`)) return null
  return <p className="back-link"><Link href={from.href}>← Back to {from.name}</Link></p>
}
