import { formatCalendarDay } from '@/features/delivery/calendar'
import Link from 'next/link'
import { ActionForm } from '@/components/ui/ActionForm'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { ExportLink } from '@/components/ui/ExportLink'
import { OpenButton } from '@/features/records/OpenButton'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { listHref } from '@/lib/listState'
import { canAssignLeads, canManageLead, canTakeLeads, canViewSales } from '@/lib/permissions'
import type { Profile } from '@/types/auth'
import { leadRowAction } from './actions'
import { defaultOwnerView, LEAD_ORDERS, type LeadQuery } from './leadList'
import type { LeadListData, LeadRow } from './listQueries'
import { canReassignInquiry, displayNumber, isUnassignedLead, LEAD_CHANNELS } from './rules'

/**
 * The lead list of the Leads page and of the Pipeline tab: counts, search, filters, sorting,
 * paging, and the one next step of each lead. One form serves all rows.
 */
export function LeadList({ path, query, keep = {}, data, profile }: {
  path: string
  query: LeadQuery
  /** Values that stay in the address with every filter, such as the tab. */
  keep?: Record<string, string | undefined>
  /** One page of leads with its counts, as the database returned it for this view. */
  data: LeadListData
  profile: Profile
}) {
  const { page, counts, state, owner, salesProfiles } = data
  const search = query.q?.trim() ?? ''
  const usual = defaultOwnerView(profile)
  // The usual view of the role needs no owner in the address.
  const ownerParam = (view: string) => view === usual ? undefined : view
  const status = query.status ?? ''
  const mayTake = canTakeLeads(profile)
  const mayAssign = canAssignLeads(profile)
  const summary = [
    ...(mayTake ? [{ owner: 'desk', status: '', label: 'Mine and unassigned', value: counts.desk }] : []),
    ...(mayTake ? [{ owner: 'mine', status: '', label: 'Mine', value: counts.mine }] : []),
    { owner: 'unassigned', status: '', label: 'Unassigned', value: counts.unassigned },
    { owner: 'all', status: '', label: 'All open', value: counts.open },
    { owner: 'all', status: 'all', label: 'With won and lost', value: counts.all },
  ]
  const all = { ...keep, ...query }
  const returnTo = listHref(path, all)
  const sortProps = { path, query: all, state }
  // Where the lead came from, in one short line.
  const source = (row: LeadRow) => row.import_kind === 'order' ? 'Webshop order' : row.import_kind === 'enquiry' ? 'Online enquiry' : row.is_registration ? 'Sales form registration' : row.channel ? LEAD_CHANNELS[row.channel] : 'Lead'
  const filtered = Boolean(search || query.owner || query.status)

  return (
    <>
      <nav className="summary-line" aria-label="Lead counts">
        {summary.map((item) => {
          const active = owner === item.owner && status === item.status
          return <Link key={item.label} href={listHref(path, all, { owner: ownerParam(item.owner), status: item.status || undefined, page: undefined })} className={`summary-item${active ? ' summary-item-active' : ''}`} aria-current={active ? 'true' : undefined}><strong>{item.value}</strong> {item.label}</Link>
        })}
      </nav>
      <AutoFilters path={path} keep={keep} label="Find leads">
        <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Customer, contact, number, course" /></label>
        <label className="field"><span>Owner</span><select name="owner" defaultValue={ownerParam(owner) ?? ''}>
          {[...(mayTake ? [['desk', 'Mine and unassigned'], ['mine', 'Mine']] : []), ['unassigned', 'Unassigned'], ['all', 'All owners']].map(([key, label]) => <option key={key} value={ownerParam(key) ?? ''}>{label}</option>)}
          {salesProfiles.filter((item) => item.id !== profile.id).map((item) => <option key={item.id} value={item.id}>{item.full_name}</option>)}
        </select></label>
        <label className="field"><span>Status</span><select name="status" defaultValue={status}><option value="">Open</option><option value="overdue">Open, follow-up overdue</option><option value="new">New</option><option value="qualified">Qualified</option><option value="quoted">Quoted</option><option value="won">Won</option><option value="lost">Lost</option><option value="all">All, with won and lost</option></select></label>
        <SortSelect state={state} usual="lead.desc" choices={LEAD_ORDERS} />
        {filtered ? <Link className="button button-secondary" href={listHref(path, { ...keep, sort: query.sort, dir: query.dir })}>Reset</Link> : null}
        {canViewSales(profile.role) ? <ExportLink kind="leads" query={query} total={page.total} /> : null}
      </AutoFilters>
      {page.total === 0 ? <EmptyState>{counts.all === 0 ? 'No leads yet.' : 'No leads match this view.'}</EmptyState> : (
        <ActionForm name="lead-list" action={leadRowAction}>
          <input type="hidden" name="return_to" value={returnTo} />
          <div className="table-wrap"><table className="stack-table record-table" aria-label="Leads"><thead><tr>
            <th scope="col"><span className="sr-only">Show</span></th>
            <SortHeader {...sortProps} column="lead" kind="date">Lead</SortHeader>
            <SortHeader {...sortProps} column="customer">Customer and requirement</SortHeader>
            <SortHeader {...sortProps} column="owner">Sales owner</SortHeader>
            <SortHeader {...sortProps} column="follow_up" kind="due" className="col-extra">Follow-up</SortHeader>
            <SortHeader {...sortProps} column="status">Status</SortHeader>
            <th scope="col" className="col-extra">Next step</th>
          </tr></thead><tbody>{page.rows.map((inquiry) => {
            const number = displayNumber('INQ', inquiry.inquiry_number)
            const quotation = inquiry.quotation_id && inquiry.quotation_number !== null ? { id: inquiry.quotation_id, quotation_number: inquiry.quotation_number } : null
            const unassigned = isUnassignedLead(inquiry)
            const canWork = inquiry.owner_id !== null && canManageLead(profile, inquiry.owner_id)
            const isOrder = inquiry.import_kind === 'order'
            // A webshop order and a registration name the course and the people, so they need no Qualify step.
            const needsQualify = !isOrder && !inquiry.is_registration
            const summaryText = inquiry.requirement_summary.length > 140 ? `${inquiry.requirement_summary.slice(0, 140)}…` : inquiry.requirement_summary
            const interest = `${inquiry.course_id ? inquiry.course_label : isOrder ? 'Webshop order' : 'Course to confirm'}${inquiry.participant_estimate ? ` · ${inquiry.participant_estimate} pax` : ''}`
            // One step per lead: an owner first, then qualify, then the quotation.
            let step: React.ReactNode = null
            if (unassigned && mayAssign && canReassignInquiry(inquiry)) {
              step = <span className="row-actions"><select name={`owner_${inquiry.id}`} aria-label={`Sales owner for ${number}`} defaultValue=""><option value="">Choose owner</option>{salesProfiles.map((item) => <option key={item.id} value={item.id}>{item.full_name}</option>)}</select><SubmitButton name="do" value={`assign:${inquiry.id}`} className="button-secondary button-small" aria-label={`Assign ${number}`}>Assign</SubmitButton>{mayTake ? <SubmitButton name="do" value={`take:${inquiry.id}`} className="button-quiet button-small" aria-label={`Take this lead, ${number}`}>Take</SubmitButton> : null}</span>
            } else if (unassigned && mayTake) {
              step = <SubmitButton name="do" value={`take:${inquiry.id}`} className="button-secondary button-small" aria-label={`Take this lead, ${number}`}>Take this lead</SubmitButton>
            } else if (canWork && inquiry.status === 'new' && needsQualify) {
              step = <SubmitButton name="do" value={`qualify:${inquiry.id}`} className="button-secondary button-small" aria-label={`Qualify ${number}`}>Qualify</SubmitButton>
            } else if (canWork && !quotation && (inquiry.status === 'qualified' || (inquiry.status === 'new' && !needsQualify))) {
              step = <SubmitButton name="do" value={`quote:${inquiry.id}`} className="button-secondary button-small" aria-label={`Create quote for ${number}`}>Create quote</SubmitButton>
            } else if (quotation) {
              step = <Link className="table-link" href={`/sales/quotes/${quotation.id}`}>Open {displayNumber('Q', quotation.quotation_number)}</Link>
            }
            return <tr key={inquiry.id} data-open={`lead:${inquiry.id}`}>
              <td className="cell-open"><OpenButton open={`lead:${inquiry.id}`} label={number} /></td>
              <td data-label="Lead" className="cell-nowrap"><Link className="code table-link" href={`/leads/${inquiry.id}`}>{number}</Link><span className="cell-subtitle">{source(inquiry)}</span></td>
              <td data-label="Customer"><Link className="cell-title table-link" href={`/customers/${inquiry.customer_id}`}>{inquiry.customer_name}</Link><span className="cell-subtitle cell-clip" title={inquiry.requirement_summary}>{interest} · {summaryText}</span></td>
              <td data-label="Sales owner" className="cell-nowrap">{inquiry.owner_id ? inquiry.owner_name ?? 'Former sales member' : <span className="workflow-status status-pending">Unassigned</span>}</td>
              <td data-label="Follow-up" className="col-extra">{inquiry.follow_up_on ? formatCalendarDay(inquiry.follow_up_on, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}{inquiry.next_action ? <span className="cell-subtitle">{inquiry.next_action}</span> : null}</td>
              <td data-label="Status"><span className={`workflow-status status-${inquiry.status}`}>{inquiry.status}</span></td>
              <td data-label="Next step" className="col-extra">{step ?? <span className="muted">—</span>}</td>
            </tr>
          })}</tbody></table></div>
        </ActionForm>
      )}
      <Pager path={path} query={all} page={page} noun="leads" />
    </>
  )
}
