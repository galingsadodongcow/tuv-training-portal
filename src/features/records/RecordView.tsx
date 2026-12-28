'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ActionForm } from '@/components/ui/ActionForm'
import { RecordSelect } from '@/components/ui/RecordSelect'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { listAddress } from '@/lib/listMemory'
import {
  assignInquiryAction, claimInquiryAction, convertQuotationAction, createQuotationAction, qualifyInquiryAction, transitionOrderAction,
  transitionQuotationAction, updateFollowUpAction, updateSapNumberAction,
} from '@/features/sales/actions'
import type { PanelAction, PanelField, PanelForm, RecordDetail } from './describe'
import { openFromHref, recordHref, type OpenRecord } from './open'

const SAVES: Record<PanelForm, (formData: FormData) => Promise<void>> = {
  take: claimInquiryAction, assign: assignInquiryAction, qualify: qualifyInquiryAction, quote: createQuotationAction, 'follow-up': updateFollowUpAction,
  quotation: transitionQuotationAction, convert: convertQuotationAction, order: transitionOrderAction, sap: updateSapNumberAction,
}

function Field({ field }: { field: PanelField }) {
  const shared = { name: field.name, required: field.required, defaultValue: field.value ?? '' }
  return (
    <label className="field"><span>{field.label}{field.hint ? <> <small>{field.hint}</small></> : null}</span>
      {field.type === 'select' ? <RecordSelect {...shared}>{field.options?.map((item) => <option key={item.value} value={item.value} disabled={!item.value}>{item.label}</option>)}</RecordSelect>
        : field.type === 'textarea' ? <textarea {...shared} rows={2} minLength={field.min} maxLength={field.max} />
          : <input {...shared} type={field.type} minLength={field.min} maxLength={field.max} pattern={field.pattern} title={field.pattern ? field.hint : undefined} />}
    </label>
  )
}

function Save({ action, returnTo, name, onSaved }: { action: PanelAction; returnTo: string; name: string; onSaved: () => void }) {
  const form = (
    <ActionForm
      name={name}
      className="action-form"
      action={async (formData) => {
        // The answer of a save is a new address, thrown as a redirect. The record is read again either way.
        try { await SAVES[action.form](formData) } finally { onSaved() }
      }}
    >
      {Object.entries(action.hidden).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
      <input type="hidden" name="return_to" value={returnTo} />
      {action.fields?.map((field) => <Field key={field.name} field={field} />)}
      <SubmitButton className={action.main ? '' : 'button-secondary'}>{action.label}</SubmitButton>
    </ActionForm>
  )
  return action.under ? <details><summary>{action.under}</summary>{form}</details> : form
}

type State = { for: string; record: RecordDetail | null; failed: '' | 'gone' | 'unreachable' }

/** The body of the panel: the next step and its button first, then the facts. */
export default function RecordView({ open, address, onClose, onShow, onPlaced }: {
  open: OpenRecord; address: string; onClose: () => void; onShow: (name: string, from: HTMLElement | null) => void
  /** The panel is in the page now, so the list has its new width. */
  onPlaced: () => void
}) {
  const name = `${open.kind}:${open.id}`
  const title = useRef<HTMLHeadingElement>(null)
  const [saves, setSaves] = useState(0)
  const [state, setState] = useState<State>({ for: '', record: null, failed: '' })
  const shown = state.for === name ? state : null

  // Read again for another record, after a save here, and after a save in the list.
  useEffect(() => {
    const request = new AbortController()
    fetch(`/api/record?open=${name}`, { signal: request.signal, cache: 'no-store' })
      .then(async (answer) => {
        const body = answer.headers.get('content-type')?.includes('json') ? await answer.json() as { record: RecordDetail | null } : null
        setState({ for: name, record: body?.record ?? null, failed: body?.record ? '' : answer.status === 404 ? 'gone' : 'unreachable' })
      })
      .catch(() => { if (!request.signal.aborted) setState({ for: name, record: null, failed: 'unreachable' }) })
    return () => request.abort()
  }, [name, address, saves])

  useLayoutEffect(() => {
    onPlaced()
    title.current?.focus({ preventScroll: true })
  }, [name, onPlaced])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const step = (by: 1 | -1) => {
    const names = Array.from(new Set(Array.from(document.querySelectorAll<HTMLElement>('tr[data-open]')).map((row) => row.dataset.open!)))
    const next = names[names.indexOf(name) + by]
    if (next && names.includes(name)) {
      const link = document.querySelector<HTMLElement>(`a[data-open="${next}"]`)
      link?.scrollIntoView({ block: 'nearest' })
      onShow(next, link)
    }
  }

  const [path, search = ''] = address.split('?')
  const returnTo = listAddress(path, search)
  const separator = returnTo.includes('?') ? '&' : '?'
  const record = shown?.record
  const inPanel = (href: string) => openFromHref(href) ?? undefined

  return (
    <aside className="record-panel" aria-labelledby="record-title" aria-busy={!shown}>
      <header>
        <p className="record-number">{record?.number ?? ''}</p>
        <div className="record-tools">
          <button type="button" className="square-button" onClick={() => step(-1)} aria-label="Previous record in the list" title="Previous">‹</button>
          <button type="button" className="square-button" onClick={() => step(1)} aria-label="Next record in the list" title="Next">›</button>
          <button type="button" className="square-button" onClick={onClose} aria-label="Close record panel" title="Close (Esc)">×</button>
        </div>
        <h2 id="record-title" ref={title} tabIndex={-1}>{record?.title ?? (shown ? 'Not available' : 'Loading…')}</h2>
        {record ? <p className="record-badges">{record.badges.map((badge) => <span key={badge.text} className={`workflow-status status-${badge.status}`}>{badge.text}</span>)}</p> : null}
      </header>

      {shown?.failed === 'gone' ? <p>This record belongs to a colleague, or the address is wrong. Ask the Sales owner or the Sales Supervisor for the details.</p> : null}
      {shown?.failed === 'unreachable' ? <p role="alert">The record could not be read. Check your connection. <button type="button" className="text-button" onClick={() => setSaves((count) => count + 1)}>Try again</button></p> : null}

      {record ? <>
        <section className="record-next" aria-label="Next step">
          {record.step ? <p><strong>{record.step.text}</strong>{record.step.holder ? <span className="record-holder"> With {record.step.holder}</span> : null}</p> : null}
          {record.warning ? <p className="td-warn" role="note">{record.warning.text}{record.warning.link ? <> <Link className="table-link" href={record.warning.link.href} data-open={inPanel(record.warning.link.href)}>{record.warning.link.label}</Link></> : null}</p> : null}
          {record.mainLink ? <Link className="button" href={record.mainLink.href}>{record.mainLink.label}</Link> : null}
          {record.actions.map((action) => <Save key={`${name}:${action.key}`} action={action} name={`panel-${open.kind}-${action.key}`} returnTo={`${returnTo}${separator}open=${name}`} onSaved={() => setSaves((count) => count + 1)} />)}
          {record.links.length ? <p className="record-links">{record.links.map((link) => <Link key={link.href} className="button button-secondary" href={link.href} data-open={inPanel(link.href)}>{link.label}</Link>)}</p> : null}
        </section>

        <dl className="record-facts">
          {record.facts.map((fact) => <div key={fact.label}><dt>{fact.label}</dt><dd>{!fact.href ? fact.value : /^(mailto|tel):/.test(fact.href) ? <a className="table-link" href={fact.href}>{fact.value}</a> : <Link className="table-link" href={fact.href} data-open={inPanel(fact.href)}>{fact.value}</Link>}</dd></div>)}
          {record.text ? <div><dt>{record.text.label}</dt><dd className="preserve-lines">{record.text.value}</dd></div> : null}
        </dl>

        {record.lines ? <section aria-labelledby="record-lines">
          <h3 id="record-lines">{record.lines.label}</h3>
          {record.lines.rows.length ? <ul className="record-lines">{record.lines.rows.map((line, index) => <li key={index}><span>{line.href ? <Link className="table-link" href={line.href} data-open={inPanel(line.href)}>{line.title}</Link> : <strong>{line.title}</strong>}{line.detail ? <small>{line.detail}</small> : null}</span>{line.amount ? <span>{line.amount}</span> : null}</li>)}{record.lines.total ? <li className="record-total"><span>{record.lines.rows.some((line) => line.amount) ? 'Total' : ''}</span><strong>{record.lines.total}</strong></li> : null}</ul> : <p className="muted">{record.lines.empty}</p>}
        </section> : null}

        <p className="record-links"><Link className="button button-quiet" href={recordHref(open)}>Open full page</Link></p>
      </> : null}
    </aside>
  )
}
