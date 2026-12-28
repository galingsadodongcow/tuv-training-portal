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
  /** True when a source used only for names was not available. The records are right, some labels are missing. */
  partial?: boolean
}

export type SourceKey = keyof QualityData
/** What a read of one source gave. Only `loaded` and `empty` are answers. The rest means the portal does not know. */
export type SourceState = 'loaded' | 'empty' | 'failed' | 'unavailable' | 'denied' | 'update_required'
export type SourceStates = Record<SourceKey, SourceState>
export const SOURCE_LABELS: Record<SourceKey, string> = {
  courses: 'Courses', categories: 'Categories', prices: 'Course prices', trainers: 'Trainers', qualifications: 'Trainer qualifications', sessions: 'Sessions',
  blocks: 'Schedule blocks', customers: 'Customers', contacts: 'Contacts', leads: 'Leads', quotations: 'Quotations', orders: 'Orders',
  sessionListings: 'Docebo session records', courseListings: 'PIMCore product records', campaigns: 'Campaigns', leadsWithCampaign: 'Campaign links of leads',
}
export const SOURCE_STATE_LABELS: Record<SourceState, string> = {
  loaded: 'Loaded', empty: 'No records', failed: 'Failed', unavailable: 'Temporarily unavailable', denied: 'Insufficient permissions', update_required: 'Database update required',
}
const answered = (state: SourceState) => state === 'loaded' || state === 'empty'

/** The sources each check reads. `required`: without them the check has no answer. `optional`: names and labels only. */
export const CHECK_NEEDS: Record<string, { required: SourceKey[]; optional?: SourceKey[] }> = {
  'course-no-trainer': { required: ['courses', 'trainers', 'qualifications'] },
  'course-no-price': { required: ['courses', 'prices'] },
  'course-category': { required: ['courses', 'categories'] },
  'course-code-placeholder': { required: ['courses'] },
  'course-no-webshop': { required: ['courses'] },
  'course-duration': { required: ['courses'] },
  'course-minimum': { required: ['courses'] },
  'course-duplicate': { required: ['courses'] },
  'trainer-no-qualification': { required: ['trainers', 'qualifications'] },
  'qualification-expired': { required: ['trainers', 'qualifications'], optional: ['courses'] },
  'session-inactive-trainer': { required: ['sessions', 'trainers'], optional: ['courses'] },
  'session-no-trainer': { required: ['sessions'], optional: ['courses'] },
  'session-trainer-unqualified': { required: ['sessions', 'trainers', 'qualifications'], optional: ['courses', 'blocks'] },
  'trainer-conflict': { required: ['sessions', 'blocks'], optional: ['trainers', 'courses'] },
  'course-one-trainer': { required: ['courses', 'trainers', 'qualifications'] },
  'trainer-duplicate': { required: ['trainers'] },
  'customer-sap-ordered': { required: ['customers', 'orders'] },
  'customer-sap-prospect': { required: ['customers', 'orders'] },
  'customer-duplicate-name': { required: ['customers'] },
  'customer-duplicate-sap': { required: ['customers'] },
  'customer-no-contact': { required: ['customers', 'contacts'] },
  'contact-no-details': { required: ['contacts'], optional: ['customers'] },
  'lead-no-owner': { required: ['leads'], optional: ['customers'] },
  'lead-no-source': { required: ['leads'], optional: ['customers'] },
  'lead-follow-up-overdue': { required: ['leads'], optional: ['customers'] },
  'quotation-no-lines': { required: ['quotations'] },
  'order-returned': { required: ['orders'], optional: ['customers'] },
  'order-handoff-waiting': { required: ['orders'], optional: ['customers'] },
  'lead-no-campaign': { required: ['leads', 'leadsWithCampaign'], optional: ['customers'] },
  'session-no-external-id': { required: ['sessions', 'sessionListings'], optional: ['courses'] },
  'course-no-external-id': { required: ['courses', 'courseListings'] },
  'listing-discrepancy': { required: ['sessions', 'courses', 'sessionListings', 'courseListings'] },
  'campaign-no-owner': { required: ['campaigns'] },
  'campaign-no-tracking': { required: ['campaigns'] },
}

export type CheckState = 'evaluated' | 'partial' | 'unable'
export const CHECK_STATE_LABELS: Record<CheckState, string> = { evaluated: 'Evaluated', partial: 'Partially available', unable: 'Unable to evaluate' }
export interface Check {
  key: string
  area: QualityArea
  title: string
  severity: Severity
  department: string
  state: CheckState
  /** Why the check has no answer, or which labels are missing. */
  reason: string | null
  /** Records found. Null when the check was not evaluated: unknown, never zero. */
  records: number | null
}

export interface QualityData {
  courses: { id: string; code: string; title: string; category_id: string | null; duration_minutes: number | null; default_capacity: number | null; default_min_participants: number | null; is_active: boolean; webshop_url: string | null }[]
  categories: { id: string; is_active: boolean }[]
  prices: { course_id: string; is_active: boolean }[]
  trainers: { id: string; name: string; is_active: boolean }[]
  qualifications: { trainer_id: string; course_id: string; qualified_until: string | null; is_active: boolean }[]
  sessions: { id: string; session_number: string; course_id: string; trainer_id: string | null; status: string; offering_type: string; publication_status: string; starts_on: string; /** The Philippine date of the last hour. */ ends_on?: string }[]
  /** `starts_on`: the Philippine date of the block, when the caller knows the date. */
  blocks: { session_id: string; trainer_id: string | null; starts_at: string; ends_at: string; starts_on?: string }[]
  customers: { id: string; name: string; status: string; sap_customer_number: string | null; is_own_company?: boolean }[]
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

/** Every check with its records, also the checks that found nothing. Campaign checks run on an empty list when the database has no campaign records. */
function evaluate(data: QualityData, today: string): Finding[] {
  const findings: Finding[] = []
  const add = (finding: Finding) => { findings.push(finding) }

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
  // A qualification counts for a session only when it is still valid on the training day, not on today's date.
  const qualifiedOn = (trainerId: string, courseId: string, dateKey: string) => data.qualifications.some((item) => item.is_active && item.trainer_id === trainerId && item.course_id === courseId && (!item.qualified_until || item.qualified_until >= dateKey))
  const qualificationNote = (trainerId: string, courseId: string, dateKey: string) => {
    const ends = data.qualifications.filter((item) => item.is_active && item.trainer_id === trainerId && item.course_id === courseId && item.qualified_until).map((item) => item.qualified_until as string).sort().at(-1)
    return `${trainerName.get(trainerId) ?? 'Trainer'}: ${ends ? `qualified until ${ends}, training day ${dateKey}` : 'no active qualification for this course'}`
  }
  const unqualified = new Map<string, QualityRecord>()
  for (const session of upcoming) {
    if (session.trainer_id && activeTrainer.has(session.trainer_id) && !qualifiedOn(session.trainer_id, session.course_id, session.starts_on)) unqualified.set(`${session.id}|${session.trainer_id}`, sessionRecord(session, qualificationNote(session.trainer_id, session.course_id, session.starts_on)))
  }
  const upcomingById = new Map(upcoming.map((session) => [session.id, session]))
  for (const block of data.blocks) {
    const session = upcomingById.get(block.session_id)
    if (!session || !block.trainer_id || !block.starts_on || !activeTrainer.has(block.trainer_id)) continue
    if (!qualifiedOn(block.trainer_id, session.course_id, block.starts_on)) unqualified.set(`${session.id}|${block.trainer_id}`, sessionRecord(session, qualificationNote(block.trainer_id, session.course_id, block.starts_on)))
  }
  add({
    key: 'session-trainer-unqualified', area: 'trainers', title: 'Upcoming sessions whose trainer is not qualified on the training day', severity: 'high', cls: 'defect', department: 'Operations',
    impact: 'The trainer on the session holds no valid qualification for the course on the day of the training.',
    action: 'Record the renewed qualification, or assign another qualified trainer.',
    records: [...unqualified.values()],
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
  const noSap = activeCustomers.filter((item) => !item.sap_customer_number?.trim() && !item.is_own_company)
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
  {
    const tagged = new Set(data.leadsWithCampaign ?? [])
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
  {
    const running = (data.campaigns ?? []).filter((item) => !['completed', 'cancelled', 'archived'].includes(item.status))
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

/** The source states a data set implies when nothing failed. A null campaign list means the database has no campaign records yet. */
export function statesOf(data: QualityData): SourceStates {
  const state = (rows: unknown[] | null): SourceState => (rows === null ? 'update_required' : rows.length ? 'loaded' : 'empty')
  return Object.fromEntries((Object.keys(SOURCE_LABELS) as SourceKey[]).map((key) => [key, state(data[key])])) as SourceStates
}

/**
 * Runs every check against the records and says what each check was able to answer.
 * A check whose source failed has no answer: the check is "unable to evaluate" and reports no finding and no count.
 * A failed read is never read as "no records".
 */
export function assess(data: QualityData, today: string, sources: SourceStates = statesOf(data)): { findings: Finding[]; checks: Check[] } {
  const findings: Finding[] = []
  const checks: Check[] = []
  const name = (keys: SourceKey[]) => keys.map((key) => `${SOURCE_LABELS[key]}: ${SOURCE_STATE_LABELS[sources[key]].toLowerCase()}`).join('. ')
  for (const finding of evaluate(data, today)) {
    const needs = CHECK_NEEDS[finding.key]
    const missing = needs.required.filter((key) => !answered(sources[key]))
    const labels = (needs.optional ?? []).filter((key) => !answered(sources[key]))
    const base = { key: finding.key, area: finding.area, title: finding.title, severity: finding.severity, department: finding.department }
    if (missing.length) { checks.push({ ...base, state: 'unable', reason: name(missing), records: null }); continue }
    if (labels.length) {
      checks.push({ ...base, state: 'partial', reason: `Some names are missing. ${name(labels)}`, records: finding.records.length })
      if (finding.records.length) findings.push({ ...finding, partial: true })
      continue
    }
    checks.push({ ...base, state: 'evaluated', reason: null, records: finding.records.length })
    if (finding.records.length) findings.push(finding)
  }
  return { findings, checks }
}

/**
 * Every finding the portal is able to derive from its own records. Nothing here changes a record.
 * A finding with no records is left out. `today` is the Philippine business date.
 */
export function deriveFindings(data: QualityData, today: string, sources?: SourceStates): Finding[] {
  return assess(data, today, sources).findings
}

export interface CheckSummary { total: number; assessed: number; clear: number; withFindings: number; partial: number; unable: number; clearShare: number | null }

/** Counts for the page. The share of clear checks is taken over the checks that ran. A check with no answer is left out of it. */
export function summarizeChecks(checks: Check[]): CheckSummary {
  const assessed = checks.filter((item) => item.state !== 'unable')
  const clear = assessed.filter((item) => item.records === 0).length
  return { total: checks.length, assessed: assessed.length, clear, withFindings: assessed.length - clear, partial: checks.filter((item) => item.state === 'partial').length,
    unable: checks.length - assessed.length, clearShare: assessed.length ? clear / assessed.length : null }
}

/** Reads a database error into a state. An unknown error is a failure, never an empty result. */
export function sourceStateOf(error: unknown, rows: number): SourceState {
  if (!error) return rows ? 'loaded' : 'empty'
  const { code = '', message = '' } = (typeof error === 'object' ? error : {}) as { code?: string; message?: string }
  if (code === '42501' || code === 'PGRST301' || code === 'PGRST302') return 'denied'
  if (['42P01', '42703', '42883', 'PGRST200', 'PGRST202', 'PGRST204', 'PGRST205'].includes(code)) return 'update_required'
  if (/^(08|53|57)/.test(code) || code === 'PGRST000' || code === 'PGRST001' || code === 'PGRST002' || code === 'PGRST003' || /fetch failed|timeout|timed out|network|ECONN|aborted/i.test(String(message || error))) return 'unavailable'
  return 'failed'
}

/**
 * Sources a role is not allowed to read. Row Level Security answers such a read with no rows and no error,
 * so the page marks them here. Otherwise "not allowed to read" would look like "no records".
 */
export function withRoleLimits(sources: SourceStates, role: string, readsCampaigns: boolean): SourceStates {
  const next = { ...sources }
  const deny = (key: SourceKey) => { if (next[key] === 'loaded' || next[key] === 'empty') next[key] = 'denied' }
  if (role === 'operations') deny('quotations')
  if (!readsCampaigns) { deny('campaigns'); deny('leadsWithCampaign') }
  return next
}

export const SEVERITY_RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 }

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
