'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { markBillingCopiedAction } from './actions'

/** Copies the customer details for the email to Finance, and records the moment. */
export function CopyForFinance({ customerId, text }: { customerId: string; text: string }) {
  const router = useRouter()
  const [state, setState] = useState<'' | 'working' | 'copied' | 'blocked' | 'unrecorded'>('')

  async function copy() {
    setState('working')
    let copied = true
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      copied = false
    }
    const { ok } = await markBillingCopiedAction(customerId).catch(() => ({ ok: false }))
    setState(!copied ? 'blocked' : ok ? 'copied' : 'unrecorded')
    if (ok) router.refresh()
  }

  return <>
    <div className="row-actions form-spaced">
      <button type="button" className="button" onClick={copy} disabled={state === 'working'}>{state === 'working' ? 'Copying…' : 'Copy for Finance'}</button>
      <span role="status">{state === 'copied' ? 'Copied. Paste it in your email to Finance.' : state === 'unrecorded' ? 'Copied. The portal could not record the date.' : ''}</span>
    </div>
    {state === 'blocked' ? <label className="field form-spaced"><span>Your browser blocked the copy. Select the text and copy it.</span><textarea readOnly rows={12} value={text} onFocus={(event) => event.currentTarget.select()} /></label> : null}
  </>
}
