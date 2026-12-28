'use client'

import Link from 'next/link'
import { unstable_rethrow } from 'next/navigation'
import { startTransition, useActionState, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { signInEnded } from '@/components/ui/ActionForm'
import { Button } from '@/components/ui/Button'
import { SalesFormCheck } from '@/features/salesForm/SalesFormCheck'
import { LEARNING_TYPE_LABELS } from '@/features/training/types'
import { mailboxImportAction } from './actions'
import { EnquiryFacts, OrderFacts, formatMoney } from './facts'
import type { MailboxImportState, MailboxPreview } from './types'

const MAX_BYTES = 900_000

/** A lost connection or an ended sign-in keeps the check on the screen, with everything the person corrected. */
async function readOrSave(state: MailboxImportState, formData: FormData): Promise<MailboxImportState> {
  try {
    return await mailboxImportAction(state, formData)
  } catch (error) {
    // A redirect is how a save answers.
    unstable_rethrow(error)
    const saving = formData.get('intent') === 'commit'
    const signedOut = await signInEnded()
    return {
      message: `${saving ? 'Not saved.' : 'Not read.'} ${signedOut ? 'Your sign-in has ended.' : `The server did not answer. Check your connection and ${saving ? 'save' : 'read the email'} again.`}${saving ? ' Your entries are still here.' : ''}`,
      preview: saving ? state.preview : null, form: saving ? state.form : null, signedOut, reading: String(formData.get('reading') ?? ''),
    }
  }
}

export function MailboxImportForm({ courses, customers }: {
  courses: { id: string; label: string }[]
  customers: { id: string; name: string }[]
}) {
  const [state, action, pending] = useActionState(readOrSave, { message: '', preview: null, reading: '' })
  // The file that the preview below belongs to. Choosing another file clears it.
  const [file, setFile] = useState<File | null>(null)
  // Every read gets its own mark, and the answer carries it back. While a second file is read, the answer
  // on hand still belongs to the first one, and its customer must never stand beside the new email.
  const [reading, setReading] = useState('')
  const reads = useRef(0)
  const [fileError, setFileError] = useState('')

  function send(target: File, formData: FormData, intent: 'read' | 'commit', mark: string) {
    formData.set('file', target)
    formData.set('reading', mark)
    formData.set('intent', intent)
    startTransition(() => action(formData))
  }

  // The file comes from the input itself, so a file chosen before the page finished loading still counts.
  function read(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const chosen = event.currentTarget.querySelector<HTMLInputElement>('input[type="file"]')?.files?.[0]
    setFile(null)
    if (!chosen) return setFileError('Choose an Outlook message file (.msg).')
    if (chosen.size > MAX_BYTES) return setFileError('The Outlook file must be 900 KB or smaller.')
    setFileError('')
    setFile(chosen)
    reads.current += 1
    const mark = `read-${reads.current}`
    setReading(mark)
    send(chosen, new FormData(), 'read', mark)
  }

  const answered = Boolean(file) && state.reading === reading
  const message = fileError || (answered ? state.message : '')
  const answer = message ? <div className="alert alert-error" role="alert">{message}{!fileError && state.signedOut ? <> <a href="/login" target="_blank" rel="opener">Sign in again in a new tab</a>, then come back here.</> : null}</div> : null
  const checking = Boolean(file) && answered && Boolean(state.preview || state.form)
  return <>
    <section className="workspace-section" aria-labelledby="upload-title">
      <div className="section-heading"><div><h2 id="upload-title">1. Choose the Outlook file</h2><p>Drag the email from Outlook to a folder to save it as a .msg file, then choose it here.</p></div></div>
      <form className="import-form" onSubmit={read}>
        <label className="field"><span>Outlook file (.msg)</span><input type="file" accept=".msg,application/vnd.ms-outlook" required onChange={() => { setFile(null); setFileError('') }} /></label>
        <div className="row-actions"><Button className="button-secondary" type="submit" disabled={pending}>{pending ? 'Reading…' : 'Read email'}</Button></div>
      </form>
    </section>
    {checking ? null : answer}
    {file && answered && state.preview ? <Check key={reading} preview={state.preview} courses={courses} customers={customers} pending={pending} answer={answer} onSave={(formData) => send(file, formData, 'commit', reading)} /> : null}
    {file && answered && state.form ? <SalesFormCheck key={`form-${reading}`} preview={state.form} courses={courses} customers={customers} pending={pending} answer={answer} onSave={(formData) => send(file, formData, 'commit', reading)} /> : null}
  </>
}

function Check({ preview, courses, customers, pending, answer, onSave }: {
  preview: MailboxPreview
  courses: { id: string; label: string }[]
  customers: { id: string; name: string }[]
  pending: boolean
  answer: ReactNode
  onSave: (formData: FormData) => void
}) {
  const { email } = preview
  const [customerId, setCustomerId] = useState(preview.customerId ?? '')
  const isOrder = email.kind === 'order'

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onSave(new FormData(event.currentTarget))
  }

  const courseSelect = (index: number) => <select name="course_id" aria-label={`Portal course for ${preview.courses[index].title || 'this request'}`} defaultValue={preview.courses[index].courseId ?? ''}><option value="">Not in the catalogue</option>{courses.map((course) => <option key={course.id} value={course.id}>{course.label}</option>)}</select>

  return <form onSubmit={save}>
    <section className="workspace-section" aria-labelledby="check-title">
      <div className="section-heading"><div><h2 id="check-title">2. Check the {isOrder ? 'webshop order' : 'online enquiry'}</h2><p>{preview.subject}</p></div><span className="summary-chip">{isOrder ? 'Webshop order' : 'Online enquiry'}</span></div>
      {email.warnings.length ? <div className="alert alert-error" role="status">{email.warnings.map((warning) => <div key={warning}>{warning}</div>)}</div> : null}

      {preview.similar.length ? <div className="next-action" role="group" aria-label="Open leads that look the same"><div>
        <strong>This customer has {preview.similar.length === 1 ? 'an open lead' : 'open leads'} from the last 30 days. Save only when this email is a new requirement.</strong>
        <ul className="plain-list">{preview.similar.map((lead) => <li key={lead.id}><Link className="table-link" href={`/leads/${lead.id}`} target="_blank">{lead.label}</Link></li>)}</ul>
      </div></div> : null}

      {!customerId && preview.lookalikes.length ? <div className="next-action" role="group" aria-label="Companies that look the same"><div>
        <strong>{preview.lookalikes.length === 1 ? 'One company looks like this one.' : `${preview.lookalikes.length} companies look like this one.`} Choose it under Customer, or save to create a second company.</strong>
        <ul className="plain-list">{preview.lookalikes.map((item) => <li key={item.id}><Link className="table-link" href={`/customers/${item.id}`} target="_blank">{item.name}</Link>{item.archived ? ' · archived' : ''}</li>)}</ul>
      </div></div> : null}

      <h3>Customer and contact</h3>
      <div className="field-grid field-grid-three">
        <label className="field"><span>Customer</span><select name="customer_id" value={customerId} onChange={(event) => setCustomerId(event.currentTarget.value)}><option value="">New customer</option>{customers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        {customerId ? null : <>
          <label className="field"><span>New customer name</span><input name="customer_name" defaultValue={preview.customerName} minLength={2} maxLength={160} required /></label>
          <label className="field"><span>Address</span><input name="customer_address" defaultValue={preview.address} maxLength={500} /></label>
        </>}
        <label className="field"><span>Contact name</span><input name="contact_name" defaultValue={preview.contactName} minLength={2} maxLength={120} required /></label>
        <label className="field"><span>Contact email</span><input name="contact_email" type="email" defaultValue={preview.contactEmail} /></label>
        <label className="field"><span>Contact phone</span><input name="contact_phone" defaultValue={preview.contactPhone} maxLength={40} /></label>
      </div>

      {email.kind === 'order' ? <>
        <h3>Booking</h3>
        <OrderFacts order={email} receivedAt={preview.receivedAt} />
        <h3>Courses</h3>
        <div className="table-wrap"><table><thead><tr><th>Course in the email</th><th>Portal course</th><th>Dates and session</th><th>Type</th><th>Participants</th><th>Net price</th></tr></thead><tbody>{email.lines.map((line, index) => <tr key={index}>
          <td><span className="cell-title">{line.title}</span><span className="cell-subtitle">{line.courseCode}</span></td>
          <td>{courseSelect(index)}</td>
          <td>{line.startsOn ? `${line.startsOn} to ${line.endsOn}` : 'Always available'}<span className="cell-subtitle">{line.deliveryType === 'e_learning' ? 'No session needed' : preview.courses[index].session ?? 'No matching session'}</span></td>
          <td>{line.deliveryType ? LEARNING_TYPE_LABELS[line.deliveryType] : 'Unknown'}</td>
          <td>{line.participantCount ?? line.participants.length}{line.participants.map((item, position) => <span className="cell-subtitle" key={position}>{item.name} · {item.email}{item.remark ? ` · ${item.remark}` : ''}</span>)}</td>
          <td>{formatMoney(line.netPrice)}<span className="cell-subtitle">{line.grossPrice === null ? 'Price with VAT not found' : `${formatMoney(line.grossPrice)} with VAT`}</span></td>
        </tr>)}</tbody></table></div>
        {preview.courses.some((course) => !course.courseId) ? <p className="form-help">You are able to save now. A course marked &quot;Not in the catalogue&quot; stays on the order. It joins the quotation if someone adds it to the catalogue with the same code before the quotation is created.</p> : null}
      </> : <>
        <h3>Request</h3>
        <EnquiryFacts enquiry={email} receivedAt={preview.receivedAt} />
        <label className="field form-spaced"><span>Portal course</span>{courseSelect(0)}</label>
      </>}
      {answer}
      <div className="row-actions form-spaced"><Button type="submit" disabled={pending}>{pending ? 'Saving…' : isOrder ? 'Save webshop order' : 'Save online enquiry'}</Button></div>
    </section>
  </form>
}
