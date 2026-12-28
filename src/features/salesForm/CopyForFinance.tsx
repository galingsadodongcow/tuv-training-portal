'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { markBillingCopiedAction } from './actions'

/** Copies the customer details for the email to Finance, and records the moment. Finance needs nothing when `needed` is false. */
export function CopyForFinance({ customerId, text, needed }: { customerId: string; text: string; needed: boolean }) {
  const router = useRouter()
  const [state, setState] = useState<'' | 'working' | 'copied' | 'blocked' | 'unrecorded'>('')

  async function record() {
    setState('working')
    const { ok } = await markBillingCopiedAction(customerId).catch(() => ({ ok: false }))
    setState(ok ? 'copied' : 'unrecorded')
    if (ok) router.refresh()
  }

  async function copy() {
    setState('working')
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // Nothing is copied yet, so the date waits until the person says so.
      setState('blocked')
      return
    }
    await record()
  }

  // The answer stays on the screen after the copy, also when Finance then needs nothing more.
  if (!needed && !state) return null
  return <>
    <div className="row-actions form-spaced">
      {needed || state === 'working' ? <button type="button" className="button button-secondary" onClick={copy} disabled={state === 'working'}>{state === 'working' ? 'Copying…' : 'Copy for Finance'}</button> : null}
      <span role="status">{state === 'copied' ? 'Copied. Paste it in your email to Finance.' : state === 'unrecorded' ? 'Copied. The portal could not record the date.' : ''}</span>
    </div>
    {state === 'blocked' ? <>
      <label className="field form-spaced"><span>Your browser blocked the copy. Select the text and copy it.</span><textarea readOnly rows={12} value={text} onFocus={(event) => event.currentTarget.select()} /></label>
      <div className="row-actions form-spaced"><button type="button" className="button button-secondary" onClick={record}>I copied the text</button></div>
    </> : null}
  </>
}
