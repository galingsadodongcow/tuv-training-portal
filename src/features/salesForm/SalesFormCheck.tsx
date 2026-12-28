'use client'

import Link from 'next/link'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { formatCalendarDay } from '@/features/delivery/calendar'
import { BillingFields } from './BillingFields'
import { BILLING_LABELS, REQUEST_LABELS, TAX_LABELS, type SalesFormPreview, type TaxClassification } from './types'

const LONG_DATE = { day: 'numeric', month: 'short', year: 'numeric' } as const
const TYPE_LABELS = { classroom: 'Classroom', onsite: 'Onsite', virtual: 'Virtual' } as const

/** The check of one sales form alert. Nothing is saved before a person presses Save. */
export function SalesFormCheck({ preview, courses, customers, pending, answer, onSave }: {
  preview: SalesFormPreview
  courses: { id: string; label: string }[]
  customers: { id: string; name: string }[]
  pending: boolean
  /** Why the last save was refused. It stands beside the button, because the form is long. */
  answer: ReactNode
  onSave: (formData: FormData) => void
}) {
  const { alert } = preview
  const isRegistration = alert.requestType === 'registration'
  const [customerId, setCustomerId] = useState(preview.customerId ?? '')
  const [courseId, setCourseId] = useState(preview.courseId ?? '')
  const [learningType, setLearningType] = useState<string>(alert.learningType)
  const [typedStart, setTypedStart] = useState(alert.startsOn)
  const lines = preview.orderLines.filter((line) => line.customerId === customerId)
  const fitting = lines.filter((line) => line.courseId === courseId)
  // Only an order of the same day is suggested. The registration of next month looks the same otherwise.
  const suggested = fitting.filter((line) => !alert.startsOn || line.startsOn === alert.startsOn)
  const [chosenLine, setLine] = useState('')
  const line = lines.find((item) => item.id === chosenLine) ?? (suggested.length === 1 ? suggested[0] : undefined)
  const similar = preview.similar.filter((lead) => lead.customerId === customerId)
  const known = preview.contacts.find((contact) => contact.customerId === customerId)
  // A question of the last save concerns the customer of that save, and no other one.
  const question = preview.question?.customerId === customerId ? preview.question : undefined
  const colleague = question?.order?.courseId === courseId ? question.order.label : ''
  // An open order for the same course probably waits for these names, so then the person has to say which one it is.
  const [chosenTarget, setTarget] = useState('')
  const target = !isRegistration || !lines.length ? 'new' : chosenTarget || (fitting.length ? '' : 'new')
  const sessions = preview.sessions.filter((session) => session.courseId === courseId && session.learningType === learningType)
  const sameDay = sessions.filter((session) => session.startsOn === typedStart)
  const [chosenSession, setSession] = useState<string | null>(null)
  const sessionId = chosenSession !== null && (chosenSession === '' || sessions.some((session) => session.id === chosenSession)) ? chosenSession : sameDay.length === 1 ? sameDay[0].id : ''
  // A chosen session sets the date. Without it, the date of the form is back.
  const startsOn = sessions.find((session) => session.id === sessionId)?.startsOn ?? typedStart
  const [rows, setRows] = useState(() => (alert.participants.length ? alert.participants : [{ name: '', email: '' }]).map((person, key) => ({ ...person, key })))
  const closest = preview.closest.flatMap((id) => courses.find((course) => course.id === id) ?? [])
  const others = courses.filter((course) => !preview.closest.includes(course.id))

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onSave(new FormData(event.currentTarget))
  }

  return <form onSubmit={save} className="form-check">
    <section className="workspace-section" aria-labelledby="check-title">
      <div className="section-heading"><div><h2 id="check-title">2. Check the {isRegistration ? 'registration' : 'proposal request'}</h2><p>{preview.subject}</p></div><span className="summary-chip">Sales form · {REQUEST_LABELS[alert.requestType]}</span></div>
      {alert.warnings.length ? <div className="alert alert-error" role="status">{alert.warnings.map((warning) => <div key={warning}>{warning}</div>)}</div> : null}

      {similar.length && target !== 'order' ? <div className="next-action" role="group" aria-label="Open leads that look the same"><div>
        <strong>This customer has {similar.length === 1 ? 'an open lead' : 'open leads'} from the last 30 days. Save only when this email is a new requirement.</strong>
        <ul className="plain-list">{similar.map((lead) => <li key={lead.id}><Link className="table-link" href={`/leads/${lead.id}`} target="_blank">{lead.label}</Link></li>)}</ul>
      </div></div> : null}
      {!customerId && preview.lookalikes.length ? <div className="next-action" role="group" aria-label="Companies that look the same"><div>
        <strong>{preview.lookalikes.length === 1 ? 'One company looks like this one.' : `${preview.lookalikes.length} companies look like this one.`} Choose it under Customer, or save to create a second company.</strong>
        <ul className="plain-list">{preview.lookalikes.map((item) => <li key={item.id}><Link className="table-link" href={`/customers/${item.id}`} target="_blank">{item.name}</Link>{item.archived ? ' · archived, an Administrator restores it first' : ''}</li>)}</ul>
      </div></div> : null}

      <h3>Customer and contact</h3>
      <div className="field-grid field-grid-three">
        <label className="field"><span>Customer</span><select name="customer_id" value={customerId} onChange={(event) => setCustomerId(event.currentTarget.value)}><option value="">New customer</option>{customers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        {customerId ? null : <label className="field"><span>New customer name</span><input name="customer_name" defaultValue={alert.company} minLength={2} maxLength={160} required /></label>}
        <label className="field"><span>Contact name</span><input name="contact_name" defaultValue={alert.contactName} minLength={2} maxLength={120} required /></label>
        <label className="field"><span>Designation</span><input name="contact_title" defaultValue={alert.contactTitle} maxLength={100} /></label>
        <label className="field"><span>Contact email</span><input name="contact_email" type="email" defaultValue={alert.contactEmail} /></label>
        <label className="field"><span>Contact phone</span><input name="contact_phone" defaultValue={alert.contactPhone} maxLength={40} /></label>
      </div>
      {known && known.name.toLowerCase() !== alert.contactName.toLowerCase() ? <p className="action-note form-spaced" role="note">The email {alert.contactEmail} belongs to {known.name} at this customer. {known.name} stays the contact, and the lead shows the name of the form.</p> : null}

      {isRegistration && lines.length ? <fieldset className="form-choice form-spaced">
        <legend>What does this registration bring?</legend>
        <label className="check-field"><input type="radio" name="target" value="new" checked={target === 'new'} onChange={() => setTarget('new')} required /> <span>A new request. The portal opens a lead.</span></label>
        <label className="check-field"><input type="radio" name="target" value="order" checked={target === 'order'} onChange={() => setTarget('order')} required /> <span>Names for an existing order of this customer.</span></label>
        {target === 'order' ? <label className="field"><span>Order</span><select name="order_line_id" value={line?.id ?? ''} onChange={(event) => setLine(event.currentTarget.value)} required><option value="">Choose the order</option>{lines.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label> : null}
      </fieldset> : <input type="hidden" name="target" value="new" />}

      <h3>Training</h3>
      <p className="form-help">In the form: <strong>{alert.trainingTitle || 'no training named'}</strong>{alert.mode ? ` · ${alert.mode}` : ''}{alert.startsOn ? ` · starts ${formatCalendarDay(alert.startsOn, LONG_DATE)}` : ''}{alert.source ? ` · came from ${alert.source}` : ''}</p>
      {target === 'order' ? <>
        <p className="form-help">The course and the dates come from the order.</p>
        {line?.startsOn && alert.startsOn && line.startsOn !== alert.startsOn ? <p className="td-warn" role="alert">The order starts on {formatCalendarDay(line.startsOn, LONG_DATE)}, the form asks for {formatCalendarDay(alert.startsOn, LONG_DATE)}. Save a new request when the customer wants another date.</p> : null}
      </> : <div className="field-grid field-grid-three">
        <label className="field"><span>Portal course</span><select name="course_id" value={courseId} onChange={(event) => { setCourseId(event.currentTarget.value); setSession(null) }} required>
          <option value="">Choose the course</option>
          {closest.length ? <optgroup label="Closest to the form">{closest.map((course) => <option key={course.id} value={course.id}>{course.label}</option>)}</optgroup> : null}
          <optgroup label={closest.length ? 'All other courses' : 'All courses'}>{others.map((course) => <option key={course.id} value={course.id}>{course.label}</option>)}</optgroup>
          <option value="none">Not in the catalogue</option>
        </select></label>
        <label className="field"><span>Classroom or onsite <small>the form does not tell them apart</small></span><select name="learning_type" value={learningType} onChange={(event) => { setLearningType(event.currentTarget.value); setSession(null) }} required>
          <option value="">Choose</option>{Object.entries(TYPE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        {isRegistration ? <>
          <label className="field"><span>Start date</span><input name="starts_on" type="date" value={startsOn} onChange={(event) => { setTypedStart(event.currentTarget.value); setSession(null) }} /></label>
          <label className="field field-wide"><span>Session</span><select name="session_id" value={sessionId} onChange={(event) => setSession(event.currentTarget.value)}><option value="">No session yet. Operations schedules it.</option>{sessions.map((session) => <option key={session.id} value={session.id}>{session.label}</option>)}</select></label>
        </> : <>
          <label className="field"><span>Number of participants</span><input name="participant_count" type="number" min={1} max={999} defaultValue={alert.participantCount ?? ''} /></label>
          <label className="field field-wide"><span>Preferred schedule</span><input name="preferred_schedule" defaultValue={alert.preferredSchedule} maxLength={300} /></label>
        </>}
      </div>}

      {isRegistration ? <>
        <h3>Participants ({rows.length})</h3>
        <p className="form-help">Certificates print these names. Correct the spelling and the order of first and last name here.</p>
        <div className="table-wrap"><table className="stack-table sheet-table names-table"><thead><tr><th scope="col">No.</th><th scope="col">Full name</th><th scope="col">Email</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead><tbody>{rows.map((row, index) => <tr key={row.key}>
          <td data-label="No.">{index + 1}</td>
          <td data-label="Full name"><input name="participant_name" aria-label={`Name of participant ${index + 1}`} defaultValue={row.name} maxLength={160} /></td>
          <td data-label="Email"><input name="participant_email" type="email" aria-label={`Email of participant ${index + 1}`} defaultValue={row.email} maxLength={254} /></td>
          <td className="cell-action"><button type="button" className="button button-quiet button-small" aria-label={`Remove participant ${index + 1}`} onClick={() => setRows(rows.filter((item) => item.key !== row.key))}>Remove</button></td>
        </tr>)}</tbody></table></div>
        <div className="row-actions form-spaced"><button type="button" className="button button-secondary button-small" onClick={() => setRows([...rows, { name: '', email: '', key: Math.max(-1, ...rows.map((row) => row.key)) + 1 }])}>Add a participant</button></div>
      </> : null}

      <h3>Food restrictions and other requests</h3>
      <div className="field-grid">
        <label className="field"><span>Food restrictions</span><textarea name="food_restrictions" rows={2} maxLength={2000} defaultValue={alert.foodRestrictions} /></label>
        <label className="field"><span>Other requests</span><textarea name="other_requests" rows={2} maxLength={2000} defaultValue={alert.otherRequests} /></label>
      </div>

      <h3>Billing details</h3>
      <p className="form-help">For Finance and the SAP customer number. Only the sales owner of this customer, the Sales Supervisor and an Administrator see the tax details. The customer page shows the address of a new customer to every role.</p>
      <BillingFields values={alert.billing} />
      {question?.billing ? <fieldset className="form-choice form-spaced">
        <legend>This customer has other billing details on record</legend>
        <ul className="plain-list">{question.billing.map(({ field, stored }) => <li key={field}>{BILLING_LABELS[field]}{stored ? <>: <strong>{field === 'tax_classification' ? TAX_LABELS[stored as TaxClassification] ?? stored : stored}</strong></> : null}</li>)}</ul>
        <label className="check-field"><input type="radio" name="billing_choice" value="keep" required /> <span>Keep these. The form adds what is missing, and nothing when it has another TIN.</span></label>
        <label className="check-field"><input type="radio" name="billing_choice" value="replace" required /> <span>Replace them with the details of this form.</span></label>
      </fieldset> : null}
      {colleague && target !== 'order' ? <fieldset className="form-choice form-spaced">
        <legend>Do these names belong to {colleague}?</legend>
        <p className="form-help">If they do, leave this page and forward the email to that person, who adds the names to the order.</p>
        <label className="check-field"><input type="checkbox" name="confirmed_new" value="yes" required /> <span>No, this is a new request.</span></label>
      </fieldset> : null}

      {target === 'order' ? null : <p className="action-note form-spaced" role="note">{preview.owner ? `This lead goes to ${preview.owner}, from the code in the form link.` : alert.repCode ? `No active sales account holds the code ${alert.repCode}${alert.repName ? ` (${alert.repName})` : ''}. The lead goes to the open queue.` : 'The form link had no sales code. The lead goes to the open queue.'}</p>}
      {answer}
      <div className="row-actions form-spaced"><Button type="submit" disabled={pending}>{pending ? 'Saving…' : target === 'order' ? 'Save the names with the order' : isRegistration ? 'Save registration' : 'Save proposal request'}</Button></div>
    </section>
  </form>
}
