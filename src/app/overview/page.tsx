import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { MetricCard } from '@/components/ui/MetricCard'
import { getRecentAuditEvents } from '@/features/access/queries'
import { currentManilaDate } from '@/features/delivery/calendar'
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
import type { ReportingFilters, ReportingMode } from '@/features/reporting/types'
import { getSessionPnls } from '@/features/pnl/queries'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { displayNumber } from '@/features/sales/rules'
import { getTrainingCatalogue } from '@/features/training/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canApproveBids, canApproveDiscount, canSignCertificates, canSignPnl, canViewEvaluations, canViewPnl, canViewReporting, navigationForProfile } from '@/lib/permissions'

export const metadata = { title: 'Reports' }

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
  if (!canViewReporting(profile)) redirect('/')

  const [catalogue, commercial, delivery, query, auditEvents, pnls, bids, feedback] = await Promise.all([
    getTrainingCatalogue(),
    getCommercialWorkspace(),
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
  const marketing = tab === 'overview' && allowedPaths.includes('/marketing') && (profile.role === 'administrator' || profile.role === 'manager') ? await getMarketingWorkspace() : null
  const sections: OverviewSection[] = []
  if (tab === 'overview') {
    const isSalesSide = profile.role !== 'operations'
    const isDeliverySide = !(profile.role === 'sales')
    if (isSalesSide) sections.push(salesSection(commercial, today))
    if (isDeliverySide) sections.push(deliverySection(delivery, today))
    if (canViewPnl(profile)) sections.push(financeSection(delivery, pnls))
    if (marketing) {
      const rows = marketingRows(delivery, marketing, new Date(), today)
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
  const missedTimeForDecision = canSignCertificates(profile) && delivery.decisionRule ? delivery.sessions.flatMap((session) => {
    if (session.status !== 'in_progress' && session.status !== 'completed') return []
    // A row left without a decision drops off the list 60 days after the training.
    if (new Date(session.ends_at).getTime() < missedTimeCutoff) return []
    const names = delivery.participants.filter((participant) => participant.session_id === session.id && participant.status === 'completed'
      && participant.attendance_status === 'partial' && participant.certificate_status === 'not_eligible'
      && (participant.assessment_status === 'passed' || participant.assessment_status === 'not_required')).map((participant) => participant.full_name)
    return names.length ? [{ session, names }] : []
  }) : []
  const discountsForApproval = canApproveDiscount(profile) ? commercial.quotations.filter((item) => item.approval_status === 'pending') : []
  const channels = channelPerformance(commercial.inquiries)
  const pnlTotals = pnlSummary(pnls)
  const satisfaction = feedback ? feedbackSummary(feedback.responses) : null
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
          <div className="section-heading"><div><h2 id="discount-approval-title">Discounts waiting for your approval</h2><p>Sales asks for your decision on every discount above 10%.</p></div></div>
          <div className="table-wrap"><table><thead><tr><th>Quotation</th><th>Customer</th><th>Owner</th><th>Discount</th><th>Action</th></tr></thead><tbody>{discountsForApproval.map((quotation) => <tr key={quotation.id}><td><Link className="code table-link" href={`/sales/quotes/${quotation.id}`}>{displayNumber('Q', quotation.quotation_number)}</Link></td><td>{commercial.customers.find((item) => item.id === quotation.customer_id)?.name ?? '—'}</td><td>{commercial.profiles.find((item) => item.id === quotation.owner_id)?.full_name ?? '—'}</td><td>{Number(quotation.discount_percent)}%</td><td><Link className="table-link" href={`/sales/quotes/${quotation.id}`}>Review decision</Link></td></tr>)}</tbody></table></div>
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
      <div className={`report-scope-banner ${mode === 'simulation' ? 'report-scope-simulation' : ''}`}>
        <div>
          <strong>{mode === 'simulation' ? 'Simulation scenario' : 'Live Supabase data'}</strong>
          <span>{mode === 'simulation' ? 'Synthetic six-month scenario for safely testing dashboard behavior. No database records are changed.' : `Role-scoped portal records, refreshed when this page loaded at ${generatedAt}.`}</span>
        </div>
        <span>No emails, reminders, or notifications are sent.</span>
      </div>

      {mode === 'live' ? (
        <form className="report-filters" method="get">
          <input type="hidden" name="tab" value="reports" />
          <label className="field"><span>From</span><input type="date" name="from" defaultValue={filters.from} /></label>
          <label className="field"><span>To</span><input type="date" name="to" defaultValue={filters.to} /></label>
          <label className="field"><span>Customer</span><select name="customer" defaultValue={filters.customerId}><option value="">All customers</option>{commercial.customers.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
          <label className="field"><span>Course</span><select name="course" defaultValue={filters.courseId}><option value="">All courses</option>{delivery.courses.map((item) => <option value={item.id} key={item.id}>{item.code} · {item.title}</option>)}</select></label>
          <label className="field"><span>Trainer</span><select name="trainer" defaultValue={filters.trainerId}><option value="">All trainers</option>{delivery.trainers.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
          <label className="field"><span>Venue</span><select name="venue" defaultValue={filters.venueId}><option value="">All venues</option>{delivery.venues.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
          {availableCurrencies.length > 1 ? <label className="field"><span>Currency</span><select name="currency" defaultValue={report.currency}>{availableCurrencies.map((item) => <option value={item} key={item}>{item}</option>)}</select></label> : null}
          <div className="report-filter-actions"><button className="button" type="submit">Apply filters</button><Link className="button button-quiet" href="/overview?tab=reports">Reset</Link></div>
        </form>
      ) : null}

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

      <section className="report-chart-grid" aria-label="Performance charts">
        <article className="workspace-section report-panel">
          <div className="section-heading"><div><h2>Delivery volume</h2><p>Enrolled participants against available capacity by session month.</p></div></div>
          {report.monthlyDelivery.length ? <><div className="report-chart-legend"><span><i className="report-legend-enrolled" />Enrolled</span><span><i className="report-legend-capacity" />Capacity</span></div><DeliveryVolumeChart points={report.monthlyDelivery} /></> : <EmptyState>No session activity is available for this scope.</EmptyState>}
        </article>
        <article className="workspace-section report-panel">
          <div className="section-heading"><div><h2>Order pipeline</h2><p>Current order volume and value by workflow status.</p></div></div>
          {report.pipeline.length ? <PipelineChart points={report.pipeline} formatCurrency={money} /> : <EmptyState>No orders are available for this scope.</EmptyState>}
        </article>
        <article className="workspace-section report-panel">
          <div className="section-heading"><div><h2>Participant outcomes</h2><p>Finalization, waitlist pressure, and certificate issuance.</p></div></div>
          <OutcomeChart points={report.outcomes} />
        </article>
        <article className="workspace-section report-panel report-source-panel">
          <div className="section-heading"><div><h2>Reporting coverage</h2><p>Records included after role scope and selected filters.</p></div></div>
          <dl className="report-coverage-grid"><div><dt>Inquiries</dt><dd>{report.sourceCounts.inquiries}</dd></div><div><dt>Orders</dt><dd>{report.sourceCounts.orders}</dd></div><div><dt>Sessions</dt><dd>{report.sourceCounts.sessions}</dd></div><div><dt>Participants</dt><dd>{report.sourceCounts.participants}</dd></div></dl>
          <p className="action-note">{mode === 'simulation' ? 'Fixture-only values are intentionally isolated from live portal records.' : 'Commercial dates use record creation; delivery dates use the session start in Asia/Manila.'}</p>
        </article>
      </section>

      <section className="workspace-section" aria-labelledby="course-performance-title">
        <div className="section-heading"><div><h2 id="course-performance-title">Course performance</h2><p>Volume, seat usage, outcome closure, and certificates by course.</p></div></div>
        {report.courses.length ? <div className="table-wrap"><table><thead><tr><th>Course</th><th>Sessions</th><th>Enrollment</th><th>Utilization</th><th>Outcomes complete</th><th>Certificates</th></tr></thead><tbody>{report.courses.map((row) => <tr key={row.id}><td><span className="code">{row.code}</span><span className="cell-title">{row.title}</span></td><td>{row.sessions}</td><td>{row.enrolled}/{row.capacity}</td><td>{row.utilization === null ? '—' : formatPercent(row.utilization)}</td><td>{row.completedOutcomes}</td><td>{row.certificates}</td></tr>)}</tbody></table></div> : <EmptyState>No course delivery activity is available.</EmptyState>}
      </section>

      {mode === 'live' ? (
        <section className="workspace-section" aria-labelledby="scorecard-title">
          <div className="section-heading"><div><h2 id="scorecard-title">Channels, PnL and participant feedback</h2><p>All dates and all records your role sees. The filters above do not change this section.</p></div></div>
          <h3 className="report-subheading">Leads by channel</h3>
          {channels.some((row) => row.leads) ? <div className="table-wrap"><table><thead><tr><th>Channel</th><th>Leads</th><th>Open</th><th>Won</th><th>Lost</th><th>Conversion</th></tr></thead><tbody>{channels.map((row) => <tr key={row.key}><td className="cell-strong">{row.label}</td><td>{row.leads}</td><td>{row.open}</td><td>{row.won}</td><td>{row.lost}</td><td>{row.conversion === null ? '—' : formatPercent(row.conversion)}</td></tr>)}</tbody></table></div> : <EmptyState>No leads are recorded yet.</EmptyState>}
          {canViewPnl(profile) ? <>
            <h3 className="report-subheading">Signed session PnL</h3>
            {pnlTotals.some((row) => row.signed || row.waiting) ? <div className="table-wrap"><table><thead><tr><th>Currency</th><th>Signed sessions</th><th>Revenue</th><th>Costs</th><th>Margin</th><th>Margin %</th><th>Waiting for sign-off</th></tr></thead><tbody>{pnlTotals.map((row) => <tr key={row.currency}><td className="code">{row.currency}</td><td>{row.signed}</td><td>{formatMoney(row.revenue, row.currency)}</td><td>{formatMoney(row.cost, row.currency)}</td><td>{formatMoney(row.margin, row.currency)}</td><td>{row.marginPercent === null ? '—' : formatPercent(row.marginPercent)}</td><td>{row.waiting ? <Link className="table-link" href="/pnl">{row.waiting}</Link> : 0}</td></tr>)}</tbody></table></div> : <EmptyState>No session PnL is signed or waiting for sign-off yet.</EmptyState>}
          </> : null}
          {satisfaction ? <>
            <h3 className="report-subheading">Participant feedback</h3>
            {satisfaction.responses ? <dl className="report-coverage-grid"><div><dt>Survey answers</dt><dd>{satisfaction.responses}</dd></div><div><dt>Sessions with answers</dt><dd>{satisfaction.sessions}</dd></div><div><dt>Course content</dt><dd>{formatRating(satisfaction.course)}</dd></div><div><dt>Trainer</dt><dd>{formatRating(satisfaction.trainer)}</dd></div><div><dt>Materials</dt><dd>{formatRating(satisfaction.materials)}</dd></div><div><dt>Venue or online setup</dt><dd>{formatRating(satisfaction.logistics)}</dd></div><div><dt>Net Promoter Score</dt><dd>{satisfaction.nps}</dd></div></dl> : <EmptyState>No participant has answered a survey yet.</EmptyState>}
          </> : null}
        </section>
      ) : null}

      <section className="report-detail-grid">
        <article className="workspace-section">
          <div className="section-heading"><div><h2>Trainer utilization</h2><p>Assigned delivery hours and roster demand.</p></div></div>
          {report.trainers.length ? <div className="table-wrap"><table><thead><tr><th>Trainer</th><th>Sessions</th><th>Hours</th><th>Enrolled</th><th>Waiting</th></tr></thead><tbody>{report.trainers.map((row) => <tr key={row.id}><td className="cell-strong">{row.name}</td><td>{row.sessions}</td><td>{row.deliveryHours.toFixed(1)}</td><td>{row.enrolled}</td><td>{row.waitlisted}</td></tr>)}</tbody></table></div> : <EmptyState>No trainer activity is available.</EmptyState>}
        </article>
        <article className="workspace-section">
          <div className="section-heading"><div><h2>Operational follow-up</h2><p>Full, waitlisted, or outcome-incomplete sessions requiring attention.</p></div></div>
          {report.followUps.length ? <div className="report-follow-up-list">{report.followUps.map((item) => {
            const content = <><div><span className="code">{displaySessionNumber(item.sessionNumber)}</span><strong>{item.course}</strong><span>{formatSessionDate(item.startsAt)} · {item.enrolled}/{item.capacity} seats</span></div><div><span className={`workflow-status status-${item.status}`}>{item.status.replaceAll('_', ' ')}</span><span>{item.waitlisted ? `${item.waitlisted} waiting` : `${item.pendingOutcomes} outcomes pending`}</span></div></>
            return mode === 'live' ? <Link className="report-follow-up" href={`/training/sessions/${item.id}`} key={item.id}>{content}</Link> : <div className="report-follow-up" key={item.id}>{content}</div>
          })}</div> : <EmptyState>No sessions currently need reporting follow-up.</EmptyState>}
        </article>
      </section>

      <details className="report-definitions"><summary>Metric definitions and source notes</summary><div><p><strong>Committed value</strong> sums participant count × unit price for Pending Operations, With Operations, Fulfillment, and Completed orders in the selected currency.</p><p><strong>Seat utilization</strong> divides enrolled, confirmed, completed, and no-show participants by non-cancelled session capacity.</p><p><strong>Outcome completion</strong> requires both attendance and assessment to be finalized for enrolled participants.</p><p><strong>Inquiry conversion</strong> divides Won inquiries by all closed Won or Lost inquiries.</p><p>Live values are calculated server-side from role-scoped Supabase tables. The catalogue currently contains {catalogue.courses.length} visible courses.</p></div></details>
      </>}
    </AppShell>
  )
}
