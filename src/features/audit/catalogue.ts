/** How audit entries are grouped and worded on the Audit page. Nothing here changes what is recorded. */

export const AUDIT_MODULES = {
  sales: { label: 'Leads, quotations and orders', prefixes: ['inquiry', 'quotation', 'order', 'bid_request'] },
  customers: { label: 'Customers', prefixes: ['customer', 'contact'] },
  training: { label: 'Training sessions', prefixes: ['session'] },
  participants: { label: 'Participants and certificates', prefixes: ['participant'] },
  evaluations: { label: 'Surveys and evaluations', prefixes: ['survey', 'evaluation'] },
  finance: { label: 'Session PnL', prefixes: ['pnl'] },
  marketing: { label: 'Marketing', prefixes: ['marketing_request', 'marketing_setting', 'marketing_list', 'marketing_due_dates', 'webshop', 'campaign', 'import'] },
  access: { label: 'Users and access', prefixes: ['profile', 'delegation'] },
  setup: { label: 'Setup', prefixes: ['venue_rooms', 'trainer_unavailability', 'course', 'course_price', 'trainer', 'trainer_qualification', 'venue', 'category', 'setup_import'] },
  quality: { label: 'Data quality register', prefixes: ['remediation'] },
  sample: { label: 'Sample data', prefixes: ['demo'] },
} as const
export type AuditModule = keyof typeof AUDIT_MODULES

export function moduleOf(action: string): AuditModule | null {
  const prefix = action.split('.')[0]
  const found = (Object.keys(AUDIT_MODULES) as AuditModule[]).find((key) => (AUDIT_MODULES[key].prefixes as readonly string[]).includes(prefix))
  return found ?? null
}

/** Actions the portal records today. An entry with another action still shows in the list. */
export const AUDIT_ACTIONS = [
  'bid_request.created', 'bid_request.response_saved', 'bid_request.submit', 'bid_request.request_approval', 'bid_request.approve', 'bid_request.return', 'bid_request.reopen', 'bid_request.won', 'bid_request.lost', 'bid_request.no_bid', 'customer.sap_number_changed', 'evaluation.completed', 'inquiry.assigned', 'inquiry.claimed', 'inquiry.imported_from_email', 'inquiry.imported_from_sales_form', 'order.participant_names_received', 'customer.billing_saved', 'customer.billing_copied_for_finance', 'profile.sales_form_code_changed',
  'marketing_request.created', 'marketing_request.in_progress', 'marketing_request.done', 'marketing_request.withdrawn',
  'order.created_from_quotation', 'order.sent_to_operations', 'order.handoff_accepted', 'order.handoff_returned', 'order.fulfillment_started', 'order.completed', 'order.cancelled', 'order.line_rebooked',
  'participant.registered', 'participant.waitlisted', 'participant.confirmed', 'participant.cancelled', 'participant.waitlist_promoted', 'participant.waitlist_moved_forward', 'participant.transferred', 'participant.outcome_recorded', 'participant.certificate_issued', 'participant.certificate_revoked', 'participant.corrected',
  'participant.partial_certificate_granted', 'participant.partial_certificate_withdrawn',
  'pnl.revenue_confirmed', 'pnl.costs_confirmed', 'pnl.signed', 'pnl.returned', 'profile.access_changed', 'delegation.created', 'delegation.ended',
  'quotation.created', 'quotation.approval_requested', 'quotation.approved', 'quotation.rejected', 'quotation.sent', 'quotation.accepted', 'quotation.declined', 'inquiry.closed_lost',
  'session.scheduled', 'session.catalogue_created', 'session.published', 'session.open', 'session.go', 'session.no_go', 'session.cancelled', 'session.in_progress', 'session.completed', 'session.waitlist_closed', 'session.moved', 'session.rescheduled', 'session.schedule_block_added', 'session.schedule_block_removed',
  'session.trainer_assigned', 'session.venue_seats_changed', 'session.certificate_signoff_requested', 'session.certificate_signoff_withdrawn', 'session.certificates_signed',
  'customer.created', 'customer.updated', 'contact.created', 'contact.updated', 'inquiry.created', 'inquiry.updated', 'inquiry.contact_changed',
  'course.created', 'course.updated', 'course.attendance_rule_changed', 'course_price.created', 'course_price.updated', 'trainer.created', 'trainer.updated', 'trainer.bulk_assigned',
  'trainer_qualification.created', 'trainer_qualification.updated', 'venue.created', 'venue.updated',
  'survey.open', 'survey.close', 'survey.links_issued', 'survey.link_replaced', 'trainer_unavailability.insert', 'trainer_unavailability.update', 'venue_rooms.insert', 'venue_rooms.update', 'webshop.product_updated', 'webshop.session_updated',
  'category.created', 'category.updated', 'setup_import.previewed', 'setup_import.applied', 'setup_import.rolled_back', 'import.previewed', 'import.applied', 'import.reverted', 'import.row_resolved',
  'campaign.created', 'campaign.updated', 'inquiry.campaign_linked', 'inquiry.campaign_unlinked', 'marketing_request.assigned', 'marketing_request.planned', 'marketing_setting.changed', 'marketing_list.added', 'marketing_due_dates.recalculated',
  'remediation.tracked', 'remediation.updated', 'remediation.validated',
] as const

const ENTITY_LABELS: Record<string, string> = {
  inquiry: 'Lead', quotation: 'Quotation', order: 'Order', bid_request: 'RFQ or RFP', customer: 'Customer', session: 'Session', participant: 'Participant',
  session_evaluation: 'Evaluation', session_pnl: 'Session PnL', marketing_request: 'Marketing request', course: 'Course', profile: 'User', delegation: 'Absence cover', venue_rooms: 'Room',
  trainer_unavailability: 'Trainer time off', demo_seed: 'Sample data', configuration: 'Configuration',
  contact: 'Contact', course_price: 'Standard price', trainer: 'Trainer', trainer_qualification: 'Trainer qualification', venue: 'Venue', campaign: 'Campaign', import_batch: 'Webshop import', category: 'Category', setup_import: 'Setup import', remediation: 'Data correction', marketing_setting: 'Marketing setting', marketing_list_value: 'Marketing list',
}
export const AUDIT_ENTITIES = Object.keys(ENTITY_LABELS)

const words = (value: string) => value.replaceAll('_', ' ')
const sentence = (value: string) => { const text = words(value); return text.charAt(0).toUpperCase() + text.slice(1) }

/** The first word of an action, where it differs from the type of its record. */
const PREFIX_LABELS: Record<string, string> = { import: 'Webshop import', webshop: 'Webshop record', pnl: 'Session PnL', evaluation: 'Evaluation', survey: 'Survey', marketing_list: 'Marketing list', marketing_due_dates: 'Marketing due dates' }

export function entityLabel(type: string): string {
  return ENTITY_LABELS[type] ?? PREFIX_LABELS[type] ?? sentence(type)
}

/** "session.venue_seats_changed" reads "Venue seats changed". The record column names the subject. */
const ACTION_WORDING: Record<string, string> = {
  'trainer.bulk_assigned': 'Assigned to several sessions', 'delegation.created': 'Planned', 'delegation.ended': 'Ended early',
  'survey.open': 'Survey opened', 'survey.close': 'Survey closed', 'survey.links_issued': 'Survey links made', 'survey.link_replaced': 'Survey link replaced', 'session.go': 'Go decided', 'session.no_go': 'No-Go decided',
  'session.open': 'Opened for registration', 'session.in_progress': 'Started', 'marketing_request.in_progress': 'Started', 'marketing_request.done': 'Marked done',
  'inquiry.updated': 'Status changed', 'venue_rooms.insert': 'Added', 'venue_rooms.update': 'Changed', 'trainer_unavailability.insert': 'Added', 'trainer_unavailability.update': 'Changed',
}

export function actionLabel(action: string): string {
  if (ACTION_WORDING[action]) return ACTION_WORDING[action]
  const [, verb = action] = action.split('.')
  return sentence(verb)
}

/** The list a record opens in. Null when the portal has no page for it. */
export function recordPath(entityType: string, entityId: string, details: Record<string, unknown>): string | null {
  const session = typeof details.session_id === 'string' ? details.session_id : null
  switch (entityType) {
    case 'inquiry': return `/leads/${entityId}`
    case 'quotation': return `/sales/quotes/${entityId}`
    case 'order': return `/sales/orders/${entityId}`
    case 'bid_request': return `/rfq/${entityId}`
    case 'customer': return `/customers/${entityId}`
    case 'session': return `/training/sessions/${entityId}`
    case 'session_pnl': return `/pnl/${entityId}`
    case 'session_evaluation': return `/evaluations/${entityId}`
    case 'participant': return session ? `/training/sessions/${session}?tab=participants` : null
    case 'marketing_request': return session ? `/training/sessions/${session}` : '/marketing?tab=queue&view=all'
    case 'profile': return `/administration?tab=users&edit=${entityId}`
    case 'contact': return typeof details.customer_id === 'string' ? `/customers/${details.customer_id}?tab=contacts` : null
    case 'course': return '/administration?tab=catalogue'
    case 'course_price': return '/administration?tab=catalogue&view=prices'
    case 'trainer': return '/administration?tab=trainers'
    case 'trainer_qualification': return '/administration?tab=trainers&view=qualifications'
    case 'venue': return '/administration?tab=venues'
    case 'category': return '/administration?tab=catalogue&view=categories'
    case 'setup_import': return typeof details.kind === 'string' ? `/administration/imports?kind=${details.kind}&batch=${entityId}` : '/administration/imports'
    case 'remediation': return entityId === 'register' ? '/data-quality/remediation' : `/data-quality/remediation?queue=all&item=${entityId}`
    case 'campaign': return `/marketing/campaigns/${entityId}`
    case 'import_batch': return `/marketing?tab=reconcile&batch=${entityId}`
    default: return null
  }
}

/** The menu page that must be open to the role for a record link to show. */
export function recordArea(path: string): string {
  const base = `/${path.split('/')[1].split('?')[0]}`
  return base === '/evaluations' ? '/evaluations' : base
}

export interface AuditChange { field: string; before: string; after: string }
export interface AuditFact { field: string; value: string }

function plain(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'empty'
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

/**
 * Splits the recorded details into before-and-after pairs and single facts.
 * Only what the entry holds is shown. A pair needs both sides in the record:
 * from/to, from_x/to_x, x_before with x or x_after.
 */
export function describeDetails(details: Record<string, unknown>, names: Record<string, string> = {}): { changes: AuditChange[]; facts: AuditFact[] } {
  const changes: AuditChange[] = []
  // An id of a known record reads as its name or number.
  const show = (value: unknown) => typeof value === 'string' && names[value] ? names[value] : plain(value)
  const used = new Set<string>()
  const pair = (field: string, beforeKey: string, afterKey: string) => {
    if (!(beforeKey in details) || !(afterKey in details) || used.has(beforeKey) || used.has(afterKey)) return
    changes.push({ field: sentence(field), before: show(details[beforeKey]), after: show(details[afterKey]) })
    used.add(beforeKey); used.add(afterKey)
  }
  pair('value', 'from', 'to')
  for (const key of Object.keys(details)) {
    if (key.startsWith('from_')) pair(key.slice(5), key, `to_${key.slice(5)}`)
    if (key.endsWith('_before')) {
      const base = key.slice(0, -7)
      const after = [`${base}_after`, base, `${base}_id`, `${base}_participants`].find((candidate) => candidate in details)
      if (after) pair(base, key, after)
    }
  }
  const facts = Object.keys(details).filter((key) => !used.has(key)).map((key) => ({ field: sentence(key), value: show(details[key]) }))
  return { changes, facts }
}

/** A record number typed into the search, such as SES-00012 or ord 7. */
export function numberSearch(text: string): { table: 'sessions' | 'orders' | 'quotations' | 'inquiries' | 'bid_requests' | 'marketing_requests' | 'remediation_items' | 'import_batches' | 'setup_import_batches'; column: string; value: number } | null {
  const match = /^(ses|ord|q|inq|rfq|rfp|mkt|rem|imp|set)[-\s]?0*(\d{1,9})$/i.exec(text.trim())
  if (!match) return null
  const kind = match[1].toLowerCase()
  const value = Number(match[2])
  if (kind === 'ses') return { table: 'sessions', column: 'session_number', value }
  if (kind === 'ord') return { table: 'orders', column: 'order_number', value }
  if (kind === 'q') return { table: 'quotations', column: 'quotation_number', value }
  if (kind === 'rfq' || kind === 'rfp') return { table: 'bid_requests', column: 'request_number', value }
  if (kind === 'mkt') return { table: 'marketing_requests', column: 'request_number', value }
  if (kind === 'rem') return { table: 'remediation_items', column: 'item_number', value }
  if (kind === 'imp') return { table: 'import_batches', column: 'batch_number', value }
  if (kind === 'set') return { table: 'setup_import_batches', column: 'batch_number', value }
  return { table: 'inquiries', column: 'inquiry_number', value }
}

/** Text that is safe inside a PostgREST filter list. */
export function filterText(text: string): string {
  return text.replace(/[,()*%\\"]/g, ' ').trim().slice(0, 80)
}
