'use client'

import { useState } from 'react'
import { buildTrackingUrl, UTM_KEYS, type UtmKey } from './tracking'

const LABELS: Record<UtmKey, [string, string]> = {
  utm_source: ['Source', 'where the visit comes from, such as linkedin or newsletter'],
  utm_medium: ['Medium', 'the kind of traffic, such as social, email or cpc'],
  utm_campaign: ['Campaign', 'the campaign code'],
  utm_content: ['Content', 'optional, tells two links of one message apart'],
  utm_term: ['Term', 'optional, the paid search keyword'],
}

/**
 * Builds a tracking address while the person types. It keeps the other parameters of the page address and writes each
 * tracking parameter once. Nothing is published: the person copies the address into the channel.
 * Inside a form, the fields are saved with it. The names follow the form: base_url or landing_url for the page address.
 */
export function TrackingBuilder({ baseName = 'base_url', initial = {}, base = '' }: { baseName?: string; initial?: Partial<Record<UtmKey, string>>; base?: string }) {
  const [page, setPage] = useState(base)
  const [values, setValues] = useState<Partial<Record<UtmKey, string>>>(initial)
  const [copied, setCopied] = useState(false)
  const started = Boolean(page.trim())
  const result = started ? buildTrackingUrl(page, values) : { url: null, errors: [], values: {} }
  const copy = async () => {
    if (!result.url) return
    try { await navigator.clipboard.writeText(result.url); setCopied(true) } catch { setCopied(false) }
  }
  return (
    <div className="tracking-builder">
      <div className="field-grid field-grid-three">
        <label className="field field-wide"><span>Page address <small>starts with https://</small></span><input name={baseName} type="url" inputMode="url" maxLength={500} value={page} onChange={(event) => { setPage(event.target.value); setCopied(false) }} placeholder="https://" /></label>
        {UTM_KEYS.map((key) => <label className="field" key={key}><span>{LABELS[key][0]} <small>{LABELS[key][1]}</small></span>
          <input name={key} maxLength={120} value={values[key] ?? ''} onChange={(event) => { setValues({ ...values, [key]: event.target.value }); setCopied(false) }} /></label>)}
      </div>
      <div className="tracking-result" aria-live="polite">
        {result.url ? <>
          <p className="tracking-url"><span className="muted">Tracking address</span><code>{result.url}</code></p>
          <button type="button" className="button button-secondary button-small" onClick={copy}>{copied ? 'Copied' : 'Copy address'}</button>
        </> : started ? <p className="muted">{result.errors[0] ?? 'Enter source, medium and campaign.'}</p> : <p className="muted">Enter the page address, then source, medium and campaign. Words become lower case with hyphens.</p>}
      </div>
    </div>
  )
}
