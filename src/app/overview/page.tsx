import { getMarketingSettings } from '@/features/marketing/settingsQueries'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { MetricCard } from '@/components/ui/MetricCard'
import { getRecentAuditEvents } from '@/features/access/queries'
import { CustomerFilterField } from '@/features/reporting/CustomerFilterField'
import { getCustomerLookup } from '@/features/sales/customerLookup'
import { addCalendarDays, currentManilaDate } from '@/features/delivery/calendar'
import { getMarketingWorkspace } from '@/features/marketing/queries'
import { isOpenRequest } from '@/features/marketing/rules'
import { marketingRows } from '@/features/marketing/workspace'
import { operationsReadiness } from '@/features/workspaces/derive'
import { deliverySection, financeSection, salesSection, withAllowedLinks, type OverviewSection } from '@/features/workspaces/overview'
import { getBidRequests } from '@/features/bids/queries'
import { getEvaluations } from '@/features/evaluations/queries'
import { formatRating } from '@/features/evaluations/rules'
import { isDateKey } from '@/features/delivery/calendar'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displaySessionNumber, formatSessionDate } from '@/features/delivery/rules'
import { buildManagementReport, buildSimulationReport } from '@/features/reporting/derive'
import { DeliveryVolumeChart, OutcomeChart, PipelineChart } from '@/features/reporting/ReportCharts'
import { channelPerformance, feedbackSummary, pnlSummary } from '@/features/reporting/scorecard'
import { datePresets, kpisFor, REPORT_VIEWS, reportView } from '@/features/reporting/kpis'
import type { CountPoint, ReportingFilters, ReportingMode } from '@/features/reporting/types'
import { listHref } from '@/lib/listState'
import { MARKETING_STATUS_LABELS } from '@/features/marketing/rules'
import { getSessionPnls } from '@/features/pnl/queries'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { displayNumber } from '@/features/sales/rules'
import { getTrainingCatalogue } from '@/features/training/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canApproveBids, canApproveDiscount, canSignCertificates, canSignPnl, canViewEvaluations, canViewPnl, canViewReporting, navigationForProfile } from '@/lib/permissions'

export async function generateMetadata({ searchParams }: { searchParams: Promise<{ tab?: string; mode?: string }> }) {
  const query = await searchParams
  return { title: query.tab === 'reports' || query.mode === 'simulation' ? 'Reports' : 'Overview' }
}

const dateTime = (value: string) => new Intl.DateTimeFormat('en-PH', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Manila',
}).format(new Date(value))

function formatPercent(value: number | string): string {
  return typeof value === 'number'
    ? new Intl.NumberFormat('en-PH', { style: 'percent', maximumFractionDigits: 0 }).format(value)
    : value
}

function formatMoney(value: number, currency: string): string {
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
    notation: value >= 1_000_000 ? 'compact' : 'standard',
  }).format(value)
}

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<{
    tab?: string
    report?: string
    all?: string
    mode?: string
    from?: string
    to?: string
    customer?: string
    course?: string
    trainer?: string
    venue?: string
    currency?: string
  }>
}) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewReporting(profile)) redirect('/?refused=1')

  const [catalogue, commercial, delivery, query, auditEvents, pnls, bids, feedback] = await Promise.all([
    getTrainingCatalogue(),
    getCommercialWorkspace('customers', 'inquiries', 'quotations', 'orders', 'orderLines', 'profiles', 'quotationLines', 'reservations'),
    getDeliveryWorkspace(),
    searchParams,
    profile.role === 'administrator' || profile.role === 'auditor' ? getRecentAuditEvents() : Promise.resolve([]),
    canViewPnl(profile) ? getSessionPnls() : Promise.resolve([]),
    canApproveBids(profile) ? getBidRequests() : Promise.resolve([]),
    canViewEvaluations(profile.role) ? getEvaluations() : Promise.resolve(null),
  ])
  const navigation = navigationForProfile(profile)
  const allowedPaths = navigation.map((item) => item.href as string)
  if (allowedPaths.includes('/participants')) allowedPaths.push('/certificates')
  const tab = query.tab === 'reports' || query.mode === 'simulation' ? 'reports' : 'overview'
  const today = currentManilaDate()
  const wantsMarketing = tab === 'overview' || query.report === 'marketing'
  const marketing = wantsMarketing && query.mode !== 'simulation' && allowedPaths.includes('/marketing') && (profile.role === 'administrator' || profile.role === 'manager') ? await getMarketingWorkspace() : null
  const thresholds = marketing ? (await getMarketingSettings()).thresholds : undefined
  const customerLookup = tab === 'reports' ? await getCustomerLookup(query.customer) : { customers: [], total: 0 }
  const sections: OverviewSection[] = []
  if (tab === 'overview') {
    const isSalesSide = profile.role !== 'operations'
    const isDeliverySide = !(profile.role === 'sales')
    if (isSalesSide) sections.push(salesSection(commercial, today))
    if (isDeliverySide) sections.push(deliverySection(delivery, today))
    if (canViewPnl(profile)) sections.push(financeSection(delivery, pnls))
    if (marketing) {
      const rows = marketingRows(delivery, marketing, new Date(), today, thresholds)
      const open = marketing.requests.filter(isOpenRequest)
      sections.push({ key: 'marketing', title: 'Marketing', note: 'Public sessions against the webshop records Marketing keeps in the portal.', items: [
        { label: 'public sessions on sale', value: rows.filter((row) => row.sellable).length, href: '/marketing?tab=webshop' },
        { label: 'sessions to list on Docebo', value: rows.filter((row) => row.gaps.includes('listing')).length, href: '/marketing?tab=webshop&gap=listing', attention: true },
        { label: 'sessions below minimum seats', value: rows.filter((row) => row.sellable && row.enrollment.state === 'below_minimum').length, href: '/marketing?tab=enrollment&cls=below_minimum' },
        { label: 'open Marketing requests', value: open.length, href: '/marketing?tab=queue' },
        { label: 'requests overdue', value: open.filter((item) => item.needed_by < today).length, href: '/marketing?tab=queue&view=overdue', attention: true },
      ] })
    }
    if (profile.role === 'administrator') {
      const readiness = operationsReadiness(catalogue)
      const withOrders = new Set(commercial.orders.map((item) => item.customer_id))
      const activeCourses = catalogue.courses.filter((item) => item.is_active)
      const linked = new Set(delivery.courses.filter((item) => item.webshop_url).map((item) => item.id))
      sections.push({ key: 'setup', title: 'Setup and master data', note: 'Gaps that stop selling, scheduling or invoicing. Missing business facts are completed by the team, not by the portal.', items: [
        { label: 'customers with an order and no SAP number', value: commercial.customers.filter((item) => item.status === 'active' && !item.sap_customer_number && withOrders.has(item.id)).length, href: '/customers?sap=missing', attention: true },
        { label: 'active courses without a standard price', value: readiness.filter((item) => item.id.startsWith('course-')).length, href: '/administration?tab=catalogue&view=prices', attention: true },
        { label: 'active courses without a webshop page', value: activeCourses.filter((item) => !linked.has(item.id)).length, href: '/administration?tab=catalogue' },
        { label: 'active trainers without a qualification', value: readiness.filter((item) => item.id.startsWith('trainer-')).length, href: '/administration?tab=trainers&view=qualifications', attention: true },
      ] })
    }
  }
  const overview = withAllowedLinks(sections, allowedPaths)
  const pnlsForSignOff = canSignPnl(profile) ? pnls.filter((item) => item.status === 'pending_approval').length : 0
  const certificatesForSignOff = canSignCertificates(profile) ? delivery.certificateSignoffs.filter((item) => !item.signed_at).flatMap((item) => {
    const session = delivery.sessions.find((candidate) => candidate.id === item.session_id)
    const ready = delivery.participants.filter((participant) => participant.session_id === item.session_id && participant.certificate_status === 'eligible').length
    return session && ready ? [{ session, ready, requestedAt: item.requested_at }] : []
  }) : []
  const missedTimeCutoff = new Date().getTime() - 60 * 86_400_000
  // The same test as on the session page: completed, partial attendance, assessment in order, no certificate yet.
  const noOverride = new Set(delivery.courses.filter((course) => course.attendance_rule?.overrideAllowed === false).map((course) => course.id))
  const missedTimeForDecision = canSignCertificates(profile) && delivery.decisionRule ? delivery.sessions.flatMap((session) => {
    // A course under an accreditation requirement takes no management decision.
    if (noOverride.has(session.course_id)) return []
    if (session.status !== 'in_progress' && session.status !== 'completed') return []
    // A row left without a decision drops off the list 60 days after the training.
    if (new Date(session.ends_at).getTime() < missedTimeCutoff) return []
    const names = delivery.participants.filter((participant) => participant.session_id === session.id && participant.status === 'completed'
      && participant.attendance_status === 'partial' && participant.certificate_status === 'not_eligible'
      && (participant.assessment_status === 'passed' || participant.assessment_status === 'not_required')).map((participant) => participant.full_name)
    return names.length ? [{ session, names }] : []
  }) : []
  const discountsForApproval = canApproveDiscount(profile) ? commercial.quotations.filter((item) => item.approval_status === 'pending') : []
  const bidsForApproval = bids.filter((item) => item.status === 'pending_approval').length
  const mode: ReportingMode = query.mode === 'simulation' ? 'simulation' : 'live'
  const availableCurrencies = Array.from(new Set(commercial.orderLines.map((line) => line.currency))).sort()
  const filters: ReportingFilters = {
    from: isDateKey(query.from) ? query.from : '',
    to: isDateKey(query.to) ? query.to : '',
    customerId: commercial.customers.some((item) => item.id === query.customer) ? query.customer ?? '' : '',
    courseId: delivery.courses.some((item) => item.id === query.course) ? query.course ?? '' : '',
    trainerId: delivery.trainers.some((item) => item.id === query.trainer) ? query.trainer ?? '' : '',
    venueId: delivery.venues.some((item) => item.id === query.venue) ? query.venue ?? '' : '',
    currency: availableCurrencies.includes(query.currency ?? '') ? query.currency ?? '' : '',
  }
  const report = mode === 'simulation'
    ? buildSimulationReport()
    : buildManagementReport(commercial, delivery, filters)
  // Every section of the report reads the same filtered records.
  const scopedInquiries = new Set(report.scope?.inquiryIds ?? [])
  const scopedSessions = new Set(report.scope?.sessionIds ?? [])
  const channels = channelPerformance(commercial.inquiries.filter((item) => scopedInquiries.has(item.id)))
  const pnlTotals = pnlSummary(pnls.filter((item) => scopedSessions.has(item.session_id)))
  const satisfaction = feedback ? feedbackSummary(feedback.responses.filter((item) => scopedSessions.has(item.session_id))) : null
  const view = mode === 'simulation' ? 'summary' : reportView(query.report, canViewPnl(profile))
  const views = REPORT_VIEWS.filter((item) => item.key !== 'finance' || canViewPnl(profile))
  const kept = { tab: 'reports', from: filters.from, to: filters.to, customer: filters.customerId, course: filters.courseId, trainer: filters.trainerId, venue: filters.venueId, currency: filters.currency }
  const reportHref = (next: string, changes: Record<string, string | undefined> = {}) => listHref('/overview', { ...kept, report: next === 'summary' ? undefined : next }, changes)
  const presets = datePresets(today)
  const period = filters.from || filters.to ? `Period: ${filters.from || 'the first record'} to ${filters.to || 'the latest record'}` : 'Period: all dates'
  const definitions = kpisFor(view)
  // Without a date range the chart shows twelve months around today, so that a long calendar stays readable.
  const fromMonth = `${addCalendarDays(today, -150).slice(0, 7)}`
  const ranged = Boolean(filters.from || filters.to) || mode === 'simulation'
  const chartMonths = ranged ? report.monthlyDelivery.slice(0, 24) : report.monthlyDelivery.filter((point) => point.key >= fromMonth).slice(0, 12)
  const chartNote = report.monthlyDelivery.length > chartMonths.length ? `${chartMonths.length} of ${report.monthlyDelivery.length} months shown. Set a date range to see other months.` : null
  const shownTrainers = query.all === 'trainers' ? report.trainers : report.trainers.slice(0, 15)
  const shownCourses = query.all === 'courses' ? report.courses : report.courses.slice(0, 15)
  const countTable = (first: string, second: string, points: CountPoint[]) => <div className="table-wrap"><table><thead><tr><th scope="col">{first}</th><th scope="col">{second}</th></tr></thead><tbody>{points.map((point) => <tr key={point.key}><td className="cell-strong">{point.label}</td><td>{point.count}</td></tr>)}</tbody></table></div>
  const marketingFigures = marketing && tab === 'reports' ? (() => {
    const rows = marketingRows(delivery, marketing, new Date(), today, thresholds)
    const selling = rows.filter((row) => row.sellable)
    const open = marketing.requests.filter(isOpenRequest)
    return {
      readiness: [
        { key: 'sale', label: 'On sale in the calendar', count: selling.length },
        { key: 'live', label: 'Recorded live on Docebo', count: selling.filter((row) => row.listingLive).length },
        { key: 'listing', label: 'To list on Docebo', count: rows.filter((row) => row.gaps.includes('listing')).length },
        { key: 'product', label: 'Course without a live PIMCore product', count: rows.filter((row) => row.gaps.includes('product')).length },
        { key: 'dates', label: 'Date change to copy to Docebo', count: rows.filter((row) => row.gaps.includes('dates')).length },
        { key: 'remove', label: 'To take off Docebo', count: rows.filter((row) => row.gaps.includes('remove')).length },
      ],
      requests: [
        ...(Object.keys(MARKETING_STATUS_LABELS) as (keyof typeof MARKETING_STATUS_LABELS)[]).map((key) => ({ key, label: MARKETING_STATUS_LABELS[key], count: marketing.requests.filter((item) => item.status === key).length })),
        { key: 'overdue', label: 'Open and past the needed-by date', count: open.filter((item) => item.needed_by < today).length },
      ],
    }
  })() : null
  const generatedAt = dateTime(new Date().toISOString())
  const isAuditor = profile.role === 'auditor'
  const money = (value: number) => formatMoney(value, report.currency)

  return (
    <AppShell profile={profile} active="overview">
      <div className="page-heading report-heading">
        <div>
          <p className="eyebrow">{isAuditor ? 'Governance and reporting' : 'Management reporting'}</p>
          <h1>{tab === 'overview' ? 'Overview' : navigation.find((item) => item.area === 'overview')?.label ?? 'Reports'}</h1>
          <p>{tab === 'overview' ? 'What waits for you, and where the work stands today. Each count opens its records.' : 'Commercial flow, delivery capacity, participant outcomes and follow-up. Read only.'}</p>
        </div>
{tab === 'reports' ? <nav className="report-mode-switch" aria-label="Reporting data mode">
          <Link href="/overview?tab=reports" className={mode === 'live' ? 'active' : ''} aria-current={mode === 'live' ? 'page' : undefined}>Live data</Link>
          <Link href="/overview?mode=simulation" className={mode === 'simulation' ? 'active' : ''} aria-current={mode === 'simulation' ? 'page' : undefined}>Simulation</Link>
        </nav> : null}
      </div>

      <nav className="tabs" aria-label="Overview and reports">
        <Link href="/overview" className={`tab${tab === 'overview' ? ' tab-active' : ''}`} aria-current={tab === 'overview' ? 'page' : undefined}>Overview</Link>
        <Link href="/overview?tab=reports" className={`tab${tab === 'reports' ? ' tab-active' : ''}`} aria-current={tab === 'reports' ? 'page' : undefined}>Reports</Link>
      </nav>

      {tab === 'overview' ? <>
      {pnlsForSignOff ? <div className="alert" role="status"><Link className="table-link" href="/pnl">{pnlsForSignOff} session PnL {pnlsForSignOff === 1 ? 'waits' : 'wait'} for your sign-off</Link></div> : null}
      {bidsForApproval ? <div className="alert" role="status"><Link className="table-link" href="/rfq">{bidsForApproval} RFQ or RFP {bidsForApproval === 1 ? 'response waits' : 'responses wait'} for your approval</Link></div> : null}

      {certificatesForSignOff.length ? (
        <section className="workspace-section" aria-labelledby="certificate-signoff-title">
          <div className="section-heading"><div><h2 id="certificate-signoff-title">Certificates waiting for your sign-off</h2><p>Operations prepared these certificates. Open the session, check the results and sign.</p></div></div>
          <div className="table-wrap"><table><thead><tr><th>Session</th><th>Course</th><th>Certificates</th><th>Asked</th></tr></thead><tbody>{certificatesForSignOff.map((item) => <tr key={item.session.id}><td><Link className="code table-link" href={`/training/sessions/${item.session.id}?tab=attendance`}>{displaySessionNumber(item.session.session_number)}</Link></td><td>{delivery.courses.find((course) => course.id === item.session.course_id)?.title ?? '—'}</td><td>{item.ready}</td><td>{formatSessionDate(item.requestedAt)}</td></tr>)}</tbody></table></div>
        </section>
      ) : null}

      {missedTimeForDecision.length ? (
        <section className="workspace-section" aria-labelledby="missed-time-title">
          <div className="section-heading"><div><h2 id="missed-time-title">Missed time: your decision</h2><p>These participants missed part of the training. Open the session and grant a certificate, or leave the row. A row drops off 60 days after the training.</p></div></div>
          <div className="table-wrap"><table><thead><tr><th>Session</th><th>Course</th><th>Participants</th></tr></thead><tbody>{missedTimeForDecision.map((item) => <tr key={item.session.id}><td><Link className="code table-link" href={`/training/sessions/${item.session.id}?tab=attendance`}>{displaySessionNumber(item.session.session_number)}</Link></td><td>{delivery.courses.find((course) => course.id === item.session.course_id)?.title ?? '—'}</td><td>{item.names.join(', ')}</td></tr>)}</tbody></table></div>
        </section>
      ) : null}

      {discountsForApproval.length ? (
        <section className="workspace-section" aria-labelledby="discount-approval-title">
          <div className="section-heading"><div><h2 id="discount-approval-title">Discounts waiting for your approval</h2><p>Sales asks for your decision when the net price is more than 10% below the approved list price, when a line has no list price, and for complimentary training.</p></div></div>
          <div className="table-wrap"><table><thead><tr><th>Quotation</th><th>Customer</th><th>Owner</th><th>Discount</th><th>Action</th></tr></thead><tbody>{discountsForApproval.map((quotation) => <tr key={quotation.id}><td><Link className="code table-link" href={`/sales/quotes/${quotation.id}`}>{displayNumber('Q', quotation.quotation_number)}</Link></td><td>{commercial.customers.find((item) => item.id === quotation.customer_id)?.name ?? '—'}</td><td>{commercial.profiles.find((item) => item.id === quotation.owner_id)?.full_name ?? '—'}</td><td>{quotation.approval_basis === 'complimentary' ? 'Complimentary' : quotation.approval_basis === 'no_list_price' ? 'No list price' : `${Number(quotation.effective_discount_percent ?? quotation.discount_percent)}%`}</td><td><Link className="table-link" href={`/sales/quotes/${quotation.id}`}>Review decision</Link></td></tr>)}</tbody></table></div>
        </section>
      ) : null}

      {overview.map((section) => (
        <section className="workspace-section" key={section.key} aria-labelledby={`overview-${section.key}`}>
          <div className="section-heading"><div><h2 id={`overview-${section.key}`}>{section.title}</h2><p>{section.note}</p></div></div>
          <ul className="summary-line overview-counts">
            {section.items.map((item) => {
              const urgent = item.attention && item.value > 0
              const text = <><strong>{item.value}</strong> {item.label}</>
              return <li key={item.label}>{item.href && item.value > 0 ? <Link className={`summary-item${urgent ? ' summary-item-urgent' : ''}`} href={item.href}>{text}</Link> : <span className={`summary-item${item.value === 0 ? ' summary-item-empty' : urgent ? ' summary-item-urgent' : ''}`}>{text}</span>}</li>
            })}
          </ul>
        </section>
      ))}
      {profile.role === 'administrator' || isAuditor ? (
        <section className="workspace-section" aria-labelledby="audit-title">
          <div className="section-heading"><div><h2 id="audit-title">Latest recorded activity</h2><p>The ten newest entries of the audit trail. Read only.</p></div><Link className="table-link" href="/audit">Open the audit trail</Link></div>
          {auditEvents.length === 0 ? <EmptyState>No audit events are available.</EmptyState> : <div className="table-wrap"><table><thead><tr><th scope="col">When</th><th scope="col">Action</th><th scope="col">Record</th><th scope="col">Reason</th></tr></thead><tbody>{auditEvents.slice(0, 10).map((event) => <tr key={event.id}><td>{dateTime(event.occurred_at)}</td><td className="cell-strong">{event.action.replaceAll('_', ' ').replaceAll('.', ': ')}</td><td>{event.entity_type.replaceAll('_', ' ')}</td><td>{event.reason ?? '—'}</td></tr>)}</tbody></table></div>}
        </section>
      ) : null}
      </> : <>
      {mode === 'simulation' ? (
        <div className="simulation-banner" role="status">
          <div><strong>Simulation. These are not your figures.</strong><span>A made-up six-month scenario for trying the report. Nothing here comes from portal records, and nothing is saved.</span></div>
          <Link className="button" href={reportHref('summary')}>Return to live data</Link>
        </div>
      ) : (
        <div className="report-scope-banner"><div><strong>Live portal records</strong><span>What your role sees, read when this page loaded at {generatedAt}. {report.currency} for money figures.</span></div><Link className="table-link" href="/overview?tab=reports&mode=simulation">Try the report with simulated figures</Link></div>
      )}

      {mode === 'live' ? <>
        <nav className="month-tabs report-views" aria-label="Report views">
          {views.map((item) => <Link key={item.key} href={reportHref(item.key)} className={item.key === view ? 'active' : ''} aria-current={item.key === view ? 'page' : undefined}>{item.label}</Link>)}
        </nav>
        <>
          <nav className="summary-line" aria-label="Date range">
            {presets.map((item) => { const active = filters.from === item.from && filters.to === item.to; return <Link key={item.key} className={`summary-item${active ? ' summary-item-active' : ''}`} aria-current={active ? 'true' : undefined} href={reportHref(view, { from: item.from || undefined, to: item.to || undefined })} scroll={false}>{item.label}</Link> })}
          </nav>
          <form className="report-filters" method="get">
          <input type="hidden" name="tab" value="reports" /><input type="hidden" name="report" value={view === 'summary' ? '' : view} />
          <label className="field"><span>From</span><input type="date" name="from" defaultValue={filters.from} /></label>
          <label className="field"><span>To</span><input type="date" name="to" defaultValue={filters.to} /></label>
          <CustomerFilterField key={filters.customerId} lookup={customerLookup} customerId={filters.customerId} />
          <label className="field"><span>Course</span><select name="course" defaultValue={filters.courseId}><option value="">All courses</option>{delivery.courses.map((item) => <option value={item.id} key={item.id}>{item.code} · {item.title}</option>)}</select></label>
          <label className="field"><span>Trainer</span><select name="trainer" defaultValue={filters.trainerId}><option value="">All trainers</option>{delivery.trainers.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
          <label className="field"><span>Venue</span><select name="venue" defaultValue={filters.venueId}><option value="">All venues</option>{delivery.venues.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
          {availableCurrencies.length > 1 ? <label className="field"><span>Currency</span><select name="currency" defaultValue={report.currency}>{availableCurrencies.map((item) => <option value={item} key={item}>{item}</option>)}</select></label> : null}
          <div className="report-filter-actions"><button className="button" type="submit">Apply filters</button><Link className="button button-quiet" href={reportHref(view, { from: undefined, to: undefined, customer: undefined, course: undefined, trainer: undefined, venue: undefined, currency: undefined })}>Reset</Link></div>
        </form>
          <p className="muted report-period">{period}. Commercial records by creation date, sessions by start date in Asia/Manila.</p>
        </>
      </> : null}

      {view === 'summary' ? <>
        <section className="metric-grid report-metric-grid" aria-label="Management performance indicators">
        {report.metrics.map((metric) => (
          <MetricCard
            key={metric.label}
            label={metric.label}
            value={metric.format === 'currency' && typeof metric.value === 'number' ? money(metric.value) : metric.format === 'percent' ? formatPercent(metric.value) : metric.value}
            detail={metric.detail}
          />
        ))}
      </section>
        {mode === 'live' ? <ul className="summary-line overview-counts" aria-label="Committed orders">
          <li><span className="summary-item"><strong>{report.committedOrders ?? 0}</strong> committed orders with {report.currency} value</span></li>
          <li><span className="summary-item"><strong>{report.committedOrders ? money((report.committedValue ?? 0) / report.committedOrders) : '—'}</strong> average committed order value</span></li>
        </ul> : null}
        <section className="report-chart-grid" aria-label="Summary charts">
          <article className="workspace-section report-panel">
            <div className="section-heading"><div><h2>Orders by status</h2><p>Order count and order line value per workflow status, in {report.currency}.</p></div></div>
            {report.pipeline.length ? <PipelineChart points={report.pipeline} formatCurrency={money} /> : <EmptyState>No orders are available for this scope.</EmptyState>}
          </article>
          <article className="workspace-section report-panel">
            <div className="section-heading"><div><h2>Delivery volume</h2><p>Enrolled participants against capacity, by session month.</p></div></div>
            {report.monthlyDelivery.length ? <><div className="report-chart-legend"><span><i className="report-legend-enrolled" />Enrolled</span><span><i className="report-legend-capacity" />Capacity</span></div><DeliveryVolumeChart points={chartMonths} />{chartNote ? <p className="action-note">{chartNote}</p> : null}</> : <EmptyState>No session activity is available for this scope.</EmptyState>}
          </article>
          <article className="workspace-section report-panel report-source-panel">
            <div className="section-heading"><div><h2>Records in this report</h2><p>After the access of your role and the filters above.</p></div></div>
            <dl className="report-coverage-grid"><div><dt>Inquiries</dt><dd>{report.sourceCounts.inquiries}</dd></div><div><dt>Orders</dt><dd>{report.sourceCounts.orders}</dd></div><div><dt>Sessions</dt><dd>{report.sourceCounts.sessions}</dd></div><div><dt>Participants</dt><dd>{report.sourceCounts.participants}</dd></div></dl>
          </article>
        </section>
      </> : null}

      {view === 'sales' ? <>
        <section className="report-chart-grid" aria-label="Sales figures">
          <article className="workspace-section report-panel">
            <div className="section-heading"><div><h2>Leads by stage</h2><p>The stage each lead holds today.</p></div></div>
            {countTable('Stage', 'Leads', report.funnel ?? [])}
          </article>
          <article className="workspace-section report-panel">
            <div className="section-heading"><div><h2>Quotations by status</h2><p>Date range, customer and course apply. Trainer and venue do not.</p></div></div>
            {countTable('Status', 'Quotations', report.quotes ?? [])}
          </article>
          <article className="workspace-section report-panel">
            <div className="section-heading"><div><h2>Orders by status</h2><p>Order count and order line value, in {report.currency}.</p></div></div>
            {report.pipeline.length ? <PipelineChart points={report.pipeline} formatCurrency={money} /> : <EmptyState>No orders are available for this scope.</EmptyState>}
          </article>
        </section>
        <section className="workspace-section" aria-labelledby="channels-title">
          <div className="section-heading"><div><h2 id="channels-title">Leads by channel</h2><p>The channel recorded on each lead.</p></div></div>
          {channels.some((row) => row.leads) ? <div className="table-wrap"><table><thead><tr><th>Channel</th><th>Leads</th><th>Open</th><th>Won</th><th>Lost</th><th>Conversion</th></tr></thead><tbody>{channels.map((row) => <tr key={row.key}><td className="cell-strong">{row.label}</td><td>{row.leads}</td><td>{row.open}</td><td>{row.won}</td><td>{row.lost}</td><td>{row.conversion === null ? '—' : formatPercent(row.conversion)}</td></tr>)}</tbody></table></div> : <EmptyState>No leads are recorded yet.</EmptyState>}
        </section>
        <section className="workspace-section" aria-labelledby="owners-title">
          <div className="section-heading"><div><h2 id="owners-title">Leads by sales owner</h2><p>Conversion is won leads divided by closed leads.</p></div></div>
          {report.owners?.length ? <div className="table-wrap"><table><thead><tr><th scope="col">Owner</th><th scope="col">Leads</th><th scope="col">Open</th><th scope="col">Won</th><th scope="col">Lost</th><th scope="col">Conversion</th></tr></thead><tbody>{report.owners.map((row) => <tr key={row.id}><td className="cell-strong">{row.name}</td><td>{row.leads}</td><td>{row.open}</td><td>{row.won}</td><td>{row.lost}</td><td>{row.conversion === null ? '—' : formatPercent(row.conversion)}</td></tr>)}</tbody></table></div> : <EmptyState>No leads in this scope.</EmptyState>}
        </section>
      </> : null}

      {view === 'training' ? <>
        <section className="report-chart-grid" aria-label="Training figures">
          <article className="workspace-section report-panel">
            <div className="section-heading"><div><h2>Sessions by status</h2><p>Sessions whose first day falls in the date range.</p></div></div>
            {countTable('Status', 'Sessions', report.sessionStatus ?? [])}
          </article>
          <article className="workspace-section report-panel">
            <div className="section-heading"><div><h2>Delivery volume</h2><p>Enrolled participants against capacity, by session month.</p></div></div>
            {report.monthlyDelivery.length ? <><div className="report-chart-legend"><span><i className="report-legend-enrolled" />Enrolled</span><span><i className="report-legend-capacity" />Capacity</span></div><DeliveryVolumeChart points={chartMonths} />{chartNote ? <p className="action-note">{chartNote}</p> : null}</> : <EmptyState>No session activity is available for this scope.</EmptyState>}
          </article>
          <article className="workspace-section report-panel">
            <div className="section-heading"><div><h2>Participant outcomes</h2><p>Recorded outcomes, waitlist and certificates.</p></div></div>
            <OutcomeChart points={report.outcomes} />
          </article>
        </section>
        <section className="workspace-section" aria-labelledby="course-performance-title">
          <div className="section-heading"><div><h2 id="course-performance-title">Course performance</h2><p>Sessions, seats taken, recorded outcomes and certificates per course.</p></div></div>
          {report.courses.length ? <div className="table-wrap"><table><thead><tr><th>Course</th><th>Sessions</th><th>Enrollment</th><th>Utilization</th><th>Outcomes complete</th><th>Certificates</th></tr></thead><tbody>{shownCourses.map((row) => <tr key={row.id}><td><span className="code">{row.code}</span><span className="cell-title">{row.title}</span></td><td>{row.sessions}</td><td>{row.enrolled}/{row.capacity}</td><td>{row.utilization === null ? '—' : formatPercent(row.utilization)}</td><td>{row.completedOutcomes}</td><td>{row.certificates}</td></tr>)}</tbody></table></div> : <EmptyState>No course delivery activity is available.</EmptyState>}
          {report.courses.length > shownCourses.length ? <p className="action-note"><Link className="table-link" href={reportHref('training', { all: 'courses' })} scroll={false}>Show all {report.courses.length} courses</Link>. The 15 courses with the most sessions are shown.</p> : null}
        </section>
        <section className="report-detail-grid">
          <article className="workspace-section">
            <div className="section-heading"><div><h2>Scheduled trainer hours</h2><p>Hours of the schedule blocks assigned to each trainer. Nights between training days are left out. Elapsed shows session start to session end.</p></div></div>
            {report.trainers.length ? <div className="table-wrap"><table><thead><tr><th>Trainer</th><th>Sessions</th><th>Scheduled hours</th><th>Elapsed hours</th><th>Enrolled</th><th>Waiting</th></tr></thead><tbody>{shownTrainers.map((row) => <tr key={row.id}><td className="cell-strong">{row.name}</td><td>{row.sessions}</td><td>{row.deliveryHours.toFixed(1)}</td><td>{row.elapsedHours === undefined ? '—' : row.elapsedHours.toFixed(1)}</td><td>{row.enrolled}</td><td>{row.waitlisted}</td></tr>)}</tbody></table></div> : <EmptyState>No trainer activity is available.</EmptyState>}
            {report.trainers.length > shownTrainers.length ? <p className="action-note"><Link className="table-link" href={reportHref('training', { all: 'trainers' })} scroll={false}>Show all {report.trainers.length} trainers</Link></p> : null}
          </article>
          <article className="workspace-section">
            <div className="section-heading"><div><h2>Sessions to follow up</h2><p>Full, with a waitlist, or with outcomes not yet recorded. The first ten by date.</p></div></div>
            {report.followUps.length ? <div className="report-follow-up-list">{report.followUps.map((item) => {
            const content = <><div><span className="code">{displaySessionNumber(item.sessionNumber)}</span><strong>{item.course}</strong><span>{formatSessionDate(item.startsAt)} · {item.enrolled}/{item.capacity} seats</span></div><div><span className={`workflow-status status-${item.status}`}>{item.status.replaceAll('_', ' ')}</span><span>{item.waitlisted ? `${item.waitlisted} waiting` : `${item.pendingOutcomes} outcomes pending`}</span></div></>
            return mode === 'live' ? <Link className="report-follow-up" href={`/training/sessions/${item.id}`} key={item.id}>{content}</Link> : <div className="report-follow-up" key={item.id}>{content}</div>
          })}</div> :<EmptyState>No session in this scope needs follow-up.</EmptyState>}
          </article>
        </section>
        {satisfaction ? <section className="workspace-section" aria-labelledby="feedback-title">
          <div className="section-heading"><div><h2 id="feedback-title">Participant feedback</h2><p>Closed surveys with at least 3 answers, for the sessions in this scope. Ratings from 1 to 5.</p></div></div>
          {satisfaction.responses ? <dl className="report-coverage-grid"><div><dt>Survey answers</dt><dd>{satisfaction.responses}</dd></div><div><dt>Sessions with answers</dt><dd>{satisfaction.sessions}</dd></div><div><dt>Course content</dt><dd>{formatRating(satisfaction.course)}</dd></div><div><dt>Trainer</dt><dd>{formatRating(satisfaction.trainer)}</dd></div><div><dt>Materials</dt><dd>{formatRating(satisfaction.materials)}</dd></div><div><dt>Venue or online setup</dt><dd>{formatRating(satisfaction.logistics)}</dd></div><div><dt>Net Promoter Score</dt><dd>{satisfaction.nps}</dd></div></dl> : <EmptyState>No closed survey in this scope has 3 answers yet.</EmptyState>}
        </section> : null}
      </> : null}

      {view === 'marketing' ? <>
        <section className="workspace-section" aria-labelledby="marketing-channels-title">
          <div className="section-heading"><div><h2 id="marketing-channels-title">Leads by channel</h2><p>The channel recorded on each lead. The date and record filters above apply.</p></div></div>
          {channels.some((row) => row.leads) ? <div className="table-wrap"><table><thead><tr><th>Channel</th><th>Leads</th><th>Open</th><th>Won</th><th>Lost</th><th>Conversion</th></tr></thead><tbody>{channels.map((row) => <tr key={row.key}><td className="cell-strong">{row.label}</td><td>{row.leads}</td><td>{row.open}</td><td>{row.won}</td><td>{row.lost}</td><td>{row.conversion === null ? '—' : formatPercent(row.conversion)}</td></tr>)}</tbody></table></div> : <EmptyState>No leads are recorded yet.</EmptyState>}
          <p className="action-note">The portal records one channel per lead. It holds no campaign, no cost and no order value per channel, so campaign results and Marketing-attributed booking value are not reported.</p>
        </section>
        {marketingFigures ? <>
          <section className="workspace-section" aria-labelledby="readiness-title">
            <div className="section-heading"><div><h2 id="readiness-title">Webshop readiness today</h2><p>Public sessions on sale against the records Marketing keeps in the portal. The filters above do not apply.</p></div><Link className="table-link" href="/marketing?tab=webshop">Open the webshop list</Link></div>
            {countTable('Position', 'Public sessions', marketingFigures.readiness)}
          </section>
          <section className="workspace-section" aria-labelledby="requests-title">
            <div className="section-heading"><div><h2 id="requests-title">Marketing requests</h2><p>All requests by status. The filters above do not apply.</p></div><Link className="table-link" href="/marketing?tab=queue&view=all">Open the queue</Link></div>
            {countTable('Status', 'Requests', marketingFigures.requests)}
          </section>
        </> : null}
      </> : null}

      {view === 'finance' && canViewPnl(profile) ? (
        <section className="workspace-section" aria-labelledby="pnl-title">
          <div className="section-heading"><div><h2 id="pnl-title">Signed session PnL</h2><p>Sessions in this scope. Only signed PnLs are added. One line per currency.</p></div><Link className="table-link" href="/pnl">Open PnL</Link></div>
          {pnlTotals.some((row) => row.signed || row.waiting) ? <div className="table-wrap"><table><thead><tr><th>Currency</th><th>Signed sessions</th><th>Revenue</th><th>Costs</th><th>Margin</th><th>Margin %</th><th>Waiting for sign-off</th></tr></thead><tbody>{pnlTotals.map((row) => <tr key={row.currency}><td className="code">{row.currency}</td><td>{row.signed}</td><td>{formatMoney(row.revenue, row.currency)}</td><td>{formatMoney(row.cost, row.currency)}</td><td>{formatMoney(row.margin, row.currency)}</td><td>{row.marginPercent === null ? '—' : formatPercent(row.marginPercent)}</td><td>{row.waiting ? <Link className="table-link" href="/pnl">{row.waiting}</Link> : 0}</td></tr>)}</tbody></table></div> : <EmptyState>No session PnL is signed or waiting for sign-off yet.</EmptyState>}
        </section>
      ) : null}

      <details className="report-definitions"><summary>How these figures are computed</summary><div>
        {definitions.map((item) => <div key={item.key} className="kpi-definition"><h3>{item.name}</h3><p>{item.definition}</p><dl><div><dt>Formula</dt><dd>{item.formula}</dd></div><div><dt>Source</dt><dd>{item.source}</dd></div><div><dt>Included</dt><dd>{item.includes}</dd></div><div><dt>Left out</dt><dd>{item.excludes}</dd></div><div><dt>Date</dt><dd>{item.dateBasis}</dd></div><div><dt>Currency</dt><dd>{item.currency}</dd></div></dl></div>)}
      </div></details>
      </>}
    </AppShell>
  )
}
