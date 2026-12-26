import { nameKey } from '../customers/customerList'
import { seminarNumber, webshopLink } from '../delivery/sessionView'

export type QualityArea = 'catalogue' | 'trainers' | 'customers' | 'commercial' | 'marketing'
export type Severity = 'high' | 'medium' | 'low'
export type FindingClass = 'defect' | 'missing' | 'historical' | 'duplicate' | 'optional' | 'validate'

export const AREA_LABELS: Record<QualityArea, string> = { catalogue: 'Training catalogue', trainers: 'Trainers and scheduling', customers: 'Customers', commercial: 'Commercial records', marketing: 'Marketing records' }
export const AREAS = Object.keys(AREA_LABELS) as QualityArea[]
export const SEVERITY_LABELS: Record<Severity, string> = { high: 'High', medium: 'Medium', low: 'Low' }
export const CLASS_LABELS: Record<FindingClass, string> = {
  defect: 'Confirmed data defect',
  missing: 'Missing business information',
  historical: 'Historical exception',
  duplicate: 'Potential duplicate',
  optional: 'Optional information',
  validate: 'Requires business validation',
}

export interface QualityRecord {
  id: string
  /** The number or code people know the record by. */
  ref: string
  label: string
  /** Where the record is corrected. */
  href: string
  detail?: string
  /** A date key when the gap has a date that matters, such as the first training day. */
  due?: string | null
}

export interface Finding {
  key: string
  area: QualityArea
  title: string
  severity: Severity
  cls: FindingClass
  department: string
  impact: string
  action: string
  records: QualityRecord[]
}

export interface QualityData {
  courses: { id: string; code: string; title: string; category_id: string | null; duration_minutes: number | null; default_capacity: number | null; default_min_participants: number | null; is_active: boolean; webshop_url: string | null }[]
  categories: { id: string; is_active: boolean }[]
  prices: { course_id: string; is_active: boolean }[]
  trainers: { id: string; name: string; is_active: boolean }[]
  qualifications: { trainer_id: string; course_id: string; qualified_until: string | null; is_active: boolean }[]
  sessions: { id: string; session_number: string; course_id: string; trainer_id: string | null; status: string; offering_type: string; publication_status: string; starts_on: string }[]
  blocks: { session_id: string; trainer_id: string | null; starts_at: string; ends_at: string }[]
  customers: { id: string; name: string; status: string; sap_customer_number: string | null }[]
  contacts: { id: string; customer_id: string; full_name: string; email: string | null; phone: string | null; is_active: boolean }[]
  leads: { id: string; inquiry_number: string; customer_id: string; owner_id: string | null; status: string; channel: string | null; follow_up_on: string | null }[]
  quotations: { id: string; quotation_number: string; status: string; lines: number }[]
  orders: { id: string; order_number: string; customer_id: string; status: string }[]
  sessionListings: { session_id: string; docebo_id: string | null; discrepancy_status?: string | null }[]
  courseListings: { course_id: string; pimcore_id: string | null; discrepancy_status?: string | null }[]
  /** Null when the database has no campaign records yet. */
  campaigns: { id: string; code: string; name: string; status: string; owner_id: string | null; tracking_url: string | null; utm_campaign: string | null }[] | null
  /** Leads that carry a campaign. Null when the database has no campaign records yet. */
  leadsWithCampaign: string[] | null
}

const OPEN_LEAD = ['new', 'qualified', 'quoted']
const LIVE_SESSION = ['scheduled', 'open', 'in_progress']
const q = (value: string) => encodeURIComponent(value)

function duplicates<Row>(rows: Row[], key: (row: Row) => string): Row[][] {
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    const value = key(row)
    if (!value) continue
    groups.set(value, [...(groups.get(value) ?? []), row])
  }
  return [...groups.values()].filter((group) => group.length > 1)
}

/**
 * Every finding the portal is able to derive from its own records. Nothing here changes a record.
 * A finding with no records is left out. `today` is the Philippine business date.
 */
export function deriveFindings(data: QualityData, today: string): Finding[] {
  const findings: Finding[] = []
  const add = (finding: Finding) => { if (finding.records.length) findings.push(finding) }

  const activeCourses = data.courses.filter((course) => course.is_active)
  const course = new Map(data.courses.map((item) => [item.id, item]))
  const activeTrainer = new Set(data.trainers.filter((item) => item.is_active).map((item) => item.id))
  const trainerName = new Map(data.trainers.map((item) => [item.id, item.name]))
  const valid = data.qualifications.filter((item) => item.is_active && activeTrainer.has(item.trainer_id) && (!item.qualified_until || item.qualified_until >= today))
  const qualifiedPerCourse = new Map<string, Set<string>>()
  for (const item of valid) qualifiedPerCourse.set(item.course_id, (qualifiedPerCourse.get(item.course_id) ?? new Set()).add(item.trainer_id))
  const courseRecord = (item: QualityData['courses'][number], view: string, detail?: string): QualityRecord => ({ id: item.id, ref: item.code, label: item.title, href: `/administration?tab=catalogue&view=${view}&q=${q(item.code)}`, detail })
  const upcoming = data.sessions.filter((session) => LIVE_SESSION.includes(session.status) && session.starts_on >= today)
  const sessionRecord = (session: QualityData['sessions'][number], detail?: string): QualityRecord => ({ id: session.id, ref: session.session_number, label: course.get(session.course_id)?.title ?? 'Course', href: `/training/sessions/${session.id}`, detail, due: session.starts_on })

  // Training catalogue
  add({
    key: 'course-no-trainer', area: 'catalogue', title: 'Courses without a qualified trainer', severity: 'high', cls: 'missing', department: 'Operations',
    impact: 'The portal refuses a trainer for a session of these courses, so no session is fully planned.',
    action: 'Record which trainers are qualified for each course.',
    records: activeCourses.filter((item) => !qualifiedPerCourse.get(item.id)?.size).map((item) => ({ ...courseRecord(item, 'courses'), href: `/administration?tab=trainers&view=qualifications&q=${q(item.code)}` })),
  })
  const priced = new Set(data.prices.filter((item) => item.is_active).map((item) => item.course_id))
  add({
    key: 'course-no-price', area: 'catalogue', title: 'Courses without an active standard price', severity: 'high', cls: 'missing', department: 'Commercial owner',
    impact: 'A quotation line for these courses has no standard price to start from.',
    action: 'Record the standard price per learning type.',
    records: activeCourses.filter((item) => !priced.has(item.id)).map((item) => courseRecord(item, 'prices')),
  })
  const activeCategory = new Set(data.categories.filter((item) => item.is_active).map((item) => item.id))
  add({
    key: 'course-category', area: 'catalogue', title: 'Courses without a valid category', severity: 'medium', cls: 'defect', department: 'Operations',
    impact: 'The course falls out of category filters and category reports.',
    action: 'Choose an active category for the course.',
    records: activeCourses.filter((item) => !item.category_id || !activeCategory.has(item.category_id)).map((item) => courseRecord(item, 'courses')),
  })
  add({
    key: 'course-code-placeholder', area: 'catalogue', title: 'Courses with a placeholder code and no final seminar number', severity: 'medium', cls: 'validate', department: 'Marketing',
    impact: 'The seminar number on the webshop and the portal code differ until the final number is recorded.',
    action: 'Replace the placeholder with the final seminar number.',
    records: activeCourses.filter((item) => !seminarNumber(item)).map((item) => courseRecord(item, 'courses')),
  })
  add({
    key: 'course-no-webshop', area: 'catalogue', title: 'Courses without a webshop link', severity: 'medium', cls: 'missing', department: 'Marketing',
    impact: 'Sales and Marketing have no link to send for the course.',
    action: 'Record the https link of the webshop product.',
    records: activeCourses.filter((item) => !webshopLink(item)).map((item) => ({ ...courseRecord(item, 'courses'), href: `/marketing?tab=products&q=${q(item.code)}` })),
  })
  add({
    key: 'course-duration', area: 'catalogue', title: 'Courses with an invalid duration', severity: 'low', cls: 'defect', department: 'Operations',
    impact: 'New sessions start from a wrong length.',
    action: 'Correct the duration of the course.',
    records: activeCourses.filter((item) => !item.duration_minutes || item.duration_minutes <= 0).map((item) => courseRecord(item, 'courses')),
  })
  add({
    key: 'course-minimum', area: 'catalogue', title: 'Courses with an invalid minimum or capacity', severity: 'medium', cls: 'defect', department: 'Operations',
    impact: 'Promotion urgency and the go or no-go check have no valid basis for new sessions.',
    action: 'Set a minimum of at least 1 and at most the capacity.',
    records: activeCourses
      .filter((item) => !item.default_min_participants || item.default_min_participants <= 0 || !item.default_capacity || item.default_capacity <= 0 || item.default_min_participants > item.default_capacity)
      .map((item) => courseRecord(item, 'courses', `Minimum ${item.default_min_participants ?? 'none'}, capacity ${item.default_capacity ?? 'none'}`)),
  })
  add({
    key: 'course-duplicate', area: 'catalogue', title: 'Courses with the same title', severity: 'low', cls: 'duplicate', department: 'Operations',
    impact: 'People pick the wrong course, and figures split over two records.',
    action: 'Check both records. Deactivate one only after a person confirms a duplicate.',
    records: duplicates(activeCourses, (item) => nameKey(item.title)).flat().map((item) => courseRecord(item, 'courses')),
  })

  // Trainers and scheduling
  const qualifiedTrainers = new Set(data.qualifications.filter((item) => item.is_active).map((item) => item.trainer_id))
  const trainerRecord = (id: string, detail?: string): QualityRecord => ({ id, ref: trainerName.get(id) ?? 'Trainer', label: '', href: `/administration?tab=trainers&view=trainers&q=${q(trainerName.get(id) ?? '')}`, detail })
  add({
    key: 'trainer-no-qualification', area: 'trainers', title: 'Active trainers without a qualification', severity: 'medium', cls: 'missing', department: 'Operations',
    impact: 'The trainer is not offered for any session.',
    action: 'Record the courses the trainer is qualified for, or deactivate the trainer.',
    records: data.trainers.filter((item) => item.is_active && !qualifiedTrainers.has(item.id)).map((item) => trainerRecord(item.id)),
  })
  add({
    key: 'qualification-expired', area: 'trainers', title: 'Expired trainer qualifications', severity: 'medium', cls: 'validate', department: 'Operations',
    impact: 'The trainer is refused for new sessions of the course.',
    action: 'Record the renewed date, or deactivate the qualification.',
    records: data.qualifications
      .filter((item) => item.is_active && activeTrainer.has(item.trainer_id) && item.qualified_until && item.qualified_until < today)
      .map((item) => ({ id: `${item.trainer_id}|${item.course_id}`, ref: trainerName.get(item.trainer_id) ?? 'Trainer', label: course.get(item.course_id)?.title ?? 'Course', href: `/administration?tab=trainers&view=qualifications&q=${q(trainerName.get(item.trainer_id) ?? '')}`, detail: `Qualified until ${item.qualified_until}`, due: item.qualified_until })),
  })
  add({
    key: 'session-inactive-trainer', area: 'trainers', title: 'Upcoming sessions with an inactive trainer', severity: 'high', cls: 'defect', department: 'Operations',
    impact: 'The session shows a trainer who no longer delivers.',
    action: 'Assign another qualified trainer.',
    records: upcoming.filter((session) => session.trainer_id && !activeTrainer.has(session.trainer_id)).map((session) => sessionRecord(session, trainerName.get(session.trainer_id as string))),
  })
  add({
    key: 'session-no-trainer', area: 'trainers', title: 'Upcoming sessions without a trainer', severity: 'medium', cls: 'missing', department: 'Operations',
    impact: 'The session is not ready to run. Trainer hours and utilization stay empty.',
    action: 'Assign a qualified trainer before the first training day.',
    records: upcoming.filter((session) => !session.trainer_id).map((session) => sessionRecord(session)),
  })
  const liveSession = new Map(upcoming.map((session) => [session.id, session]))
  const perTrainer = new Map<string, QualityData['blocks']>()
  for (const block of data.blocks) {
    if (!block.trainer_id || !liveSession.has(block.session_id)) continue
    perTrainer.set(block.trainer_id, [...(perTrainer.get(block.trainer_id) ?? []), block])
  }
  const clashes = new Map<string, QualityRecord>()
  for (const [trainerId, blocks] of perTrainer) {
    const sorted = [...blocks].sort((a, b) => a.starts_at.localeCompare(b.starts_at))
    for (let index = 1; index < sorted.length; index += 1) {
      const before = sorted[index - 1]
      const current = sorted[index]
      if (current.session_id === before.session_id || current.starts_at >= before.ends_at) continue
      for (const block of [before, current]) {
        const session = liveSession.get(block.session_id)
        if (session) clashes.set(`${trainerId}|${session.id}`, sessionRecord(session, `${trainerName.get(trainerId) ?? 'Trainer'} is on two sessions at one time`))
      }
    }
  }
  add({
    key: 'trainer-conflict', area: 'trainers', title: 'Trainers on two sessions at one time', severity: 'high', cls: 'defect', department: 'Operations',
    impact: 'One of the sessions has no trainer in the room.',
    action: 'Move one session or assign another trainer.',
    records: [...clashes.values()],
  })
  add({
    key: 'course-one-trainer', area: 'trainers', title: 'Courses with one qualified trainer and no backup', severity: 'low', cls: 'validate', department: 'Operations',
    impact: 'One absence stops every session of the course.',
    action: 'Decide whether a second trainer is needed.',
    records: activeCourses.filter((item) => qualifiedPerCourse.get(item.id)?.size === 1).map((item) => ({ ...courseRecord(item, 'courses', trainerName.get([...(qualifiedPerCourse.get(item.id) as Set<string>)][0])), href: `/administration?tab=trainers&view=qualifications&q=${q(item.code)}` })),
  })
  add({
    key: 'trainer-duplicate', area: 'trainers', title: 'Trainers with the same name', severity: 'low', cls: 'duplicate', department: 'Operations',
    impact: 'Qualifications and sessions split over two records.',
    action: 'Check both records. Deactivate one only after a person confirms a duplicate.',
    records: duplicates(data.trainers.filter((item) => item.is_active), (item) => nameKey(item.name)).flat().map((item) => trainerRecord(item.id)),
  })

  // Customers
  const activeCustomers = data.customers.filter((item) => item.status === 'active')
  const ordersPerCustomer = new Map<string, number>()
  for (const order of data.orders) if (order.status !== 'cancelled') ordersPerCustomer.set(order.customer_id, (ordersPerCustomer.get(order.customer_id) ?? 0) + 1)
  const customerRecord = (item: QualityData['customers'][number], suffix = '', detail?: string): QualityRecord => ({ id: item.id, ref: item.name, label: item.sap_customer_number?.trim() ? `SAP ${item.sap_customer_number.trim()}` : 'No SAP number', href: `/customers/${item.id}${suffix}`, detail })
  const noSap = activeCustomers.filter((item) => !item.sap_customer_number?.trim())
  add({
    key: 'customer-sap-ordered', area: 'customers', title: 'Customers with an order and no SAP number', severity: 'high', cls: 'missing', department: 'Sales',
    impact: 'An order of this customer is refused at the handoff to Operations until the number is recorded.',
    action: 'Get the SAP customer number from Finance and record the number. Never enter a made-up number.',
    records: noSap.filter((item) => ordersPerCustomer.get(item.id)).map((item) => customerRecord(item, '?edit=sap', `${ordersPerCustomer.get(item.id)} order(s)`)),
  })
  add({
    key: 'customer-sap-prospect', area: 'customers', title: 'Prospects without a SAP number', severity: 'low', cls: 'optional', department: 'Sales',
    impact: 'None yet. The number is needed at the first order.',
    action: 'No action until the first order.',
    records: noSap.filter((item) => !ordersPerCustomer.get(item.id)).map((item) => customerRecord(item, '?edit=sap')),
  })
  add({
    key: 'customer-duplicate-name', area: 'customers', title: 'Customers with the same company name', severity: 'medium', cls: 'duplicate', department: 'Sales',
    impact: 'Leads, quotations and orders split over two customer records.',
    action: 'Check both records. Archive one only after a person confirms a duplicate.',
    records: duplicates(activeCustomers, (item) => nameKey(item.name)).flat().map((item) => customerRecord(item)),
  })
  add({
    key: 'customer-duplicate-sap', area: 'customers', title: 'Customers that share one SAP number', severity: 'high', cls: 'defect', department: 'Sales',
    impact: 'Two portal customers point to one SAP account.',
    action: 'Confirm the right number with Finance and correct the wrong record.',
    records: duplicates(activeCustomers, (item) => item.sap_customer_number?.trim().toUpperCase() ?? '').flat().map((item) => customerRecord(item, '?edit=sap')),
  })
  const contactsPerCustomer = new Map<string, number>()
  for (const contact of data.contacts) if (contact.is_active) contactsPerCustomer.set(contact.customer_id, (contactsPerCustomer.get(contact.customer_id) ?? 0) + 1)
  add({
    key: 'customer-no-contact', area: 'customers', title: 'Customers without an active contact', severity: 'medium', cls: 'missing', department: 'Sales',
    impact: 'A quotation or confirmation has nobody to go to.',
    action: 'Add a contact person.',
    records: activeCustomers.filter((item) => !contactsPerCustomer.get(item.id)).map((item) => customerRecord(item, '?tab=contacts&add=contact')),
  })
  const customerName = new Map(data.customers.map((item) => [item.id, item.name]))
  add({
    key: 'contact-no-details', area: 'customers', title: 'Contacts without an email and without a phone number', severity: 'low', cls: 'missing', department: 'Sales',
    impact: 'The contact is not reachable from the portal record.',
    action: 'Add an email or a phone number.',
    records: data.contacts.filter((item) => item.is_active && !item.email?.trim() && !item.phone?.trim()).map((item) => ({ id: item.id, ref: item.full_name, label: customerName.get(item.customer_id) ?? 'Customer', href: `/customers/${item.customer_id}?tab=contacts` })),
  })

  // Commercial records
  const openLeads = data.leads.filter((item) => OPEN_LEAD.includes(item.status))
  const leadRecord = (item: QualityData['leads'][number], detail?: string, due?: string | null): QualityRecord => ({ id: item.id, ref: item.inquiry_number, label: customerName.get(item.customer_id) ?? 'Customer', href: `/leads/${item.id}`, detail, due })
  add({
    key: 'lead-no-owner', area: 'commercial', title: 'Open leads without an owner', severity: 'medium', cls: 'missing', department: 'Sales Supervisor',
    impact: 'Nobody follows up, and the lead counts for no sales owner.',
    action: 'Assign the lead, or let a sales rep take the lead.',
    records: openLeads.filter((item) => !item.owner_id).map((item) => leadRecord(item)),
  })
  add({
    key: 'lead-no-source', area: 'commercial', title: 'Leads without a source', severity: 'low', cls: 'historical', department: 'Sales',
    impact: 'The lead is missing from source and channel reports. The source is never guessed afterwards.',
    action: 'Record the source only where a person knows the source.',
    records: data.leads.filter((item) => !item.channel).map((item) => leadRecord(item)),
  })
  add({
    key: 'lead-follow-up-overdue', area: 'commercial', title: 'Open leads with an overdue follow-up', severity: 'medium', cls: 'missing', department: 'Sales',
    impact: 'The customer waits for an answer.',
    action: 'Follow up and set the next date.',
    records: openLeads.filter((item) => item.follow_up_on && item.follow_up_on < today).map((item) => leadRecord(item, `Follow-up was due ${item.follow_up_on}`, item.follow_up_on)),
  })
  add({
    key: 'quotation-no-lines', area: 'commercial', title: 'Draft quotations without a line', severity: 'low', cls: 'missing', department: 'Sales',
    impact: 'The quotation has no value and is not ready to send.',
    action: 'Add the course lines, or leave the draft unused.',
    records: data.quotations.filter((item) => item.status === 'draft' && item.lines === 0).map((item) => ({ id: item.id, ref: item.quotation_number, label: 'Draft quotation', href: `/sales/quotes/${item.id}` })),
  })
  const orderRecord = (item: QualityData['orders'][number]): QualityRecord => ({ id: item.id, ref: item.order_number, label: customerName.get(item.customer_id) ?? 'Customer', href: `/sales/orders/${item.id}` })
  add({
    key: 'order-returned', area: 'commercial', title: 'Orders returned by Operations', severity: 'high', cls: 'missing', department: 'Sales',
    impact: 'The order is not planned until Sales corrects the handoff.',
    action: 'Read the return reason, correct the order and send the order again.',
    records: data.orders.filter((item) => item.status === 'returned').map(orderRecord),
  })
  add({
    key: 'order-handoff-waiting', area: 'commercial', title: 'Orders waiting for the Operations review', severity: 'medium', cls: 'missing', department: 'Operations',
    impact: 'No session is planned for the order yet.',
    action: 'Review the handoff: accept or return with a reason.',
    records: data.orders.filter((item) => item.status === 'pending_operations').map(orderRecord),
  })
  if (data.leadsWithCampaign) {
    const tagged = new Set(data.leadsWithCampaign)
    add({
      key: 'lead-no-campaign', area: 'commercial', title: 'Open leads without a campaign', severity: 'low', cls: 'optional', department: 'Marketing',
      impact: 'The lead counts as unattributed in campaign results. No campaign is ever inferred.',
      action: 'Record a campaign only where a person knows the lead came from that campaign.',
      records: openLeads.filter((item) => !tagged.has(item.id)).map((item) => leadRecord(item)),
    })
  }

  // Marketing records
  const sessionListing = new Map(data.sessionListings.map((item) => [item.session_id, item]))
  add({
    key: 'session-no-external-id', area: 'marketing', title: 'Published public sessions without a Docebo record', severity: 'medium', cls: 'validate', department: 'Marketing',
    impact: 'The portal is not able to say whether the session is on the webshop. This is a missing record, not proof of a missing listing.',
    action: 'Load the Docebo export, or record the Docebo ID per session.',
    records: upcoming.filter((session) => session.offering_type === 'public' && session.publication_status === 'published' && !sessionListing.get(session.id)?.docebo_id).map((session) => ({ ...sessionRecord(session), href: `/marketing/verification?q=${q(session.session_number)}` })),
  })
  const courseListing = new Map(data.courseListings.map((item) => [item.course_id, item]))
  add({
    key: 'course-no-external-id', area: 'marketing', title: 'Courses without a PIMCore product record', severity: 'medium', cls: 'validate', department: 'Marketing',
    impact: 'Product information is not matched to the product master.',
    action: 'Load the PIMCore export, or record the product ID per course.',
    records: activeCourses.filter((item) => !courseListing.get(item.id)?.pimcore_id).map((item) => ({ ...courseRecord(item, 'courses'), href: `/marketing/verification?kind=products&q=${q(item.code)}` })),
  })
  add({
    key: 'listing-discrepancy', area: 'marketing', title: 'Unresolved publication discrepancies', severity: 'high', cls: 'defect', department: 'Marketing',
    impact: 'The webshop and the portal say different things about a training.',
    action: 'Correct the listing or the portal record, then record the resolution.',
    records: [
      ...data.sessions.filter((session) => sessionListing.get(session.id)?.discrepancy_status === 'open').map((session) => ({ ...sessionRecord(session), href: `/marketing/verification?state=publication_discrepancy&q=${q(session.session_number)}` })),
      ...data.courses.filter((item) => courseListing.get(item.id)?.discrepancy_status === 'open').map((item) => ({ ...courseRecord(item, 'courses'), href: `/marketing/verification?kind=products&state=publication_discrepancy&q=${q(item.code)}` })),
    ],
  })
  if (data.campaigns) {
    const running = data.campaigns.filter((item) => !['completed', 'cancelled', 'archived'].includes(item.status))
    const campaignRecord = (item: NonNullable<QualityData['campaigns']>[number]): QualityRecord => ({ id: item.id, ref: item.code, label: item.name, href: `/marketing/campaigns/${item.id}` })
    add({
      key: 'campaign-no-owner', area: 'marketing', title: 'Campaigns without an owner', severity: 'medium', cls: 'missing', department: 'Marketing',
      impact: 'Nobody answers for the campaign and its budget.',
      action: 'Choose the campaign owner.',
      records: running.filter((item) => !item.owner_id).map(campaignRecord),
    })
    add({
      key: 'campaign-no-tracking', area: 'marketing', title: 'Scheduled or active campaigns without tracking', severity: 'medium', cls: 'missing', department: 'Marketing',
      impact: 'Visits and leads from the campaign are not told apart from other traffic.',
      action: 'Build the tracking address on the campaign record.',
      records: running.filter((item) => ['scheduled', 'active', 'paused'].includes(item.status) && !item.tracking_url?.trim() && !item.utm_campaign?.trim()).map(campaignRecord),
    })
  }
  return findings
}

const SEVERITY_RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 }

export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.records.length - a.records.length || a.title.localeCompare(b.title))
}

export interface FindingFilter { area?: string; severity?: string; cls?: string }

export function filterFindings(findings: Finding[], filter: FindingFilter): Finding[] {
  return findings.filter((item) => (!filter.area || item.area === filter.area) && (!filter.severity || item.severity === filter.severity) && (!filter.cls || item.cls === filter.cls))
}

export function matchesRecord(record: QualityRecord, search: string): boolean {
  const term = search.trim().toLowerCase()
  return !term || `${record.ref} ${record.label} ${record.detail ?? ''}`.toLowerCase().includes(term)
}

/** The remediation register: one row per record of each finding. */
export function registerRows(findings: Finding[]) {
  return findings.flatMap((finding) => finding.records.map((record) => ({ finding, record })))
}

/** Sales reads this page only with the Marketing capability, and then only the catalogue and Marketing findings. */
export function visibleAreas(role: string): QualityArea[] {
  return role === 'sales' ? ['catalogue', 'marketing'] : AREAS
}
