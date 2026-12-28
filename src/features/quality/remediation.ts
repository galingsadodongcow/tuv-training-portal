import { readListState, sortRows } from '../../lib/listState'
import { canManageRemediation } from '../../lib/permissions'
import type { Role } from '../../types/auth'
import { SEVERITY_RANK, visibleAreas, type Check, type Finding, type QualityArea, type Severity } from './rules'

// The remediation register holds what people decide and do about a finding. The finding itself stays read only and is
// worked out from the records on every visit. This file compares the two.

export const REMEDIATION_STATUSES = ['open', 'assigned', 'in_progress', 'awaiting_information', 'pending_validation', 'resolved', 'approved_exception', 'reopened'] as const
export type RemediationStatus = (typeof REMEDIATION_STATUSES)[number]

export const REMEDIATION_STATUS_LABELS: Record<RemediationStatus, string> = {
  open: 'Open',
  assigned: 'Assigned',
  in_progress: 'In progress',
  awaiting_information: 'Awaiting information',
  pending_validation: 'Pending validation',
  resolved: 'Resolved',
  approved_exception: 'Approved exception',
  reopened: 'Reopened',
}

/** Work is still owed on these. */
export const WORK_STATUSES: RemediationStatus[] = ['open', 'assigned', 'in_progress', 'awaiting_information', 'pending_validation', 'reopened']
const isWork = (status: RemediationStatus) => WORK_STATUSES.includes(status)

export interface RemediationItem {
  id: string
  item_number: number
  finding_key: string
  record_id: string
  record_ref: string
  record_label: string | null
  record_href: string | null
  area: QualityArea
  rule_title: string
  department: string
  severity: Severity
  impact: string | null
  action: string | null
  owner_id: string | null
  target_date: string | null
  status: RemediationStatus
  remarks: string | null
  evidence: string | null
  exception_reason: string | null
  exception_approved_by: string | null
  resolved_by: string | null
  resolved_at: string | null
  last_validated_at: string | null
  last_validation: SourceCheck | null
  reopen_count: number
  version: number
  created_at: string
  updated_at: string
}

export interface RemediationEvent {
  id: number
  item_id: string
  occurred_at: string
  actor_id: string | null
  kind: 'opened' | 'status' | 'assignment' | 'target' | 'note' | 'validation' | 'reopened' | 'exception'
  from_status: string | null
  to_status: string | null
  note: string | null
}

export const displayItemNumber = (value: number) => `REM-${String(value).padStart(5, '0')}`

/**
 * What the source records say about one item right now.
 *   present: the record still shows the defect
 *   cleared: the check ran and the record no longer shows it
 *   unknown: the check had no answer, or the role does not read this finding. Never read as cleared.
 */
export type SourceCheck = 'present' | 'cleared' | 'unknown'
export const SOURCE_CHECK_LABELS: Record<SourceCheck, string> = { present: 'Defect in the record', cleared: 'Record corrected', unknown: 'Not evaluated' }

export interface CurrentFindings {
  /** Record ids per finding key. */
  present: Map<string, Set<string>>
  /** Finding keys whose check gave an answer. */
  answered: Set<string>
  /** Finding keys for which this role reads only part of the records. */
  partlyRead: Set<string>
}

/**
 * Findings that need records a role reads only in part. A Manager and Marketing read no unpublished public session and
 * no switched-off trainer. For them "not in the list" does not mean "corrected".
 */
export function partlyReadKeys(role: Role): string[] {
  if (role === 'administrator' || role === 'operations') return []
  return ['session-inactive-trainer', 'session-no-trainer', 'session-trainer-unqualified', 'trainer-conflict']
}

/** Both say that a customer has no SAP number. Which one applies depends on the orders. */
const SAP_KEYS = ['customer-sap-ordered', 'customer-sap-prospect']

/** An item goes to a person who opens the register, reads its area and is able to change it. */
export function mayOwnItem(person: { role: Role; is_marketing?: boolean; is_active?: boolean }, area: QualityArea): boolean {
  return person.is_active !== false && canManageRemediation(person) && visibleAreas(person.role).includes(area)
}

export function currentFindings(findings: Finding[], checks: Check[], role: Role = 'administrator'): CurrentFindings {
  const present = new Map<string, Set<string>>()
  for (const finding of findings) present.set(finding.key, new Set(finding.records.map((record) => record.id)))
  // Operations and Sales do not read every order, so a customer with a draft order stands with the prospects for them.
  // The defect is the same missing number, so for these roles a customer in either list still has the defect.
  if (role === 'operations' || role === 'sales') {
    const withoutNumber = new Set(SAP_KEYS.flatMap((key) => [...(present.get(key) ?? [])]))
    for (const key of SAP_KEYS) present.set(key, withoutNumber)
  }
  // A partial check has every record and lacks only some names, so it is an answer.
  const answered = new Set(checks.filter((check) => check.state !== 'unable').map((check) => check.key))
  return { present, answered, partlyRead: new Set(partlyReadKeys(role)) }
}

export function sourceCheck(item: Pick<RemediationItem, 'finding_key' | 'record_id'>, current: CurrentFindings): SourceCheck {
  if (!current.answered.has(item.finding_key)) return 'unknown'
  if (current.present.get(item.finding_key)?.has(item.record_id)) return 'present'
  return current.partlyRead.has(item.finding_key) ? 'unknown' : 'cleared'
}

export interface Standing {
  /** The status to show. A resolved item whose defect is back shows as reopened before anyone saves that. */
  status: RemediationStatus
  check: SourceCheck
  /** True when the stored status and the records disagree and a validation would change the item. */
  drift: boolean
  note: string | null
}

export function standing(item: Pick<RemediationItem, 'status' | 'finding_key' | 'record_id'>, current: CurrentFindings): Standing {
  const check = sourceCheck(item, current)
  if (item.status === 'approved_exception') return { status: item.status, check, drift: false, note: check === 'cleared' ? 'The record no longer shows the defect. The exception is no longer needed.' : null }
  if (check === 'unknown') return { status: item.status, check, drift: false, note: current.partlyRead.has(item.finding_key) ? 'Your role reads only part of the records behind this finding, so it gives no answer here. The Administrator validates this item.' : 'The check has no answer now, so the record state is unknown.' }
  if (item.status === 'resolved' && check === 'present') return { status: 'reopened', check, drift: true, note: 'The defect is in the source record again.' }
  if (item.status === 'pending_validation' && check === 'present') return { status: item.status, check, drift: true, note: 'The source record still shows the defect.' }
  if (isWork(item.status) && check === 'cleared') return { status: item.status, check, drift: true, note: 'The source record no longer shows the defect. A validation resolves this item.' }
  return { status: item.status, check, drift: false, note: null }
}

export const isOverdue = (item: Pick<RemediationItem, 'target_date'>, status: RemediationStatus, today: string) => isWork(status) && !!item.target_date && item.target_date < today

export const QUEUES = ['work', 'mine', 'unassigned', 'overdue', 'validation', 'reopened', 'resolved', 'exceptions', 'all'] as const
export type Queue = (typeof QUEUES)[number]
export const QUEUE_LABELS: Record<Queue, string> = {
  work: 'In work',
  mine: 'Mine',
  unassigned: 'Unassigned',
  overdue: 'Overdue',
  validation: 'Pending validation',
  reopened: 'Reopened',
  resolved: 'Resolved',
  exceptions: 'Approved exceptions',
  all: 'All items',
}

export interface ListedItem { item: RemediationItem; standing: Standing; overdue: boolean }

export function listItems(items: RemediationItem[], current: CurrentFindings, today: string): ListedItem[] {
  return items.map((item) => {
    const state = standing(item, current)
    return { item, standing: state, overdue: isOverdue(item, state.status, today) }
  })
}

export function inQueue(row: ListedItem, queue: Queue, me: string): boolean {
  const status = row.standing.status
  switch (queue) {
    case 'work': return isWork(status)
    case 'mine': return isWork(status) && row.item.owner_id === me
    case 'unassigned': return isWork(status) && !row.item.owner_id
    case 'overdue': return row.overdue
    case 'validation': return status === 'pending_validation'
    case 'reopened': return status === 'reopened'
    case 'resolved': return status === 'resolved'
    case 'exceptions': return status === 'approved_exception'
    default: return true
  }
}

export function queueCounts(rows: ListedItem[], me: string): Record<Queue, number> {
  const counts = Object.fromEntries(QUEUES.map((queue) => [queue, 0])) as Record<Queue, number>
  for (const row of rows) for (const queue of QUEUES) if (inQueue(row, queue, me)) counts[queue] += 1
  return counts
}

export interface ItemFilter { queue: Queue; department?: string; area?: string; owner?: string; severity?: string; search?: string }

export function filterItems(rows: ListedItem[], filter: ItemFilter, me: string): ListedItem[] {
  const words = (filter.search ?? '').trim().toLowerCase()
  const number = /^(?:rem-?)?0*(\d{1,9})$/i.exec(words)?.[1]
  return rows.filter((row) => {
    const item = row.item
    if (!inQueue(row, filter.queue, me)) return false
    if (filter.department && item.department !== filter.department) return false
    if (filter.area && item.area !== filter.area) return false
    if (filter.severity && item.severity !== filter.severity) return false
    if (filter.owner === 'none' ? item.owner_id !== null : filter.owner ? item.owner_id !== filter.owner : false) return false
    if (!words) return true
    if (number && String(item.item_number) === number) return true
    return [item.record_ref, item.record_label ?? '', item.rule_title, item.remarks ?? ''].some((text) => text.toLowerCase().includes(words))
  })
}

/** Overdue first, then priority, then the nearest target date, then the oldest item. */
export function sortItems(rows: ListedItem[]): ListedItem[] {
  return [...rows].sort((a, b) =>
    Number(b.overdue) - Number(a.overdue)
    || SEVERITY_RANK[a.item.severity] - SEVERITY_RANK[b.item.severity]
    || (a.item.target_date ?? '9999').localeCompare(b.item.target_date ?? '9999')
    || a.item.item_number - b.item.item_number)
}

export const ITEM_COLUMNS = ['urgent', 'item', 'record', 'finding', 'department', 'owner', 'priority', 'target', 'status'] as const

/** The register in the order of the address. The page and its file use the same one. */
export function orderItems(rows: ListedItem[], query: { sort?: string; dir?: string }, ownerName: (id: string) => string | undefined) {
  const state = readListState({ sort: query.sort, dir: query.dir }, ITEM_COLUMNS, { sort: 'urgent', dir: 'asc' })
  const listed = sortItems(rows)
  const urgency = new Map(listed.map((row, index) => [row.item.id, index]))
  return sortRows(listed, ({ item, standing: now }) => {
    if (state.sort === 'item') return item.item_number
    if (state.sort === 'record') return item.record_ref
    if (state.sort === 'finding') return item.rule_title
    if (state.sort === 'department') return item.department
    if (state.sort === 'owner') return item.owner_id ? ownerName(item.owner_id) : null
    if (state.sort === 'priority') return SEVERITY_RANK[item.severity]
    if (state.sort === 'target') return item.target_date
    if (state.sort === 'status') return REMEDIATION_STATUS_LABELS[now.status]
    return urgency.get(item.id)
  }, state.dir)
}

/** The statuses a person may choose. An exception is approved by a manager or the administrator. */
export function statusChoices(role: string, current: RemediationStatus): RemediationStatus[] {
  const approves = role === 'administrator' || role === 'manager'
  return REMEDIATION_STATUSES.filter((status) => status === current || (status !== 'reopened' && (status !== 'approved_exception' || approves)))
}

/** The validation results to save: one per item whose check gave an answer or is known to have none. */
export function validationResults(items: RemediationItem[], current: CurrentFindings): { id: string; result: SourceCheck }[] {
  return items.map((item) => ({ id: item.id, result: sourceCheck(item, current) }))
}

/** Records of a finding that are not on the register yet, in the shape the database function takes. */
export function trackPayload(finding: Finding, tracked: Set<string>, onlyRecord?: string) {
  return finding.records
    .filter((record) => !tracked.has(`${finding.key}|${record.id}`) && (!onlyRecord || record.id === onlyRecord))
    .map((record) => ({
      finding_key: finding.key,
      record_id: record.id,
      record_ref: record.ref || record.id,
      record_label: record.label ?? '',
      record_href: record.href.startsWith('/') ? record.href : '',
      area: finding.area,
      rule_title: finding.title,
      department: finding.department,
      severity: finding.severity,
      impact: finding.impact,
      action: finding.action,
    }))
}

export const trackedKey = (item: Pick<RemediationItem, 'finding_key' | 'record_id'>) => `${item.finding_key}|${item.record_id}`
