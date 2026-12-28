import { activeLists } from '@/features/marketing/settings'
import { getListValues } from '@/features/marketing/settingsQueries'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { currentManilaDate, formatCalendarDay } from '@/features/delivery/calendar'
import { CampaignForm } from '@/features/marketing/CampaignForm'
import { CAMPAIGN_CHANNELS, CAMPAIGN_STATUSES, CAMPAIGN_STATUS_CLASS, CAMPAIGN_STATUS_LABELS, campaignRatios, displayCampaignNumber, type Campaign, type CampaignResult, type CampaignStatus, type Ratio } from '@/features/marketing/campaigns'
import { MarketingFrame } from '@/features/marketing/MarketingFrame'
import { PendingDatabase } from '@/features/marketing/MarketingNav'
import { getMarketingPeople, hasMarketingOps } from '@/features/marketing/opsQueries'
import { TrackingBuilder } from '@/features/marketing/TrackingBuilder'
import { KPIS } from '@/features/reporting/kpis'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, readListState } from '@/lib/listState'
import { readListPage } from '@/lib/supabase/listPage'
import { canManageMarketingAs, canViewCampaigns, readsEveryOrder } from '@/lib/permissions'

export const metadata = { title: 'Campaigns' }

const PATH = '/marketing/campaigns'
const VIEWS = ['directory', 'performance', 'tracking'] as const
type View = (typeof VIEWS)[number]
const WHEN = { running: 'Running today', upcoming: 'Starts later', ended: 'Ended' } as const
const COLUMNS = ['campaign', 'channel', 'starts', 'status', 'budget', 'leads', 'orders'] as const
const ORDERS = [['starts.desc', 'Latest start first'], ['starts.asc', 'Earliest start first'], ['orders.desc', 'Most orders first'], ['leads.desc', 'Most leads first'], ['budget.desc', 'Highest budget first'], ['campaign.asc', 'Name, A to Z']] as const

type Query = Partial<Record<'view' | 'q' | 'status' | 'channel' | 'owner' | 'when' | 'sort' | 'dir' | 'page' | 'new' | 'message' | 'error', string>>

const day = (key: string | null) => key ? formatCalendarDay(key, { day: 'numeric', month: 'short', year: 'numeric' }) : ''
const amount = (value: number, currency: string) => `${currency} ${value.toLocaleString('en-PH', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`
const values = (record: Record<string, number>) => Object.keys(record).length ? Object.entries(record).sort().map(([currency, value]) => amount(value, currency)).join(' + ') : null
const dates = (campaign: Campaign) => campaign.starts_on || campaign.ends_on ? `${day(campaign.starts_on) || 'No start'} to ${day(campaign.ends_on) || 'no end'}` : null

function when(campaign: Campaign, today: string): keyof typeof WHEN | null {
  if (!campaign.starts_on && !campaign.ends_on) return null
  if (campaign.ends_on && campaign.ends_on < today) return 'ended'
  if (campaign.starts_on && campaign.starts_on > today) return 'upcoming'
  return 'running'
}

function RatioCell({ ratio, format }: { ratio: Ratio; format: (value: number) => string }) {
  return ratio.value === null ? <><span className="muted">Insufficient data</span><span className="cell-subtitle">{ratio.reason}</span></> : <>{format(ratio.value)}{ratio.reason ? <span className="cell-subtitle">{ratio.reason}</span> : null}</>
}

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const [query, ops] = await Promise.all([searchParams, hasMarketingOps()])
  const mayManage = canManageMarketingAs(profile)
  const mayView = canViewCampaigns(profile)
  const view: View = VIEWS.includes(query.view as View) ? query.view as View : 'directory'
  const active = view === 'directory' ? 'campaigns' as const : view
  const tracking = <section className="workspace-section" aria-labelledby="tracking-title">
    <div className="section-heading"><div><h2 id="tracking-title">Tracking address</h2><p>Builds one address with the tracking values. The portal publishes nothing. Copy the address into the channel yourself.</p></div></div>
    <TrackingBuilder />
  </section>

  if (!ops || !mayView) {
    return <MarketingFrame profile={profile} active={active} ops={ops} title="Campaigns" lead="Campaign records, their leads and their commercial results." message={query.message} error={query.error}>
      {!ops ? <PendingDatabase what="Campaign records, the link between a lead and a campaign, and campaign results need new tables." />
        : <section className="workspace-section"><p>Campaign records hold budgets. Marketing, management and audit open them. Sales records a campaign on a lead from the lead page.</p></section>}
      {mayManage || !ops ? tracking : null}
    </MarketingFrame>
  }

  const today = currentManilaDate()
  // Order totals come complete from the database for everyone who opens campaigns, without a customer name.
  // The count of quotations is shown only to a person who reads all of them. Anybody else would read a wrong zero.
  const full = readsEveryOrder(profile)
  const notShown = <span className="muted">Not shown to your role</span>
  const orderNote = full ? null : <p className="muted">Order totals cover every order, without customer names. Your role reads only part of the quotations, so their count is not shown here.</p>
  const people = await getMarketingPeople()
  const names = new Map(people.map((person) => [person.id, person.full_name]))
  const status = CAMPAIGN_STATUSES.includes(query.status as CampaignStatus) ? query.status as CampaignStatus : query.status === 'open' ? 'open' : ''
  const channel = query.channel && query.channel in CAMPAIGN_CHANNELS ? query.channel : ''
  const owner = people.some((person) => person.id === query.owner) ? query.owner as string : ''
  const timing = query.when && query.when in WHEN ? query.when as keyof typeof WHEN : ''
  const needle = (query.q ?? '').trim()
  const state = readListState(query, COLUMNS, { sort: 'starts', dir: 'desc' })
  // The database filters, sorts, counts and works out the result of each campaign. This page holds one page of campaigns.
  const list = await readListPage<Campaign & { result: CampaignResult }, Record<'all' | 'active' | 'draft' | 'running' | 'upcoming', number>>('campaign_list',
    { p_search: needle, p_status: status, p_channel: channel, p_owner: owner || null, p_when: timing, p_today: today, p_sort: state.sort, p_dir: state.dir }, state.page)
  const { page, counts } = list
  const report = { unattributed: list.raw.unattributed as CampaignResult, totalOrders: Number(list.raw.total_orders ?? 0) }
  const result = (campaign: { result: CampaignResult }) => campaign.result
  const place: Query = { view: view === 'directory' ? undefined : view, q: query.q, status: query.status, channel: channel || undefined, owner: owner || undefined, when: timing || undefined, sort: query.sort, dir: query.dir, page: query.page }
  const sortProps = { path: PATH, query: place, state }
  const filtered = Boolean(needle || status || channel || owner || timing)
  const item = (label: string, value: number, changes: Query) => <Link key={label} href={listHref(PATH, { view: view === 'directory' ? undefined : view, ...changes, sort: query.sort, dir: query.dir })} className={`summary-item${value === 0 ? ' summary-item-empty' : ''}`} scroll={false}><strong>{value}</strong> {label}</Link>
  const nameCell = (campaign: Campaign) => <><Link className="code table-link" href={`${PATH}/${campaign.id}`}>{displayCampaignNumber(campaign.campaign_number)}</Link><span className="cell-title">{campaign.name}</span><span className="cell-subtitle">{campaign.code} · {CAMPAIGN_CHANNELS[campaign.channel]}</span></>
  const filters = <AutoFilters path={PATH} keep={{ view: view === 'directory' ? undefined : view }} label="Find campaigns">
    <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Number, code, name, reference" /></label>
    <label className="field"><span>Status</span><select name="status" defaultValue={status}><option value="">All</option><option value="open">Not closed</option>{CAMPAIGN_STATUSES.map((key) => <option key={key} value={key}>{CAMPAIGN_STATUS_LABELS[key]}</option>)}</select></label>
    <label className="field"><span>Channel</span><select name="channel" defaultValue={channel}><option value="">All</option>{Object.entries(CAMPAIGN_CHANNELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    <label className="field"><span>Owner</span><select name="owner" defaultValue={owner}><option value="">Anyone</option>{people.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}</select></label>
    <label className="field"><span>Dates</span><select name="when" defaultValue={timing}><option value="">Any</option>{Object.entries(WHEN).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    <SortSelect state={state} usual="starts.desc" choices={ORDERS} />
    {filtered ? <Link className="button button-secondary" href={listHref(PATH, { view: view === 'directory' ? undefined : view })}>Reset</Link> : null}
  </AutoFilters>
  const empty = <EmptyState>{counts.all === 0 ? 'No campaign is on record yet.' : 'No campaign matches this view.'}</EmptyState>

  return (
    <MarketingFrame profile={profile} active={active} ops title="Campaigns" lead="One record per campaign, with its owner, dates, budget and tracking values, and the leads and orders linked to it." message={query.message} error={query.error}
      actions={mayManage && query.new !== '1' ? <Link className="button" href={listHref(PATH, { new: '1' })}>New campaign</Link> : null}>
      {mayManage && query.new === '1' ? <section className="workspace-section" aria-labelledby="new-campaign"><div className="section-heading"><h2 id="new-campaign">New campaign</h2><Link className="button button-quiet button-small" href={PATH}>Cancel</Link></div>
        <CampaignForm people={people} returnTo={listHref(PATH, { new: '1' })} me={profile.id} lists={activeLists(await getListValues())} /></section> : null}

      {view === 'tracking' ? tracking : null}

      {view === 'directory' ? <section className="workspace-section" aria-labelledby="directory-title">
        <div className="section-heading"><div><h2 id="directory-title">Campaign directory</h2><p>Leads and orders come from the campaign recorded on each lead. A lead without a campaign counts as unattributed.</p></div></div>
        <nav className="summary-line" aria-label="Campaign counts">
          {item(counts.all === 1 ? 'campaign' : 'campaigns', counts.all, {})}
          {item('active', counts.active, { status: 'active' })}
          {item('running today', counts.running, { when: 'running', status: 'open' })}
          {item('starting later', counts.upcoming, { when: 'upcoming', status: 'open' })}
          {item('in draft', counts.draft, { status: 'draft' })}
        </nav>
        {filters}
        {page.total === 0 ? empty : <div className="table-wrap"><table className="stack-table marketing-table"><thead><tr>
          <SortHeader {...sortProps} column="campaign">Campaign</SortHeader><th scope="col">Owner</th><SortHeader {...sortProps} column="starts" kind="date">Dates</SortHeader><SortHeader {...sortProps} column="status">Status</SortHeader>
          <SortHeader {...sortProps} column="budget" kind="number">Budget and spend</SortHeader><SortHeader {...sortProps} column="leads" kind="number">Leads</SortHeader><SortHeader {...sortProps} column="orders" kind="number">Orders</SortHeader>
        </tr></thead><tbody>{page.rows.map((campaign) => <tr key={campaign.id}>
          <td data-label="Campaign">{nameCell(campaign)}</td>
          <td data-label="Owner">{campaign.owner_id ? names.get(campaign.owner_id) ?? 'Former Marketing owner' : <span className="cell-urgent">No owner</span>}</td>
          <td data-label="Dates">{dates(campaign) ?? <span className="muted">No dates</span>}{when(campaign, today) ? <span className="cell-subtitle">{WHEN[when(campaign, today) as keyof typeof WHEN]}</span> : null}</td>
          <td data-label="Status"><span className={`workflow-status status-${CAMPAIGN_STATUS_CLASS[campaign.status]}`}>{CAMPAIGN_STATUS_LABELS[campaign.status]}</span></td>
          <td data-label="Budget and spend">{campaign.planned_budget === null ? <span className="muted">No budget</span> : amount(campaign.planned_budget, campaign.currency)}<span className="cell-subtitle">{campaign.actual_spend === null ? 'No spend on record' : `Spent ${amount(campaign.actual_spend, campaign.currency)}`}</span></td>
          <td data-label="Leads">{result(campaign).leads}</td>
          <td data-label="Orders">{result(campaign).orders}{values(result(campaign).bookingValue) ? <span className="cell-subtitle">{values(result(campaign).bookingValue)}</span> : null}</td>
        </tr>)}</tbody></table></div>}
        <Pager path={PATH} query={place} page={page} noun="campaigns" />
      </section> : null}

      {view === 'performance' ? <section className="workspace-section" aria-labelledby="performance-title">
        <div className="section-heading"><div><h2 id="performance-title">Campaign performance</h2>
          <p>Each committed order counts once, under the first campaign recorded on its lead. Booking value is the committed order value. It is not revenue and not profit.</p></div></div>
        {orderNote}
        <nav className="summary-line" aria-label="Attribution">
          <span className="summary-item"><strong>{report.totalOrders}</strong> committed {report.totalOrders === 1 ? 'order' : 'orders'}</span>
          <span className="summary-item"><strong>{report.totalOrders - report.unattributed.orders}</strong> linked to a campaign</span>
          <span className="summary-item"><strong>{report.unattributed.orders}</strong> unattributed</span>
          <span className="summary-item"><strong>{report.unattributed.leads}</strong> {report.unattributed.leads === 1 ? 'lead' : 'leads'} without a campaign</span>
        </nav>
        {filters}
        {page.total === 0 ? empty : <div className="table-wrap"><table className="stack-table marketing-table"><thead><tr>
          <SortHeader {...sortProps} column="campaign">Campaign</SortHeader><SortHeader {...sortProps} column="leads" kind="number">Leads</SortHeader><th scope="col">Qualified</th><th scope="col">Quotations</th><SortHeader {...sortProps} column="orders" kind="number">Orders</SortHeader>
          <th scope="col">Booking value</th><th scope="col">Lead-to-customer conversion</th><th scope="col">Orders per lead</th><th scope="col">Cost per lead</th><th scope="col">Cost per order</th><th scope="col">Booking value per spend</th>
        </tr></thead><tbody>{page.rows.map((campaign) => { const row = result(campaign); const ratios = campaignRatios(campaign, row); return <tr key={campaign.id}>
          <td data-label="Campaign">{nameCell(campaign)}</td>
          <td data-label="Leads">{row.leads}{row.influencedLeads ? <span className="cell-subtitle">also reached {row.influencedLeads} of another campaign</span> : null}</td>
          <td data-label="Qualified">{row.qualifiedLeads}</td><td data-label="Quotations">{full ? <>{row.quotations}</> : notShown}</td>
          <td data-label="Orders">{row.orders}{row.influencedOrders ? <span className="cell-subtitle">influenced {row.influencedOrders} more, not counted</span> : null}</td>
          <td data-label="Booking value">{values(row.bookingValue) ?? <span className="muted">None</span>}</td>
          <td data-label="Lead-to-customer conversion"><RatioCell ratio={ratios.conversion} format={(value) => `${Math.round(value * 100)}%`} /></td>
          <td data-label="Orders per lead"><RatioCell ratio={ratios.ordersPerLead} format={(value) => value.toFixed(2)} /></td>
          <td data-label="Cost per lead"><RatioCell ratio={ratios.costPerLead} format={(value) => amount(value, campaign.currency)} /></td>
          <td data-label="Cost per order"><RatioCell ratio={ratios.costPerOrder} format={(value) => amount(value, campaign.currency)} /></td>
          <td data-label="Booking value per spend"><RatioCell ratio={ratios.bookingReturn} format={(value) => `${value.toFixed(2)} to 1`} /></td>
        </tr> })}
          {!filtered ? <tr><td data-label="Campaign"><span className="cell-title">Unattributed</span><span className="cell-subtitle">Leads with no campaign on record. No campaign is guessed for earlier leads.</span></td>
            <td data-label="Leads">{report.unattributed.leads}</td><td data-label="Qualified">{report.unattributed.qualifiedLeads}</td><td data-label="Quotations">{full ? <>{report.unattributed.quotations}</> : notShown}</td><td data-label="Orders">{report.unattributed.orders}</td>
            <td data-label="Booking value">{values(report.unattributed.bookingValue) ?? <span className="muted">None</span>}</td><td colSpan={4}><span className="muted">No spend belongs to these leads.</span></td></tr> : null}
        </tbody></table></div>}
        <Pager path={PATH} query={place} page={page} noun="campaigns" />
        <details className="report-definitions"><summary>How conversion and orders per lead are computed</summary><div>
          {KPIS.filter((item) => item.key === 'campaign_conversion' || item.key === 'campaign_orders_per_lead').map((item) => <div key={item.key} className="kpi-definition"><h3>{item.name}</h3><p>{item.definition}</p><dl><div><dt>Formula</dt><dd>{item.formula}</dd></div><div><dt>Counts</dt><dd>{item.includes}</dd></div><div><dt>Leaves out</dt><dd>{item.excludes}</dd></div></dl></div>)}</div>
        </details>
      </section> : null}
    </MarketingFrame>
  )
}
