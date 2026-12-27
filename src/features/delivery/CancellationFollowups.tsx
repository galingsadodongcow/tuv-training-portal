import Link from 'next/link'
import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { displayNumber } from '@/features/sales/rules'
import { resolveFollowupAction } from './actions'
import { FOLLOWUP_TEXT, type CancellationFollowup } from './followups'
import { displayParticipantNumber } from './rules'

const before = (status: string | null) => status === 'waitlisted' ? 'Was on the waitlist' : status === 'confirmed' ? 'Was confirmed' : 'Was registered'

/**
 * The people a cancelled session released, or who still waited for a seat when a session completed. Each one stays on record and gets one follow-up:
 * rebook, record that the customer declined, or mark that nothing is needed.
 * Orders, refunds and invoices are not touched here. Those stay with Sales and SAP.
 */
export function CancellationFollowups({ rows, sessionId, tab, canManage, completed = false, salesNames }: {
  rows: CancellationFollowup[]
  sessionId: string
  tab: string
  canManage: boolean
  completed?: boolean
  salesNames: Map<string, string>
}) {
  const open = rows.filter((row) => row.followup_status === 'open')
  const customers = new Set(rows.map((row) => row.customer_name ?? 'No customer on record'))
  const orders = new Map(rows.filter((row) => row.order_id).map((row) => [row.order_id as string, row]))
  return (
    <section className="workspace-section" aria-labelledby="cancel-followup-title" data-testid="cancellation-followups">
      <div className="section-heading"><div>
        <h2 id="cancel-followup-title">{completed ? 'Waitlist at completion and follow-up' : 'Released participants and follow-up'}</h2>
        <p>{completed ? 'The session completed without a seat for' : 'The cancellation released'} {rows.length} {rows.length === 1 ? 'person' : 'people'} from {customers.size} {customers.size === 1 ? 'customer' : 'customers'}. {open.length ? `${open.length} still ${open.length === 1 ? 'needs' : 'need'} a follow-up.` : 'Every follow-up is closed.'} The records, orders and prices stay as they were. No order was cancelled and no refund was made.</p>
      </div></div>
      {orders.size ? <p className="form-help">Orders to review with Sales: {[...orders.values()].map((row, index) => <span key={row.order_id}>{index ? ', ' : ''}<Link className="table-link" href={`/sales/orders/${row.order_id}`}>{displayNumber('ORD', row.order_number ?? 0)}</Link>{row.sales_owner_id && salesNames.get(row.sales_owner_id) ? ` (${salesNames.get(row.sales_owner_id)})` : ''}</span>)}.</p> : null}
      <div className="table-wrap"><table className="stack-table"><thead><tr><th scope="col">Participant</th><th scope="col">Customer</th><th scope="col">Order</th><th scope="col">Follow-up</th>{canManage ? <th scope="col">Action</th> : null}</tr></thead><tbody>
        {rows.map((row) => (
          <tr key={row.participant_id}>
            <td data-label="Participant"><span className="code">{displayParticipantNumber(row.participant_number)}</span><span className="cell-title">{row.full_name}</span><span className="cell-subtitle">{before(row.status_before_release)}</span></td>
            <td data-label="Customer">{row.customer_id ? <Link className="table-link" href={`/customers/${row.customer_id}`}>{row.customer_name}</Link> : 'No customer on record'}</td>
            <td data-label="Order">{row.order_id ? <Link className="table-link" href={`/sales/orders/${row.order_id}`}>{displayNumber('ORD', row.order_number ?? 0)}</Link> : 'No order'}</td>
            <td data-label="Follow-up"><span className={`workflow-status status-${row.followup_status === 'open' ? 'pending' : 'completed'}`}>{FOLLOWUP_TEXT[row.followup_status]}</span>{row.followup_note ? <span className="cell-subtitle">{row.followup_note}</span> : null}</td>
            {canManage ? <td data-label="Action" className="cell-action">{row.followup_status === 'open' ? (
              <ActionForm name={`followup-${row.participant_id}`} action={resolveFollowupAction} className="inline-form">
                <input type="hidden" name="session_id" value={sessionId} /><input type="hidden" name="tab" value={tab} /><input type="hidden" name="participant_id" value={row.participant_id} />
                <label className="field"><span className="sr-only">Outcome for {row.full_name}</span><select name="outcome" defaultValue="rebooked" aria-label={`Outcome for ${row.full_name}`}><option value="rebooked">Rebooked</option><option value="customer_declined">Customer declined</option><option value="not_required">No follow-up needed</option></select></label>
                <label className="field"><span className="sr-only">Note for {row.full_name}</span><input name="note" required minLength={5} maxLength={500} placeholder="What was agreed" aria-label={`Note for ${row.full_name}`} /></label>
                <SubmitButton className="button-secondary button-small">Close follow-up</SubmitButton>
              </ActionForm>
            ) : 'Closed'}</td> : null}
          </tr>
        ))}
      </tbody></table></div>
    </section>
  )
}
