import Link from 'next/link'
import { ActionForm } from '@/components/ui/ActionForm'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { listHref, pageRows, readListState, sortRows } from '@/lib/listState'
import { canAssignLeads, canManageLead, canTakeLeads } from '@/lib/permissions'
import type { Profile } from '@/types/auth'
import { leadRowAction } from './actions'
import { LEAD_COLUMNS, LEAD_PAGE_SIZE, defaultOwnerView, matchesOwner, matchesSearch, matchesStatus, ownerView, type LeadQuery } from './leadList'
import { canReassignInquiry, displayNumber, isUnassignedLead, LEAD_CHANNELS } from './rules'
import type { CommercialWorkspace } from './types'

/**
 * The lead list of the Leads page and of the Pipeline tab: counts, search, filters, sorting,
 * paging, and the one next step of each lead. One form serves all rows.
 */
export function LeadList({ path, query, keep = {}, workspace, imports, profile }: {
  path: string
  query: LeadQuery
  /** Values that stay in the address with every filter, such as the tab. */
  keep?: Record<string, string | undefined>
  workspace: CommercialWorkspace
  imports: Map<string, string>
  profile: Profile
}) {
  const customerName = new Map(workspace.customers.map((item) => [item.id, item.name]))
  const contactName = new Map(workspace.contacts.map((item) => [item.id, item.full_name]))
  const courseName = new Map(workspace.courses.map((item) => [item.id, `${item.code} · ${item.title}`]))
  const profileName = new Map(workspace.profiles.map((item) => [item.id, item.full_name]))
  const salesProfiles = workspace.profiles.filter((item) => item.role === 'sales')
  const quotationOf = new Map(workspace.quotations.map((item) => [item.inquiry_id, item]))
  const state = readListState(query, LEAD_COLUMNS, { sort: 'lead', dir: 'desc' })
  const search = query.q?.trim() ?? ''
  const owner = ownerView(query, profile)
  const usual = defaultOwnerView(profile)
  // The usual view of the role needs no owner in the address.
  const ownerParam = (view: string) => view === usual ? undefined : view
  const status = query.status ?? ''
  const mayTake = canTakeLeads(profile)
  const mayAssign = canAssignLeads(profile)

  const inSearch = workspace.inquiries.filter((item) => matchesSearch(item, search, {
    customer: customerName.get(item.customer_id), contact: item.contact_id ? contactName.get(item.contact_id) : undefined, course: item.course_id ? courseName.get(item.course_id) : undefined,
  }))
  const matching = inSearch.filter((item) => matchesOwner(item, owner, profile) && matchesStatus(item, status))
  const sorted = sortRows(matching, (item) => {
    if (state.sort === 'customer') return customerName.get(item.customer_id)
    if (state.sort === 'owner') return item.owner_id ? profileName.get(item.owner_id) : null
    if (state.sort === 'follow_up') return item.follow_up_on
    if (state.sort === 'status') return item.status
    return item.inquiry_number
  }, state.dir)
  const page = pageRows(sorted, state.page, LEAD_PAGE_SIZE)

  const open = workspace.inquiries.filter((item) => matchesStatus(item, ''))
  const summary = [
    ...(mayTake ? [{ owner: 'desk', status: '', label: 'Mine and unassigned', value: open.filter((item) => matchesOwner(item, 'desk', profile)).length }] : []),
    ...(mayTake ? [{ owner: 'mine', status: '', label: 'Mine', value: open.filter((item) => item.owner_id === profile.id).length }] : []),
    { owner: 'unassigned', status: '', label: 'Unassigned', value: open.filter(isUnassignedLead).length },
    { owner: 'all', status: '', label: 'All open', value: open.length },
    { owner: 'all', status: 'all', label: 'With won and lost', value: workspace.inquiries.length },
  ]
  const all = { ...keep, ...query }
  const returnTo = listHref(path, all)
  const sortProps = { path, query: all, state }
  const kind = (id: string) => imports.get(id) === 'order' ? 'Webshop order' : imports.get(id) === 'enquiry' ? 'Online enquiry' : 'Lead'
  const filtered = Boolean(search || query.owner || query.status)

  return (
    <>
      <nav className="summary-line" aria-label="Lead counts">
        {summary.map((item) => {
          const active = owner === item.owner && status === item.status
          return <Link key={item.label} href={listHref(path, all, { owner: ownerParam(item.owner), status: item.status || undefined, page: undefined })} className={`summary-item${active ? ' summary-item-active' : ''}`} aria-current={active ? 'true' : undefined}><strong>{item.value}</strong> {item.label}</Link>
        })}
      </nav>
      <AutoFilters path={path} keep={{ ...keep, sort: query.sort, dir: query.dir }} label="Find leads">
        <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Customer, contact, number, course" /></label>
        <label className="field"><span>Owner</span><select name="owner" defaultValue={ownerParam(owner) ?? ''}>
          {[...(mayTake ? [['desk', 'Mine and unassigned'], ['mine', 'Mine']] : []), ['unassigned', 'Unassigned'], ['all', 'All owners']].map(([key, label]) => <option key={key} value={ownerParam(key) ?? ''}>{label}</option>)}
          {salesProfiles.filter((item) => item.id !== profile.id).map((item) => <option key={item.id} value={item.id}>{item.full_name}</option>)}
        </select></label>
        <label className="field"><span>Status</span><select name="status" defaultValue={status}><option value="">Open</option><option value="new">New</option><option value="qualified">Qualified</option><option value="quoted">Quoted</option><option value="won">Won</option><option value="lost">Lost</option><option value="all">All, with won and lost</option></select></label>
        {filtered ? <Link className="button button-secondary" href={listHref(path, { ...keep, sort: query.sort, dir: query.dir })}>Reset</Link> : null}
      </AutoFilters>
      {page.total === 0 ? <EmptyState>{workspace.inquiries.length === 0 ? 'No leads yet.' : 'No leads match this view.'}</EmptyState> : (
        <ActionForm name="lead-list" action={leadRowAction}>
          <input type="hidden" name="return_to" value={returnTo} />
          <div className="table-wrap"><table className="stack-table"><thead><tr>
            <SortHeader {...sortProps} column="lead">Lead</SortHeader>
            <SortHeader {...sortProps} column="customer">Customer and requirement</SortHeader>
            <SortHeader {...sortProps} column="owner">Sales owner</SortHeader>
            <SortHeader {...sortProps} column="follow_up">Follow-up</SortHeader>
            <SortHeader {...sortProps} column="status">Status</SortHeader>
            <th scope="col">Next step</th>
          </tr></thead><tbody>{page.rows.map((inquiry) => {
            const number = displayNumber('INQ', inquiry.inquiry_number)
            const quotation = quotationOf.get(inquiry.id)
            const unassigned = isUnassignedLead(inquiry)
            const canWork = inquiry.owner_id !== null && canManageLead(profile, inquiry.owner_id)
            const isOrder = imports.get(inquiry.id) === 'order'
            const summaryText = inquiry.requirement_summary.length > 140 ? `${inquiry.requirement_summary.slice(0, 140)}…` : inquiry.requirement_summary
            const interest = `${inquiry.course_id ? courseName.get(inquiry.course_id) : isOrder ? 'Webshop order' : 'Course to confirm'}${inquiry.participant_estimate ? ` · ${inquiry.participant_estimate} pax` : ''}`
            // One step per lead: an owner first, then qualify, then the quotation.
            let step: React.ReactNode = null
            if (unassigned && mayAssign && canReassignInquiry(inquiry)) {
              step = <span className="row-actions"><select name={`owner_${inquiry.id}`} aria-label={`Sales owner for ${number}`} defaultValue=""><option value="">Choose owner</option>{salesProfiles.map((item) => <option key={item.id} value={item.id}>{item.full_name}</option>)}</select><SubmitButton name="do" value={`assign:${inquiry.id}`} className="button-small" aria-label={`Assign ${number}`}>Assign</SubmitButton>{mayTake ? <SubmitButton name="do" value={`take:${inquiry.id}`} className="button-quiet button-small" aria-label={`Take ${number}`}>Take</SubmitButton> : null}</span>
            } else if (unassigned && mayTake) {
              step = <SubmitButton name="do" value={`take:${inquiry.id}`} className="button-small" aria-label={`Take ${number}`}>Take this lead</SubmitButton>
            } else if (canWork && inquiry.status === 'new' && !isOrder) {
              step = <SubmitButton name="do" value={`qualify:${inquiry.id}`} className="button-small" aria-label={`Qualify ${number}`}>Qualify</SubmitButton>
            } else if (canWork && !quotation && (inquiry.status === 'qualified' || (inquiry.status === 'new' && isOrder))) {
              step = <SubmitButton name="do" value={`quote:${inquiry.id}`} className="button-small" aria-label={`Create quote for ${number}`}>Create quote</SubmitButton>
            } else if (quotation) {
              step = <Link className="table-link" href={`/sales/quotes/${quotation.id}`}>Open {displayNumber('Q', quotation.quotation_number)}</Link>
            }
            return <tr key={inquiry.id}>
              <td data-label="Lead"><Link className="code table-link" href={`/leads/${inquiry.id}`}>{number}</Link><span className="cell-subtitle">{kind(inquiry.id)}{inquiry.channel ? ` · ${LEAD_CHANNELS[inquiry.channel]}` : ''}</span></td>
              <td data-label="Customer"><Link className="cell-title table-link" href={`/customers/${inquiry.customer_id}`}>{customerName.get(inquiry.customer_id)}</Link><span className="cell-subtitle cell-clip" title={inquiry.requirement_summary}>{interest} · {summaryText}</span></td>
              <td data-label="Sales owner">{inquiry.owner_id ? profileName.get(inquiry.owner_id) ?? 'Former sales member' : 'Unassigned'}</td>
              <td data-label="Follow-up">{inquiry.follow_up_on ?? '—'}{inquiry.next_action ? <span className="cell-subtitle">{inquiry.next_action}</span> : null}</td>
              <td data-label="Status"><span className={`workflow-status status-${inquiry.status}`}>{inquiry.status}</span></td>
              <td data-label="Next step">{step ?? <span className="muted">—</span>}</td>
            </tr>
          })}</tbody></table></div>
        </ActionForm>
      )}
      <Pager path={path} query={all} page={page} noun="leads" />
    </>
  )
}
