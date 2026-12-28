'use client'

import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useFormStatus } from 'react-dom'
import Link from 'next/link'
import { ActionForm } from '@/components/ui/ActionForm'
import { Notice } from '@/components/ui/Notice'
import { RecordSelect } from '@/components/ui/RecordSelect'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { LIST_ORDER, listAddress } from '@/lib/listMemory'
import {
  assignInquiryAction, claimInquiryAction, convertQuotationAction, createQuotationAction, qualifyInquiryAction, transitionOrderAction,
  transitionQuotationAction, updateFollowUpAction, updateSapNumberAction, closeLeadAction,
} from '@/features/sales/actions'
import type { PanelAction, PanelField, PanelForm, RecordDetail } from './describe'
import { openFromHref, recordHref, type OpenRecord } from './open'

const SAVES: Record<PanelForm, (formData: FormData) => Promise<void>> = {
  take: claimInquiryAction, assign: assignInquiryAction, qualify: qualifyInquiryAction, quote: createQuotationAction, 'follow-up': updateFollowUpAction,
  quotation: transitionQuotationAction, convert: convertQuotationAction, order: transitionOrderAction, sap: updateSapNumberAction, 'close-lead': closeLeadAction,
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

/** Tells the panel while this save is on its way. */
function SaveWatch({ onSaving }: { onSaving: (on: boolean) => void }) {
  const { pending } = useFormStatus()
  useLayoutEffect(() => {
    if (!pending) return
    onSaving(true)
    return () => onSaving(false)
  }, [pending, onSaving])
  return null
}

/** A save answers with a new address, which arrives here as a redirect. Anything else never reached the server. */
const isAnswer = (error: unknown) => error instanceof Error && 'digest' in error && String(error.digest).startsWith('NEXT_REDIRECT')

function Save({ action, returnTo, name, onSaving, onSaved }: { action: PanelAction; returnTo: string; name: string; onSaving: (on: boolean) => void; onSaved: () => void }) {
  const form = (
    <ActionForm
      name={name}
      className="action-form"
      action={async (formData) => {
        // The record is read again after every answer. Without one the form stays as it is, with what was typed.
        try {
          await SAVES[action.form](formData)
          onSaved()
        } catch (error) {
          if (isAnswer(error)) onSaved()
          throw error
        }
      }}
    >
      <SaveWatch onSaving={onSaving} />
      {Object.entries(action.hidden).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
      <input type="hidden" name="return_to" value={returnTo} />
      {action.fields?.map((field) => <Field key={field.name} field={field} />)}
      <SubmitButton className={action.main ? '' : 'button-secondary'}>{action.label}</SubmitButton>
    </ActionForm>
  )
  return action.under ? <details><summary>{action.under}</summary>{form}</details> : form
}

// Where the open record stands in the list. A decision takes it out of the list, and its neighbours keep their places.
let place = { name: '', index: 0 }
/** The records before and after the open one, as "lead:<id> lead:<id>". Either is empty at the end of the list. */
function neighbours(name: string): string {
  const names = Array.from(new Set(Array.from(document.querySelectorAll<HTMLElement>('tr[data-open]')).map((row) => row.dataset.open!)))
  const at = names.indexOf(name)
  if (at >= 0) place = { name, index: at }
  // Gone from the list: the next record stands in its place now. Unless this one was opened from the panel itself.
  const after = names[place.index] === place.name ? place.index + 1 : place.index
  return `${names[place.index - 1] ?? ''} ${names[after] ?? ''}`
}
/** A table that sorts on the page changes the neighbours without a new address. */
const onListOrder = (changed: () => void) => {
  window.addEventListener(LIST_ORDER, changed)
  return () => window.removeEventListener(LIST_ORDER, changed)
}

type State = { for: string; record: RecordDetail | null; failed: '' | 'gone' | 'unreachable' | 'signed-out'; old?: boolean }

/** The record as it was at a save. The answer builds the panel again, which shows this until the new facts are here. */
let carried: State | null = null

/** The body of the panel: the next step and its button first, then the facts. */
export default function RecordView({ open, address, onClose, onShow, onPlaced, onSaving }: {
  open: OpenRecord; address: string; onClose: () => void; onShow: (name: string, from: HTMLElement | null | undefined) => void
  /** The panel is in the page now, so the list has its new width. */
  onPlaced: () => void
  onSaving: (on: boolean) => void
}) {
  const name = `${open.kind}:${open.id}`
  const title = useRef<HTMLHeadingElement>(null)
  const box = useRef<HTMLElement>(null)
  const [saves, setSaves] = useState(0)
  const [state, setState] = useState<State>(() => carried?.for === name ? carried : { for: '', record: null, failed: '' })
  const shown = state.for === name ? state : null
  const [busy, setBusy] = useState(false)
  const watch = useCallback((on: boolean) => { setBusy(on); onSaving(on) }, [onSaving])

  useEffect(() => { carried = null }, [])
  const onSaved = () => {
    carried = shown && { ...shown, old: true }
    // Part of the same change as the answer. On its own it would draw the sent form once more, which React reports as an error.
    startTransition(() => setSaves((count) => count + 1))
  }

  // Read again for another record, after a save here, and after a save in the list.
  useEffect(() => {
    const request = new AbortController()
    // A read that fails later leaves the record in its place, with everything typed into its forms.
    const fail = (failed: State['failed'], record: RecordDetail | null = null) => setState((last) => ({ for: name, record: record ?? (failed !== 'gone' && last.for === name ? last.record : null), failed }))
    fetch(`/api/record?open=${name}`, { signal: request.signal, cache: 'no-store' })
      .then(async (answer) => {
        const body = answer.headers.get('content-type')?.includes('json') ? await answer.json() as { record: RecordDetail | null } : null
        // Without a sign-in the answer comes from the sign-in page.
        fail(body?.record ? '' : answer.redirected ? 'signed-out' : answer.status === 404 ? 'gone' : 'unreachable', body?.record ?? null)
      })
      .catch(() => { if (!request.signal.aborted) fail('unreachable') })
    return () => request.abort()
  }, [name, address, saves])

  useLayoutEffect(() => {
    onPlaced()
    box.current?.scrollTo({ top: 0 })
    // On the way along the list the focus stays on the button for the next record.
    if (!document.activeElement?.closest('.record-tools')) title.current?.focus({ preventScroll: true })
  }, [name, onPlaced])

  // A save can take its own form away. The focus then stays in the panel.
  useLayoutEffect(() => {
    if (saves && document.activeElement === document.body) title.current?.focus({ preventScroll: true })
  }, [state, saves])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const [previous, next] = useSyncExternalStore(onListOrder, () => neighbours(name)).split(' ')
  const step = (to: string) => {
    if (!to || busy) return
    const link = document.querySelector<HTMLElement>(`tr[data-open="${to}"] a[data-open="${to}"]`) ?? document.querySelector<HTMLElement>(`a[data-open="${to}"]`)
    link?.scrollIntoView({ block: 'nearest' })
    onShow(to, link)
  }

  const [path, search = ''] = address.split('?')
  const returnTo = listAddress(path, search)
  const separator = returnTo.includes('?') ? '&' : '?'
  const result = new URLSearchParams(search)
  const record = shown?.record
  const inPanel = (href: string) => openFromHref(href) ?? undefined

  return (
    <aside ref={box} className="record-panel" aria-labelledby="record-number record-title" aria-busy={!shown}>
      {/* Read out when the record is there, because the focus arrives before it. */}
      <p className="sr-only" role="status">{record ? `${record.number ?? ''} ${record.title}` : shown ? 'Record not available' : ''}</p>
      <header>
        <p className="record-number" id="record-number">{record?.number ?? ''}</p>
        <div className="record-tools">
          <button type="button" className="square-button" aria-disabled={busy || !previous} onClick={() => step(previous)} aria-label="Previous record in the list" title="Previous">‹</button>
          <button type="button" className="square-button" aria-disabled={busy || !next} onClick={() => step(next)} aria-label="Next record in the list" title="Next">›</button>
          <button type="button" className="square-button" aria-disabled={busy} onClick={onClose} aria-label="Close record panel" title="Close (Esc)">×</button>
        </div>
        <h2 id="record-title" ref={title} tabIndex={-1}>{record?.title ?? (shown ? 'Not available' : 'Loading…')}</h2>
        {record ? <p className="record-badges">{record.badges.map((badge) => <span key={badge.text} className={`workflow-status status-${badge.status}`}>{badge.text}</span>)}</p> : null}
      </header>
      <Notice inline message={result.get('message') ?? undefined} error={result.get('error') ?? undefined} />

      {shown?.failed === 'gone' ? <p>This record belongs to a colleague, or the address is wrong. Ask the Sales owner or the Sales Supervisor for the details.</p> : null}
      {shown?.failed === 'unreachable' ? <p role="alert">The record could not be read. Check your connection. <button type="button" className="text-button" onClick={() => setSaves((count) => count + 1)}>Try again</button></p> : null}
      {shown?.failed === 'signed-out' ? <p role="alert">Your sign-in has ended. <a href="/login" target="_blank" rel="opener">Sign in again in a new tab</a>, then come back here. <button type="button" className="text-button" onClick={() => setSaves((count) => count + 1)}>Show the record</button></p> : null}

      {record ? <>
        <section className="record-next" aria-label="Next step" inert={shown?.old}>
          {record.step ? <p><strong>{record.step.text}</strong>{record.step.holder ? <span className="record-holder"> With {record.step.holder}</span> : null}</p> : null}
          {record.warnings.map((warning) => <p key={warning.text} className={warning.severe ? 'alert alert-error' : 'td-warn'} role="note">{warning.text}{warning.link ? <> <Link className="table-link" href={warning.link.href} data-open={warning.link.href === recordHref(open) ? undefined : inPanel(warning.link.href)}>{warning.link.label}</Link></> : null}</p>)}
          {record.mainLink ? <Link className="button" href={record.mainLink.href}>{record.mainLink.label}</Link> : null}
          {record.actions.map((action) => <Save key={`${name}:${action.key}`} action={action} name={`panel-${open.kind}-${action.key}`} returnTo={`${returnTo}${separator}open=${name}`} onSaving={watch} onSaved={onSaved} />)}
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
