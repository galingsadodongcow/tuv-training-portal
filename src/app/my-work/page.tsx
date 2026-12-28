import { currentManilaDate, formatCalendarDay, sessionDateKey } from '@/features/delivery/calendar'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { FocusBox } from '@/components/ui/FocusBox'
import { openFromHref } from '@/features/records/open'
import { OpenButton } from '@/features/records/OpenButton'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { CoverNote } from '@/features/absence/CoverNote'
import { getBidRequests } from '@/features/bids/queries'
import { displayBidNumber, dueLabel, salesNextStep } from '@/features/bids/rules'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { lostItsSession, displayNumber, isOverdueInquiry, isUnassignedLead, LEAD_CHANNELS } from '@/features/sales/rules'
import { getTrainingCatalogue } from '@/features/training/queries'
import { getCancellationFollowups } from '@/features/delivery/followups'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displaySessionNumber, formatSessionDate, hasIncompleteOutcome } from '@/features/delivery/rules'
import { getEvaluations } from '@/features/evaluations/queries'
import { EVALUATION_LABELS, evaluationState } from '@/features/evaluations/rules'
import { getMarketingWorkspace } from '@/features/marketing/queries'
import { displayRequestNumber, isOpenRequest, WEBSHOP_GAP_LABELS, webshopRows, type WebshopGap } from '@/features/marketing/rules'
import { getSessionPnls } from '@/features/pnl/queries'
import { operationsReadiness } from '@/features/workspaces/derive'
import { filterWork, groupedLine, sortWork, WORK_COLUMNS, WORK_ORDERS, WORK_QUEUES, WORK_WHEN, workCounts, workValue, workWhen, type WorkItem, type WorkQueue, type WorkWhen } from '@/features/workspaces/myWork'
import { daysBetween } from '@/features/marketing/workspace'
import { getCurrentProfile } from '@/lib/auth/profile'
import { Notice } from '@/components/ui/Notice'
import { listHref, pageRows, readListState, sortRows } from '@/lib/listState'
import { canAssignLeads, canManageLead, canConfirmCosts, canConfirmRevenue, canManageMarketingAs, canViewMyWork, canViewPnl, canWriteSales } from '@/lib/permissions'

export const metadata = { title: 'My Work' }

const PATH = '/my-work'
const PAGE = 25
type Query = Record<string, string | undefined>

export default async function MyWorkPage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canViewMyWork(profile.role)) redirect('/?refused=1')
  const isOperations = profile.role === 'operations' || profile.role === 'administrator'
  const [workspace, catalogue, delivery, pnls, bids, evaluationData, marketing] = await Promise.all([
    getCommercialWorkspace('customers', 'inquiries', 'quotations', 'orders', 'profiles'),
    isOperations ? getTrainingCatalogue() : Promise.resolve(null),
    isOperations || canViewPnl(profile) || canManageMarketingAs(profile) ? getDeliveryWorkspace() : Promise.resolve(null),
    canViewPnl(profile) ? getSessionPnls() : Promise.resolve([]),
    canWriteSales(profile) ? getBidRequests() : Promise.resolve([]),
    isOperations ? getEvaluations() : Promise.resolve(null),
    canManageMarketingAs(profile) ? getMarketingWorkspace() : Promise.resolve(null),
  ])
  const today = currentManilaDate()
  const pendingHandoffs = isOperations ? workspace.orders.filter((item) => item.status === 'pending_operations') : []
  const activeDelivery = isOperations ? workspace.orders.filter((item) => ['with_operations', 'fulfillment'].includes(item.status)) : []
  const returnedOrders = profile.role === 'sales' || profile.role === 'administrator' ? workspace.orders.filter((item) => item.status === 'returned') : []
  const overdueFollowUps = profile.role === 'sales' || profile.role === 'administrator' ? workspace.inquiries.filter((item) => isOverdueInquiry(item, today) && canManageLead(profile, item.owner_id)) : []
  const waitingDiscounts = workspace.quotations.filter((item) => item.approval_status === 'pending')
  const unassignedLeads = canWriteSales(profile) ? workspace.inquiries.filter(isUnassignedLead) : []
  const readiness = catalogue ? operationsReadiness(catalogue) : []
  const pnlBySession = new Map(pnls.map((item) => [item.session_id, item]))
  const pnlActions = (delivery?.sessions ?? []).filter((item) => item.status === 'completed').flatMap((session) => {
    const pnl = pnlBySession.get(session.id)
    if (pnl?.status === 'signed') return []
    const missing = [
      canConfirmRevenue(profile) && !pnl?.revenue_confirmed_at ? 'revenue' : null,
      canConfirmCosts(profile) && !pnl?.costs_confirmed_at ? 'costs' : null,
    ].filter(Boolean)
    return missing.length ? [{ session, missing: missing.join(' and '), reason: pnl?.return_reason }] : []
  })
  const inquiryById = new Map(workspace.inquiries.map((item) => [item.id, item]))
  const bidActions = bids.flatMap((bid) => {
    const nextStep = salesNextStep(bid)
    return nextStep ? [{ bid, nextStep, due: dueLabel(bid, today), customerId: inquiryById.get(bid.inquiry_id)?.customer_id }] : []
  })
  const evaluationActions = evaluationData && delivery ? delivery.sessions.filter((item) => item.status === 'completed').flatMap((session) => {
    const state = evaluationState(evaluationData.evaluations.find((item) => item.session_id === session.id), today)
    return state === 'completed' ? [] : [{ session, state }]
  }) : []
  const webshopActions = marketing && delivery ? webshopRows(delivery.sessions, marketing, new Date()).filter((row) => row.gaps.length) : []
  const marketingRequests = marketing ? marketing.requests.filter(isOpenRequest) : []
  const deliveryExceptions = isOperations && delivery ? delivery.sessions.filter((session) => session.status === 'in_progress' && delivery.participants.some((participant) => participant.session_id === session.id && hasIncompleteOutcome(participant))) : []
  const deliveryWaitlist = isOperations && delivery ? delivery.participants.filter((item) => item.status === 'waitlisted') : []
  const customerName = new Map(workspace.customers.map((item) => [item.id, item.name]))
  const profileName = new Map(workspace.profiles.map((item) => [item.id, item.full_name]))
  const courseTitle = new Map((delivery?.courses ?? []).map((item) => [item.id, item.title]))
  const person = (id: string | null | undefined) => !id ? 'Unassigned' : id === profile.id ? 'You' : profileName.get(id) ?? 'A colleague'
  const sessionLabel = (session: { session_number: number; course_id: string; starts_at: string; ends_at: string }) => ({ what: displaySessionNumber(session.session_number), context: `${courseTitle.get(session.course_id) ?? 'Course'} · ${formatSessionDate(session.starts_at)}`, since: session.ends_at })

  const items: WorkItem[] = []
  const add = (item: Omit<WorkItem, 'waiting' | 'since'> & { waiting?: boolean; since?: string | null }) => items.push({ waiting: false, since: null, ...item })

  // People released by a cancelled session, or left on the waitlist of a completed one. Operations rebooks or closes. The Sales owner of the order follows.
  const openFollowups = ((await getCancellationFollowups()) ?? []).filter((item) => item.followup_status === 'open')
  const followupsBySession = new Map<string, typeof openFollowups>()
  for (const item of openFollowups) followupsBySession.set(item.session_id, [...(followupsBySession.get(item.session_id) ?? []), item])
  for (const [sessionId, rows] of followupsBySession) {
    const first = rows[0]
    const label = { what: displaySessionNumber(first.session_number), context: `${first.course_name} · ${formatSessionDate(first.starts_at)} · ${first.cancellation_reason ? 'cancelled' : 'completed with a waitlist'}` }
    const since = rows.map((row) => row.released_at).sort()[0]
    const customers = [...new Set(rows.map((row) => row.customer_name).filter(Boolean))].slice(0, 3).join(', ')
    if (isOperations) add({
      id: `cancel-followup-${sessionId}`, queue: 'delivery', ...label, owner: 'Operations', due: null, since,
      why: `${groupedLine(rows.length, 'released person needs', 'released people need')} a rebooking or a closing note${customers ? ` (${customers})` : ''}.`,
      action: 'Open follow-up', href: `/training/sessions/${sessionId}?tab=participants`,
    })
    const mine = rows.filter((row) => row.sales_owner_id === profile.id && row.order_id)
    if (profile.role === 'sales' && mine.length) add({
      id: `cancel-order-${sessionId}`, queue: 'sales', ...label, owner: 'Operations', due: null, since, waiting: true,
      why: `The session was ${first.cancellation_reason ? 'cancelled' : 'completed'}. ${groupedLine(mine.length, 'participant of your order was', 'participants of your order were')} released${first.cancellation_reason ? '' : ' from the waitlist'}. Operations rebooks. Tell the customer and review the order.`,
      action: 'Open the order', href: `/sales/orders/${mine[0].order_id}`,
    })
  }

  for (const inquiry of unassignedLeads) add({
    id: `lead-${inquiry.id}`, queue: 'leads', what: displayNumber('INQ', inquiry.inquiry_number),
    context: `${customerName.get(inquiry.customer_id) ?? 'Customer'} · ${inquiry.channel ? LEAD_CHANNELS[inquiry.channel] : 'Channel not recorded'}`,
    why: 'The lead has no Sales owner.', owner: canAssignLeads(profile) ? 'You, to assign' : 'Any sales rep', due: inquiry.follow_up_on, since: inquiry.created_at,
    action: canAssignLeads(profile) ? 'Assign owner' : 'Open and take', href: `/leads/${inquiry.id}`,
  })
  for (const order of returnedOrders) add({
    id: `returned-${order.id}`, queue: 'sales', what: displayNumber('ORD', order.order_number), context: customerName.get(order.customer_id) ?? null,
    why: `Returned: ${order.operations_note ?? 'Correct and resend the handoff.'}`, owner: person(order.sales_owner_id), due: null, since: order.handoff_sent_at ?? order.created_at, action: 'Correct the order', href: `/sales/orders/${order.id}`, onPage: true,
  })
  // Each quotation and order of Sales stands under To do while Sales holds the next step, and under Waiting while a colleague holds it.
  const sells = profile.role === 'sales' || profile.role === 'administrator'
  const orderedQuotations = new Set(workspace.orders.map((item) => item.quotation_id))
  for (const quotation of sells ? workspace.quotations : []) {
    const label = { queue: 'quotations' as const, what: displayNumber('Q', quotation.quotation_number), context: customerName.get(quotation.customer_id) ?? null, owner: person(quotation.owner_id), due: null, since: quotation.created_at, href: `/sales/quotes/${quotation.id}` }
    if (quotation.status === 'draft' && quotation.approval_status === 'rejected') add({ id: `rejected-${quotation.id}`, ...label, why: 'A Manager rejected the price. Read the reason, correct the quotation and submit it again.', action: 'Correct the quotation', onPage: true })
    if (quotation.status === 'accepted' && !orderedQuotations.has(quotation.id)) add({ id: `accepted-${quotation.id}`, ...label, why: 'The customer accepted. Create the order.', action: 'Create the order' })
  }
  for (const order of sells ? workspace.orders : []) {
    const label = { what: displayNumber('ORD', order.order_number), context: customerName.get(order.customer_id) ?? null, since: order.handoff_sent_at ?? order.created_at, href: `/sales/orders/${order.id}`, action: 'Open the order' }
    if (order.status === 'draft') add({ id: `prepare-${order.id}`, queue: 'quotations', ...label, why: `${order.contact_id ? '' : 'The customer contact is missing. '}Fill in the handoff facts and send the order to Operations.`, owner: person(order.sales_owner_id), due: order.requested_start_date, action: 'Prepare the order', onPage: true })
    // An administrator already reads these under the handoffs of Operations.
    if (order.status === 'pending_operations' && !isOperations) add({ id: `sent-${order.id}`, queue: 'fulfillment', ...label, why: 'Sent to Operations. Not accepted yet.', owner: order.operations_target_id ? person(order.operations_target_id) : 'Operations', due: null, waiting: true })
  }
  for (const inquiry of overdueFollowUps) add({
    id: `follow-${inquiry.id}`, queue: 'sales', what: displayNumber('INQ', inquiry.inquiry_number), context: customerName.get(inquiry.customer_id) ?? null,
    why: inquiry.next_action ?? 'The follow-up date has passed. Set the next action and a new date on the lead.', owner: person(inquiry.owner_id), due: inquiry.follow_up_on, since: inquiry.created_at, action: 'Open the lead', href: `/leads/${inquiry.id}`,
  })
  for (const { bid, nextStep, customerId } of bidActions) add({
    id: `bid-${bid.id}`, queue: 'bids', what: displayBidNumber(bid), context: customerId ? customerName.get(customerId) ?? null : null,
    why: bid.status === 'drafting' && bid.return_reason ? `${nextStep}. Returned: ${bid.return_reason}` : nextStep, owner: 'Sales', due: bid.due_on, since: bid.created_at, action: 'Open the request', href: `/rfq/${bid.id}`,
  })
  for (const order of pendingHandoffs) add({
    id: `handoff-${order.id}`, queue: 'handoffs', what: displayNumber('ORD', order.order_number),
    context: `${customerName.get(order.customer_id) ?? 'Customer'} · from ${profileName.get(order.sales_owner_id) ?? 'Sales'} · requested start ${order.requested_start_date ?? 'not set'}`,
    why: order.operations_target_id === profile.id ? 'Sales sent this order to you. Accept it or return it with one reason.'
      : order.operations_target_id ? `Sales sent this order to ${profileName.get(order.operations_target_id) ?? 'a colleague'}. Take it over with a reason when that person is away.`
        : 'Sales sent this order to the shared Operations queue. Accept it or return it with one reason.',
    owner: order.operations_target_id ? profileName.get(order.operations_target_id) ?? 'Operations' : 'Operations', due: null, since: order.handoff_sent_at ?? order.created_at, action: 'Review handoff', href: `/sales/orders/${order.id}`,
  })
  for (const session of deliveryExceptions) add({
    id: `outcome-${session.id}`, queue: 'delivery', ...sessionLabel(session), since: session.starts_at, why: 'Attendance or assessment is missing for at least one participant.', owner: 'Operations', due: null,
    action: 'Open the attendance sheet', href: `/training/sessions/${session.id}?tab=attendance`,
  })
  if (delivery) {
    // The work came in with the first person on the waitlist, not with the session.
    const waiting = new Map<string, { count: number; since: string }>()
    for (const { session_id: sessionId, created_at: joined } of deliveryWaitlist) if (sessionId) {
      const known = waiting.get(sessionId)
      waiting.set(sessionId, { count: (known?.count ?? 0) + 1, since: known && known.since < joined ? known.since : joined })
    }
    for (const [sessionId, { count, since }] of waiting) {
      const session = delivery.sessions.find((item) => item.id === sessionId)
      if (session) add({
        id: `waitlist-${sessionId}`, queue: 'delivery', ...sessionLabel(session), since, why: `${groupedLine(count, 'person is', 'people are')} on the waitlist. Free a seat or move them to another session.`, owner: 'Operations',
        due: sessionDateKey(session) >= today ? sessionDateKey(session) : null, action: 'Open participants', href: `/training/sessions/${session.id}?tab=participants`,
      })
    }
  }
  for (const { session, missing, reason } of pnlActions) add({
    id: `pnl-${session.id}`, queue: 'pnl', ...sessionLabel(session), why: `Confirm ${missing}.${reason ? ` Returned: ${reason}` : ''}`, owner: 'You', due: null, action: 'Open the PnL', href: `/pnl/${session.id}`,
  })
  for (const { session, state } of evaluationActions) add({
    id: `evaluation-${session.id}`, queue: 'evaluations', ...sessionLabel(session),
    why: `${EVALUATION_LABELS[state]}. ${state === 'not_started' ? 'Open the survey' : state === 'collecting' ? 'Wait for answers, then evaluate' : 'Record the evaluation'}.`,
    owner: 'Operations', due: null, action: 'Open the evaluation', href: `/evaluations/${session.id}`, waiting: state === 'collecting',
  })
  for (const request of marketingRequests) add({
    id: `request-${request.id}`, queue: 'marketing', what: displayRequestNumber(request.request_number), context: request.title,
    waiting: request.status === 'awaiting_info',
    why: request.status === 'awaiting_info' ? `Marketing waits for information${request.response_note ? `: ${request.response_note}` : '.'}` : request.session_id ? 'A public session changed. Copy the change to the webshop.' : `${profileName.get(request.requested_by) ?? 'A colleague'} asked Marketing for support.`,
    owner: request.status === 'awaiting_info' ? person(request.requested_by) : 'Marketing', due: request.needed_by, since: request.created_at, action: 'Open the request', href: `/marketing/requests/${request.id}`,
  })
  // One line per kind of webshop work, with a count. The Marketing workspace holds the full list.
  for (const gap of ['listing', 'product', 'dates', 'remove'] as WebshopGap[]) {
    const rows = webshopActions.filter((row) => row.gaps.includes(gap))
    if (!rows.length) continue
    const first = rows.map((row) => sessionDateKey(row.session)).sort()[0]
    add({
      id: `webshop-${gap}`, queue: 'marketing', what: groupedLine(rows.length, 'public session', 'public sessions'), context: `Earliest starts ${formatCalendarDay(first, { month: 'short', day: 'numeric', year: 'numeric' })}`,
      why: `${WEBSHOP_GAP_LABELS[gap]}.`, owner: 'Marketing', due: null, action: 'Open the webshop list', href: `/marketing?tab=webshop&gap=${gap}`,
    })
  }
  const unpriced = readiness.filter((item) => item.id.startsWith('course-'))
  const unqualified = readiness.filter((item) => item.id.startsWith('trainer-'))
  if (unpriced.length) add({ id: 'setup-prices', queue: 'setup', what: groupedLine(unpriced.length, 'active course', 'active courses'), context: unpriced.slice(0, 3).map((item) => item.item).join(', ') + (unpriced.length > 3 ? ' and more' : ''), why: 'No active standard price. Sales cannot quote these courses.', owner: 'Administrator', due: null, action: 'Open standard prices', href: '/administration?tab=catalogue&view=prices' })
  if (unqualified.length) add({ id: 'setup-trainers', queue: 'setup', what: groupedLine(unqualified.length, 'active trainer', 'active trainers'), context: unqualified.slice(0, 3).map((item) => item.item).join(', ') + (unqualified.length > 3 ? ' and more' : ''), why: 'No course qualification on record. These trainers cannot be scheduled.', owner: 'Administrator', due: null, action: 'Open qualifications', href: '/administration?tab=trainers&view=qualifications' })
  for (const item of readiness.filter((entry) => !entry.id.startsWith('course-') && !entry.id.startsWith('trainer-'))) add({ id: `setup-${item.id}`, queue: 'setup', what: item.item, context: null, why: item.reason, owner: 'Administrator', due: null, action: 'Open venues', href: '/administration?tab=venues' })

  // Work that is with someone else, and the orders Operations holds.
  for (const quotation of waitingDiscounts) add({
    id: `discount-${quotation.id}`, queue: 'approvals', what: displayNumber('Q', quotation.quotation_number), context: customerName.get(quotation.customer_id) ?? null,
    why: quotation.approval_basis === 'complimentary' ? 'Complimentary training waits for approval.' : quotation.approval_basis === 'no_list_price' ? 'A price without an approved list price waits for approval.' : `An effective discount of ${Number(quotation.effective_discount_percent ?? quotation.discount_percent)}% waits for approval.`, owner: 'Manager', due: quotation.valid_until, since: quotation.created_at, action: 'Open the quotation', href: `/sales/quotes/${quotation.id}`, waiting: true,
  })
  for (const order of activeDelivery) {
    const lost = Boolean(delivery) && lostItsSession(delivery!.orderLines.filter((line) => line.order_id === order.id), delivery!.sessions, delivery!.reservations)
    add({
      id: `active-${order.id}`, queue: 'fulfillment', what: displayNumber('ORD', order.order_number), context: `${customerName.get(order.customer_id) ?? 'Customer'} · requested start ${order.requested_start_date ?? 'not set'}`,
      why: lost ? 'The session was cancelled. Agree on new dates with the customer and book the line again.' : order.status === 'fulfillment' ? 'Training is being delivered. Complete the order after the last session.' : 'Accepted by Operations. Schedule the lines and start fulfillment.', owner: order.operations_owner_id ? person(order.operations_owner_id) : 'Operations', due: null, since: order.handoff_sent_at ?? order.created_at, action: 'Open the order', href: `/sales/orders/${order.id}`,
      // An accepted order needs a schedule from Operations. In delivery it only waits for the training days.
      waiting: order.status === 'fulfillment' && !lost,
    })
  }

  const view = query.view === 'waiting' ? 'waiting' : 'todo'
  const todo = items.filter((item) => !item.waiting)
  const waitingItems = items.filter((item) => item.waiting)
  const scope = view === 'waiting' ? waitingItems : todo
  const counts = workCounts(scope, today)
  const queue = query.queue && query.queue in WORK_QUEUES ? query.queue : ''
  const when = query.when && query.when in WORK_WHEN ? query.when : ''
  const place: Query = { view: view === 'waiting' ? 'waiting' : undefined, queue, when, q: query.q, sort: query.sort, dir: query.dir, page: query.page }
  const shown = sortWork(filterWork(scope, { queue, when, search: query.q }, today), today)
  const state = readListState(query, WORK_COLUMNS, { sort: 'due', dir: 'asc' })
  const page = pageRows(sortRows(shown, (item) => workValue(item, state.sort), state.dir), state.page, PAGE)
  const sortProps = { path: PATH, query: place, state }
  const filtered = Boolean(queue || when || query.q)
  const dueCell = (item: WorkItem) => {
    if (!item.due) return <span className="muted">No date</span>
    const days = daysBetween(today, item.due)
    const state = workWhen(item, today)
    return <><span className={state === 'overdue' ? 'attention attention-blocked' : state === 'today' ? 'attention attention-risk' : undefined}>{state === 'overdue' ? `${-days} ${days === -1 ? 'day' : 'days'} overdue` : state === 'today' ? 'Due today' : days === 1 ? 'Tomorrow' : `In ${days} days`}</span><span className="cell-subtitle">{formatCalendarDay(item.due, { month: 'short', day: 'numeric', year: 'numeric' })}</span></>
  }
  const queuesHere = (Object.keys(WORK_QUEUES) as WorkQueue[]).filter((key) => counts.queue[key])

  // The one item to start with: the most urgent one of the list as it is filtered now, in every order of the list.
  const first = view === 'todo' ? shown[0] : undefined
  const panel = (item: WorkItem) => item.onPage ? undefined : openFromHref(item.href) ?? undefined

  return (
    <AppShell profile={profile} active="my-work">
      <Notice message={query.message} error={query.error} />
      <div className="page-heading">
        <div><h1>{view === 'waiting' ? 'Waiting on others' : 'To do'}</h1><p>{view === 'waiting' ? 'A colleague or the customer holds the next step.' : 'An item leaves the list when its work is done.'}</p></div>
        <nav className="tabs" aria-label="My Work views">
          <Link href={PATH} className={`tab${view === 'todo' ? ' tab-active' : ''}`} aria-current={view === 'todo' ? 'page' : undefined}>To do <span className="tab-count">{todo.length}</span></Link>
          <Link href={`${PATH}?view=waiting`} className={`tab${view === 'waiting' ? ' tab-active' : ''}`} aria-current={view === 'waiting' ? 'page' : undefined}>Waiting on others <span className="tab-count">{waitingItems.length}</span></Link>
        </nav>
      </div>
      <CoverNote profile={profile} names={profileName} scopes={['sales', 'operations', 'marketing']} />

      <FocusBox
        label="By due date"
        figures={(Object.keys(WORK_WHEN) as WorkWhen[]).map((key) => ({ key, label: WORK_WHEN[key], value: counts.when[key], href: listHref(PATH, place, { when: when === key ? undefined : key, page: undefined }), current: when === key, urgent: key === 'overdue' }))}
        first={first ? { title: 'Do first', what: first.what, context: first.context, why: first.why, action: first.action, href: first.href, open: panel(first) } : undefined}
      >
        {queuesHere.length > 1 ? <nav className="summary-line" aria-label="By kind of work">
          {queuesHere.map((key) => <Link key={key} className={`summary-item${queue === key ? ' summary-item-active' : ''}`} aria-current={queue === key ? 'true' : undefined} href={listHref(PATH, place, { queue: queue === key ? undefined : key, page: undefined })} scroll={false}><strong>{counts.queue[key]}</strong> {WORK_QUEUES[key]}</Link>)}
        </nav> : null}
      </FocusBox>

      <section className="workspace-section" aria-labelledby="work-title">
        <h2 id="work-title" className="sr-only">Work list</h2>
        <AutoFilters path={PATH} keep={{ view: place.view, queue, when }} label="Find work">
          <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Number, customer, course, reason" /></label>
          <SortSelect state={state} usual="due.asc" choices={WORK_ORDERS} />
          {filtered ? <Link className="button button-secondary" href={listHref(PATH, { view: place.view, sort: query.sort, dir: query.dir })}>Reset</Link> : null}
        </AutoFilters>
        {page.total === 0 ? <EmptyState>{scope.length === 0 ? (view === 'waiting' ? 'Nothing is waiting on someone else.' : 'Nothing needs you now.') : 'No item matches this view.'}</EmptyState> : (
          <>
            <div className="table-wrap"><table className="stack-table work-table record-table"><thead><tr><th scope="col"><span className="sr-only">Show</span></th><SortHeader {...sortProps} column="due" kind="due">Due</SortHeader><SortHeader {...sortProps} column="record">Record</SortHeader><th scope="col">Why</th><SortHeader {...sortProps} column="owner" className="col-extra">Next step with</SortHeader><th scope="col">Where</th></tr></thead><tbody>
              {page.rows.map((item) => {
                const record = openFromHref(item.href)
                return <tr key={item.id} data-open={record ?? undefined}>
                  <td className="cell-open">{record ? <OpenButton open={record} label={item.what} /> : null}</td>
                  <td data-label="Due" className="cell-nowrap">{dueCell(item)}</td>
                  <td data-label="Record"><span className="cell-title">{item.what}</span>{item.context ? <span className="cell-subtitle">{item.context}</span> : null}</td>
                  <td data-label="Why">{item.why}</td>
                  <td data-label="Next step with" className="col-extra">{item.owner}</td>
                  <td data-label="Where" className="cell-nowrap"><Link className="table-link" href={item.href} data-open={panel(item)} aria-label={`${item.action}: ${item.what}`}>{item.action}</Link></td>
                </tr>
              })}
            </tbody></table></div>
            <Pager path={PATH} query={place} page={page} noun="items" />
          </>
        )}
      </section>
    </AppShell>
  )
}
