import { activeLists } from '@/features/marketing/settings'
import { getListValues } from '@/features/marketing/settingsQueries'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ActionForm } from '@/components/ui/ActionForm'
import { EmptyState } from '@/components/ui/EmptyState'
import { SortTable } from '@/components/ui/SortTable'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { currentManilaDate, formatCalendarDay, manilaDateKey } from '@/features/delivery/calendar'
import { displaySessionNumber } from '@/features/delivery/rules'
import { CampaignForm } from '@/features/marketing/CampaignForm'
import { CAMPAIGN_CHANNELS, CAMPAIGN_STATUS_CLASS, CAMPAIGN_STATUS_LABELS, campaignRatios, displayCampaignNumber, type CampaignResult, type Ratio } from '@/features/marketing/campaigns'
import { MarketingFrame, manilaTime } from '@/features/marketing/MarketingFrame'
import { saveCampaignScopeAction, saveTrackingLinkAction } from '@/features/marketing/opsActions'
import { getCampaign, getCampaignLeads, getMarketingPeople, getRequestPage, hasMarketingOps } from '@/features/marketing/opsQueries'
import { OPS_STATUS_CLASS, OPS_STATUS_LABELS } from '@/features/marketing/opsTypes'
import { displayRequestNumber } from '@/features/marketing/rules'
import { TrackingBuilder } from '@/features/marketing/TrackingBuilder'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageMarketingAs, canViewCampaigns, readsEveryOrder } from '@/lib/permissions'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { readListPage } from '@/lib/supabase/listPage'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Campaign' }

type Query = Partial<Record<'edit' | 'scope' | 'link' | 'message' | 'error', string>>

const day = (key: string | null) => key ? formatCalendarDay(key, { day: 'numeric', month: 'short', year: 'numeric' }) : ''
const amount = (value: number, currency: string) => `${currency} ${value.toLocaleString('en-PH', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`
const figure = (ratio: Ratio, format: (value: number) => string) => ratio.value === null ? <><span className="muted">Insufficient data</span><span className="cell-subtitle">{ratio.reason}</span></> : <>{format(ratio.value)}{ratio.reason ? <span className="cell-subtitle">{ratio.reason}</span> : null}</>

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const [{ id }, query, ops] = await Promise.all([params, searchParams, hasMarketingOps()])
  if (!ops || !canViewCampaigns(profile)) redirect('/marketing/campaigns')
  const detail = await getCampaign(id)
  if (!detail) return <MarketingFrame profile={profile} active="campaigns" ops title="Campaign" lead="" message={query.message} error={query.error}><section className="workspace-section"><p>This campaign is not on record, or the address is wrong.</p><p><Link className="button" href="/marketing/campaigns">Open the campaign directory</Link></p></section></MarketingFrame>
  const { campaign, courseIds, sessionIds, links } = detail
  const supabase = await createClient()
  const today = currentManilaDate()
  // The database works out the result of this campaign. The page reads the newest linked leads only.
  const [people, linked, figures, courses, sessions, requests] = await Promise.all([
    getMarketingPeople(), getCampaignLeads(campaign.id),
    readListPage<{ result: CampaignResult }, unknown>('campaign_list', { p_search: '', p_status: '', p_channel: '', p_owner: null, p_when: '', p_today: today, p_sort: 'starts', p_dir: 'desc', p_id: campaign.id }, 1, 1),
    fetchAll((from, to) => supabase.from('courses').select('id, code, title, is_active').order('title').order('id').range(from, to)),
    fetchAll((from, to) => supabase.from('sessions').select('id, session_number, course_id, starts_at, status, offering_type').eq('offering_type', 'public').order('starts_at').order('id').range(from, to)),
    getRequestPage({ campaignId: campaign.id }, { column: 'needed_by', ascending: true }, 1, 50),
  ])
  const mayManage = canManageMarketingAs(profile)
  const full = readsEveryOrder(profile)
  const notShown = <span className="muted">Not shown to your role</span>
  const path = `/marketing/campaigns/${campaign.id}`
  const names = new Map(people.map((person) => [person.id, person.full_name]))
  const courseList = (courses.data ?? []) as { id: string; code: string; title: string; is_active: boolean }[]
  const courseBy = new Map(courseList.map((course) => [course.id, course]))
  const sessionList = ((sessions.data ?? []) as { id: string; session_number: number; course_id: string; starts_at: string; status: string }[]).map((session) => ({ ...session, date: manilaDateKey(session.starts_at) }))
  const chosenCourses = new Set(courseIds)
  const chosenSessions = new Set(sessionIds)
  // Sessions to choose from: still to come and not cancelled, plus the ones already chosen.
  const sessionChoices = sessionList.filter((session) => chosenSessions.has(session.id) || (session.date >= today && session.status !== 'cancelled' && (chosenCourses.size === 0 || chosenCourses.has(session.course_id))))
  const result: CampaignResult = figures.page.rows[0]?.result ?? { campaignId: campaign.id, leads: 0, qualifiedLeads: 0, quotations: 0, orders: 0, convertedLeads: 0, bookingValue: {}, influencedLeads: 0, influencedOrders: 0 }
  const ratios = campaignRatios(campaign, result)
  const mine = linked.touches
  const leadBy = new Map(linked.leads.map((lead) => [lead.id, lead]))
  const booking = Object.entries(result.bookingValue).sort().map(([currency, value]) => amount(value, currency)).join(' + ')
  const hidden = (extra = '') => <><input type="hidden" name="return_to" value={`${path}${extra}`} /><input type="hidden" name="campaign_id" value={campaign.id} /></>

  return (
    <MarketingFrame profile={profile} active="campaigns" ops title={`${displayCampaignNumber(campaign.campaign_number)} · ${campaign.name}`} lead={`${campaign.code} · ${CAMPAIGN_CHANNELS[campaign.channel]}${campaign.objective ? ` · ${campaign.objective}` : ''}`} message={query.message} error={query.error}
      back={<p className="back-link"><Link href="/marketing/campaigns">Back to the campaign directory</Link></p>}
      actions={mayManage && query.edit !== '1' ? <Link className="button" href={`${path}?edit=1`}>Edit campaign</Link> : null}>
      {mayManage && query.edit === '1' ? <section className="workspace-section" aria-labelledby="edit-campaign"><div className="section-heading"><h2 id="edit-campaign">Edit campaign</h2><Link className="button button-quiet button-small" href={path}>Cancel</Link></div>
        <CampaignForm campaign={campaign} people={people} returnTo={`${path}?edit=1`} me={profile.id} lists={activeLists(await getListValues())} /></section> : null}

      <section className="workspace-section" aria-labelledby="campaign-facts">
        <div className="section-heading"><div><h2 id="campaign-facts">Campaign</h2><p>Created {manilaTime(campaign.created_at)}. Last change {manilaTime(campaign.updated_at)}{campaign.updated_by && names.has(campaign.updated_by) ? ` by ${names.get(campaign.updated_by)}` : ''}.</p></div></div>
        <dl className="detail-grid">
          <div><dt>Status</dt><dd><span className={`workflow-status status-${CAMPAIGN_STATUS_CLASS[campaign.status]}`}>{CAMPAIGN_STATUS_LABELS[campaign.status]}</span></dd></div>
          <div><dt>Owner</dt><dd>{campaign.owner_id ? names.get(campaign.owner_id) ?? 'Former Marketing owner' : <span className="cell-urgent">No owner</span>}</dd></div>
          <div><dt>Dates</dt><dd>{campaign.starts_on || campaign.ends_on ? `${day(campaign.starts_on) || 'No start'} to ${day(campaign.ends_on) || 'no end'}` : <span className="muted">No dates</span>}</dd></div>
          <div><dt>Budget and spend</dt><dd>{campaign.planned_budget === null ? <span className="muted">No budget</span> : amount(campaign.planned_budget, campaign.currency)} · {campaign.actual_spend === null ? <span className="muted">no spend on record</span> : `spent ${amount(campaign.actual_spend, campaign.currency)}`}</dd></div>
          {campaign.campaign_type || campaign.market || campaign.business_stream ? <div><dt>Type, market, business stream</dt><dd>{[campaign.campaign_type, campaign.market, campaign.business_stream].filter(Boolean).join(' · ')}</dd></div> : null}
          {campaign.target_audience ? <div><dt>Target audience</dt><dd>{campaign.target_audience}</dd></div> : null}
          {campaign.eloqua_ref || campaign.salesforce_ref || campaign.external_ref ? <div><dt>References</dt><dd>{[campaign.eloqua_ref ? `Eloqua ${campaign.eloqua_ref}` : '', campaign.salesforce_ref ? `Salesforce ${campaign.salesforce_ref}` : '', campaign.external_ref ?? ''].filter(Boolean).join(' · ')}</dd></div> : null}
          <div className="detail-wide"><dt>Tracking address</dt><dd>{campaign.tracking_url ? <code className="link-code">{campaign.tracking_url}</code> : <span className="muted">{campaign.landing_url ? 'The landing page is on record. Source, medium and campaign are missing.' : 'No landing page on record.'}</span>}</dd></div>
          {campaign.description ? <div className="detail-wide"><dt>Description</dt><dd className="preserve-lines">{campaign.description}</dd></div> : null}
          {campaign.remarks ? <div className="detail-wide"><dt>Remarks</dt><dd className="preserve-lines">{campaign.remarks}</dd></div> : null}
        </dl>
      </section>

      <section className="workspace-section" aria-labelledby="campaign-results">
        <div className="section-heading"><div><h2 id="campaign-results">Results</h2><p>Counted from leads whose first recorded campaign is this one. Booking value is committed order value, not revenue and not profit.{full ? '' : ' Order totals cover every order, without customer names. Your role reads only part of the quotations, so their count is not shown here.'}</p></div></div>
        <div className="table-wrap"><table className="stack-table"><thead><tr><th scope="col">Leads</th><th scope="col">Qualified</th><th scope="col">Quotations</th><th scope="col">Orders</th><th scope="col">Booking value</th><th scope="col">Lead-to-customer conversion</th><th scope="col">Orders per lead</th><th scope="col">Cost per lead</th><th scope="col">Cost per order</th><th scope="col">Booking value per spend</th></tr></thead>
          <tbody><tr><td data-label="Leads">{result.leads}</td><td data-label="Qualified">{result.qualifiedLeads}</td><td data-label="Quotations">{full ? <>{result.quotations}</> : notShown}</td><td data-label="Orders">{result.orders}</td><td data-label="Booking value">{booking || <span className="muted">None</span>}</td>
            <td data-label="Lead-to-customer conversion">{figure(ratios.conversion, (value) => `${Math.round(value * 100)}%`)}<span className="cell-subtitle">{result.convertedLeads} of {result.leads} leads with a committed order</span></td><td data-label="Orders per lead">{figure(ratios.ordersPerLead, (value) => value.toFixed(2))}</td><td data-label="Cost per lead">{figure(ratios.costPerLead, (value) => amount(value, campaign.currency))}</td>
            <td data-label="Cost per order">{figure(ratios.costPerOrder, (value) => amount(value, campaign.currency))}</td><td data-label="Booking value per spend">{figure(ratios.bookingReturn, (value) => `${value.toFixed(2)} to 1`)}</td></tr></tbody></table></div>
        <h3>Leads of this campaign</h3>
        {linked.total > mine.length ? <p className="muted">The {mine.length} newest of {linked.total} linked leads.</p> : null}
        {mine.length ? <SortTable name="campaign-leads" className="stack-table" columns={[{ label: 'Lead', sort: 'lead', kind: 'number' }, { label: 'Link', sort: 'link' }, { label: 'Lead status', sort: 'status' }, { label: 'Recorded', sort: 'recorded', kind: 'date' }, { label: 'Note' }]} usual="recorded.desc" rows={mine.map((touch) => { const lead = leadBy.get(touch.inquiry_id); return { id: touch.inquiry_id, sort: { lead: lead?.inquiry_number, link: touch.touch_type, status: lead?.status, recorded: touch.created_at }, row: (<tr>
          <td data-label="Lead">{lead ? <Link className="code table-link" href={`/leads/${lead.id}`}>INQ-{String(lead.inquiry_number).padStart(5, '0')}</Link> : <span className="muted">Not visible to your role</span>}</td>
          <td data-label="Link">{touch.touch_type === 'primary' ? 'First campaign of the lead' : 'Later contact'}</td><td data-label="Lead status">{lead?.status.replace(/_/g, ' ') ?? ''}</td>
          <td data-label="Recorded">{manilaTime(touch.created_at)}</td><td data-label="Note">{touch.note ?? <span className="muted">—</span>}</td></tr>) } })} />
          : <EmptyState>No lead is linked yet. Sales and Marketing record the campaign on the lead page.</EmptyState>}
      </section>

      <section className="workspace-section" aria-labelledby="campaign-scope">
        <div className="section-heading"><div><h2 id="campaign-scope">Courses and sessions</h2><p>What the campaign promotes. {courseIds.length} {courseIds.length === 1 ? 'course' : 'courses'} and {sessionIds.length} {sessionIds.length === 1 ? 'session' : 'sessions'}.</p></div>
          {mayManage ? <div className="row-actions"><Link className="button button-secondary button-small" href={`${path}?scope=courses`} scroll={false}>Choose courses</Link><Link className="button button-secondary button-small" href={`${path}?scope=sessions`} scroll={false}>Choose sessions</Link></div> : null}</div>
        {mayManage && (query.scope === 'courses' || query.scope === 'sessions') ? <div className="setup-form"><div className="section-heading"><h3>{query.scope === 'courses' ? 'Courses of the campaign' : 'Sessions of the campaign'}</h3><Link className="button button-quiet button-small" href={path}>Cancel</Link></div>
          <ActionForm name={`campaign-scope-${query.scope}`} action={saveCampaignScopeAction} className="workflow-form" aria-label={query.scope === 'courses' ? 'Courses of the campaign' : 'Sessions of the campaign'}>{hidden(`?scope=${query.scope}`)}<input type="hidden" name="scope" value={query.scope} />
            {query.scope === 'sessions' ? <p className="muted">Public sessions still to come{chosenCourses.size ? ', of the chosen courses' : ''}.</p> : null}
            <div className="check-list">{query.scope === 'courses'
              ? courseList.filter((course) => course.is_active || chosenCourses.has(course.id)).map((course) => <label key={course.id}><input type="checkbox" name="ids" value={course.id} defaultChecked={chosenCourses.has(course.id)} /><span>{course.code} · {course.title}</span></label>)
              : sessionChoices.map((session) => <label key={session.id}><input type="checkbox" name="ids" value={session.id} defaultChecked={chosenSessions.has(session.id)} /><span>{displaySessionNumber(session.session_number)} · {day(session.date)} · {courseBy.get(session.course_id)?.title ?? ''}</span></label>)}</div>
            <SubmitButton>Save {query.scope}</SubmitButton></ActionForm></div> : null}
        {courseIds.length ? <><h3>Courses</h3><ul className="plain-list">{courseIds.map((courseId) => <li key={courseId}>{courseBy.get(courseId)?.code} · {courseBy.get(courseId)?.title}</li>)}</ul></> : null}
        {sessionIds.length ? <><h3>Sessions</h3><ul className="plain-list">{sessionList.filter((session) => chosenSessions.has(session.id)).map((session) => <li key={session.id}><Link className="code table-link" href={`/training/sessions/${session.id}`}>{displaySessionNumber(session.session_number)}</Link> · {day(session.date)} · {courseBy.get(session.course_id)?.title}</li>)}</ul></> : null}
      </section>

      <section className="workspace-section" aria-labelledby="campaign-links">
        <div className="section-heading"><div><h2 id="campaign-links">Saved tracking addresses</h2><p>One address per message or placement. Saving records the address here. The portal publishes nothing.</p></div>
          {mayManage && query.link !== '1' ? <Link className="button button-secondary button-small" href={`${path}?link=1`} scroll={false}>New tracking address</Link> : null}</div>
        {mayManage && query.link === '1' ? <div className="setup-form"><div className="section-heading"><h3>New tracking address</h3><Link className="button button-quiet button-small" href={path}>Cancel</Link></div>
          <ActionForm name="campaign-link" action={saveTrackingLinkAction} className="workflow-form" aria-label="New tracking address">{hidden('?link=1')}
            <label className="field"><span>Label <small>where the address is used</small></span><input name="label" minLength={2} maxLength={120} required /></label>
            <TrackingBuilder base={campaign.landing_url ?? ''} initial={{ utm_source: campaign.utm_source ?? '', utm_medium: campaign.utm_medium ?? '', utm_campaign: campaign.utm_campaign ?? campaign.code.toLowerCase() }} />
            <SubmitButton>Save tracking address</SubmitButton></ActionForm></div> : null}
        {links.length ? <SortTable name="campaign-links" className="stack-table" columns={[{ label: 'Label', sort: 'label' }, { label: 'Address' }, { label: 'Saved', sort: 'saved', kind: 'date' }, ...(mayManage ? [{ label: 'Action' }] : [])]} rows={links.map((link) => ({ id: link.id, sort: { label: link.label, saved: link.created_at }, row: (<tr>
          <td data-label="Label">{link.label}</td><td data-label="Address"><code className="link-code">{link.url}</code></td><td data-label="Saved">{manilaTime(link.created_at)}</td>
          {mayManage ? <td data-label="Action"><ActionForm name={`campaign-link-${link.id}`} action={saveTrackingLinkAction} aria-label={`Remove ${link.label}`}>{hidden()}<input type="hidden" name="remove" value={link.id} /><SubmitButton className="button-secondary button-small">Remove</SubmitButton></ActionForm></td> : null}
        </tr>) }))} /> : <EmptyState>No tracking address is saved for this campaign.</EmptyState>}
      </section>

      <section className="workspace-section" aria-labelledby="campaign-requests">
        <div className="section-heading"><div><h2 id="campaign-requests">Marketing requests</h2><p>Requests that name this campaign.</p></div></div>
        {requests.rows.length ? <SortTable name="campaign-requests" className="stack-table" columns={[{ label: 'Request', sort: 'request', kind: 'date' }, { label: 'Due', sort: 'due', kind: 'due' }, { label: 'Status', sort: 'status' }]} rows={requests.rows.map((request) => ({ id: request.id, sort: { request: request.request_number, due: request.needed_by, status: OPS_STATUS_LABELS[request.status] }, row: (<tr>
          <td data-label="Request"><Link className="code table-link" href={`/marketing/requests/${request.id}`}>{displayRequestNumber(request.request_number)}</Link><span className="cell-title">{request.title}</span></td>
          <td data-label="Due">{day(request.needed_by)}</td><td data-label="Status"><span className={`workflow-status status-${OPS_STATUS_CLASS[request.status]}`}>{OPS_STATUS_LABELS[request.status]}</span></td></tr>) }))} />
          : <EmptyState>No request names this campaign.</EmptyState>}
      </section>
    </MarketingFrame>
  )
}
