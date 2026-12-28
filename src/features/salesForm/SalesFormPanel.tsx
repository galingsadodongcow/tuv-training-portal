import Link from 'next/link'
import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { formatCalendarDay } from '@/features/delivery/calendar'
import { formatMoment } from '@/features/delivery/rules'
import { LEARNING_TYPE_LABELS } from '@/features/training/types'
import { registerFormNamesAction } from './actions'
import { REQUEST_LABELS, type StoredFormRequest } from './types'

const names = (count: number) => `${count} ${count === 1 ? 'name' : 'names'}`

/** What the sales form brought: the request, the names and the remarks. On an order, Operations moves the names to the roster. */
export function SalesFormPanel({ requests, roster }: {
  requests: StoredFormRequest[]
  /** Given on the order page to a person who runs the roster. */
  roster?: { orderId: string; open: boolean; sessionOf: (request: StoredFormRequest) => { id: string; label: string } | null }
}) {
  return requests.map((request) => {
    const titleId = `sales-form-${request.id}`
    const waiting = request.participants.filter((person) => !person.participant_id).length
    const session = roster?.sessionOf(request) ?? null
    return <section className="workspace-section" aria-labelledby={titleId} key={request.id}>
      <div className="section-heading"><div><h2 id={titleId}>{request.order_line_id ? 'Names from the sales form' : `Sales form: ${REQUEST_LABELS[request.request_type].toLowerCase()}`}</h2><p>Checked by Sales on {formatMoment(request.created_at)}.</p></div></div>
      <dl className="detail-grid">
        <div><dt>Training in the form</dt><dd>{request.training_title}</dd></div>
        {request.order_line_id ? null : <>
          <div><dt>Type</dt><dd>{request.learning_type ? LEARNING_TYPE_LABELS[request.learning_type] : 'Not recorded'}</dd></div>
          {request.request_type === 'registration'
            ? <div><dt>Start date</dt><dd>{request.starts_on ? formatCalendarDay(request.starts_on, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Not recorded'}</dd></div>
            : <div><dt>Preferred schedule</dt><dd>{request.preferred_schedule ?? 'Not recorded'}</dd></div>}
          <div><dt>Participants</dt><dd>{request.participant_count ?? 'Not recorded'}</dd></div>
        </>}
        <div><dt>Received</dt><dd>{request.received_at ? formatMoment(request.received_at) : 'Not recorded'}</dd></div>
        <div><dt>Sales code in the link</dt><dd>{request.rep_code ? [request.rep_code, request.rep_name].filter(Boolean).join(' · ') : 'None'}</dd></div>
        {request.source ? <div><dt>Came from</dt><dd>{request.source}</dd></div> : null}
        {request.notes?.food_restrictions ? <div className="detail-wide"><dt>Food restrictions</dt><dd>{request.notes.food_restrictions}</dd></div> : null}
        {request.notes?.other_requests ? <div className="detail-wide"><dt>Other requests</dt><dd>{request.notes.other_requests}</dd></div> : null}
      </dl>
      {request.participants.length ? <div className="table-wrap form-spaced"><table className="stack-table"><thead><tr><th scope="col">No.</th><th scope="col">Participant</th><th scope="col">Email</th><th scope="col">Roster</th></tr></thead><tbody>{request.participants.map((person) => <tr key={person.position}>
        <td data-label="No.">{person.position}</td><td data-label="Participant" className="cell-strong">{person.full_name}</td><td data-label="Email">{person.email ?? '—'}</td><td data-label="Roster">{person.participant_id ? 'On the roster' : 'Not yet'}</td>
      </tr>)}</tbody></table></div> : request.request_type === 'registration' ? <p className="form-help form-spaced">{request.participant_count ? 'The sales owner, the Sales Supervisor, Operations and an Administrator see the names.' : 'No names yet.'}</p> : null}
      {roster && roster.open && waiting ? session ? <ActionForm name={`form-names-${request.id}`} action={registerFormNamesAction} className="form-spaced"><input type="hidden" name="request_id" value={request.id} /><input type="hidden" name="order_id" value={roster.orderId} />
        <SubmitButton pendingLabel="Adding…">Add {names(waiting)} to the roster</SubmitButton> <span className="form-help">Session {session.label}</span>
      </ActionForm> : <p className="action-note form-spaced" role="note">{names(waiting)} {waiting === 1 ? 'waits' : 'wait'}. Schedule the training first, then add them to the roster here.</p>
        : roster && !waiting && request.participants.length && session ? <p className="action-note form-spaced"><Link className="table-link" href={`/training/sessions/${session.id}`}>Open the roster of {session.label}</Link></p> : null}
    </section>
  })
}
