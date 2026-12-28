import { toCsv, type CsvColumn } from '../exports/csv'
import { IMPORT_FIELDS } from '../marketing/importing'
import { daysBetween } from '../marketing/workspace'
import { SETUP_FIELDS } from '../setupImports/definitions'
import type { QualityData, SourceKey, SourceStates } from './rules'

// The data to complete before the team starts, ordered by how soon a session needs it. Nothing is stored and nothing is
// guessed: a missing number, trainer or listing stays empty in every list and file until a person fills it.

export const PRIORITIES = {
  1: { label: 'Priority 1', period: 'Next 14 days', from: 0, to: 14 },
  2: { label: 'Priority 2', period: 'Day 15 to 30', from: 15, to: 30 },
  3: { label: 'Priority 3', period: 'Day 31 to 60', from: 31, to: 60 },
  4: { label: 'Priority 4', period: 'After day 60', from: 61, to: Number.POSITIVE_INFINITY },
} as const
export type Priority = keyof typeof PRIORITIES
export const PRIORITY_KEYS = [1, 2, 3, 4] as const

export function priorityOf(days: number): Priority {
  return days <= 14 ? 1 : days <= 30 ? 2 : days <= 60 ? 3 : 4
}

/** Records made for testing carry the word "Sample". Everything else is taken for a business record. */
export const isSample = (...texts: (string | null | undefined)[]) => texts.some((text) => /\bsample\b/i.test(text ?? ''))

export interface SessionGap { id: string; number: string; code: string; title: string; starts_on: string; ends_on: string; priority: Priority; sample: boolean; offering: string; noTrainer: boolean; noCover: boolean; noListing: boolean; noProduct: boolean }
export interface CourseGap { id: string; code: string; title: string; sample: boolean; next: string | null; priority: Priority | null; sessions: number; noTrainer: boolean; noProduct: boolean }
export interface CustomerGap { id: string; name: string; sample: boolean; openOrders: number }

export interface Gaps { sessions: SessionGap[]; courses: CourseGap[]; customers: CustomerGap[]; activeCustomers: number; activeCourses: number }

const LIVE = ['scheduled', 'open', 'in_progress']
const CLOSED_ORDER = ['completed', 'cancelled']

export function dataGaps(data: QualityData, today: string): Gaps {
  const course = new Map(data.courses.map((item) => [item.id, item]))
  const activeTrainer = new Set(data.trainers.filter((item) => item.is_active).map((item) => item.id))
  const qualified = Map.groupBy(data.qualifications.filter((item) => item.is_active && activeTrainer.has(item.trainer_id)), (item) => item.course_id)
  const covered = (courseId: string, until: string) => (qualified.get(courseId) ?? []).some((item) => !item.qualified_until || item.qualified_until >= until)
  const product = new Set(data.courseListings.filter((item) => item.pimcore_id).map((item) => item.course_id))
  const listing = new Set(data.sessionListings.filter((item) => item.docebo_id).map((item) => item.session_id))
  const ownDays = new Set(data.blocks.filter((item) => item.trainer_id).map((item) => item.session_id))

  const upcoming: SessionGap[] = data.sessions
    .filter((item) => LIVE.includes(item.status) && item.starts_on >= today)
    .map((item) => {
      const facts = course.get(item.course_id)
      const ends = item.ends_on ?? item.starts_on
      const sold = item.offering_type === 'public'
      return {
        id: item.id, number: item.session_number, code: facts?.code ?? '', title: facts?.title ?? 'Course unavailable', starts_on: item.starts_on, ends_on: ends,
        priority: priorityOf(daysBetween(today, item.starts_on)), sample: isSample(facts?.code, facts?.title), offering: item.offering_type,
        noTrainer: !item.trainer_id && !ownDays.has(item.id), noCover: !covered(item.course_id, ends),
        noListing: sold && !listing.has(item.id), noProduct: sold && !product.has(item.course_id),
      }
    })
    .sort((a, b) => a.starts_on.localeCompare(b.starts_on) || a.number.localeCompare(b.number))

  const byCourse = Map.groupBy(upcoming, (item) => item.code)
  const active = data.courses.filter((item) => item.is_active)
  const courses = active
    .map((item): CourseGap => {
      const own = byCourse.get(item.code) ?? []
      return { id: item.id, code: item.code, title: item.title, sample: isSample(item.code, item.title), next: own[0]?.starts_on ?? null, priority: own[0]?.priority ?? null, sessions: own.length, noTrainer: !covered(item.id, today), noProduct: !product.has(item.id) }
    })
    .filter((item) => item.noTrainer || item.noProduct)
    .sort((a, b) => (a.next ?? '9999').localeCompare(b.next ?? '9999') || a.code.localeCompare(b.code))

  const openOrders = Map.groupBy(data.orders.filter((item) => !CLOSED_ORDER.includes(item.status)), (item) => item.customer_id)
  const live = data.customers.filter((item) => item.status === 'active')
  const customers = live
    .filter((item) => !item.sap_customer_number?.trim() && !item.is_own_company)
    .map((item): CustomerGap => ({ id: item.id, name: item.name, sample: isSample(item.name), openOrders: openOrders.get(item.id)?.length ?? 0 }))
    .sort((a, b) => Number(a.sample) - Number(b.sample) || b.openOrders - a.openOrders || a.name.localeCompare(b.name))
  return { sessions: upcoming, courses, customers, activeCustomers: live.length, activeCourses: active.length }
}

export type SessionGapKind = 'noTrainer' | 'noCover' | 'noProduct' | 'noListing'
export const SESSION_GAPS: Record<SessionGapKind, { label: string; owner: string }> = {
  noTrainer: { label: 'No trainer assigned', owner: 'Operations' },
  noCover: { label: 'No qualified trainer to the last day', owner: 'Operations' },
  noProduct: { label: 'No PIMCore product ID', owner: 'Marketing' },
  noListing: { label: 'No Docebo session ID', owner: 'Marketing' },
}

export function gapTable(gaps: Gaps): { priority: Priority; sessions: number; counts: Record<SessionGapKind, number> }[] {
  return PRIORITY_KEYS.map((priority) => {
    const own = gaps.sessions.filter((item) => item.priority === priority)
    const count = (key: SessionGapKind) => own.filter((item) => item[key]).length
    return { priority, sessions: own.length, counts: { noTrainer: count('noTrainer'), noCover: count('noCover'), noProduct: count('noProduct'), noListing: count('noListing') } }
  })
}

export const WORK_FILES = ['sap_numbers', 'trainer_qualifications', 'session_trainers', 'pimcore_products', 'docebo_listings', 'non_working_days'] as const
export type WorkFile = (typeof WORK_FILES)[number]

export interface WorkFileInfo { label: string; owner: string; fill: string; returns: string; needs: SourceKey[] }
export const WORK_FILE_INFO: Record<WorkFile, WorkFileInfo> = {
  sap_numbers: { label: 'SAP customer numbers', owner: 'Sales with Finance', fill: 'SAP customer number', returns: 'Data imports, Customer SAP numbers', needs: ['customers', 'orders'] },
  trainer_qualifications: { label: 'Trainer qualifications', owner: 'Operations', fill: 'Trainer name, and an end date where one applies', returns: 'Data imports, Trainer qualification mapping', needs: ['courses', 'trainers', 'qualifications', 'sessions'] },
  session_trainers: { label: 'Session trainer assignments', owner: 'Operations', fill: 'Trainer name', returns: 'Bulk trainer assignment, by hand', needs: ['courses', 'sessions', 'blocks', 'trainers', 'qualifications'] },
  pimcore_products: { label: 'PIMCore product verification', owner: 'Marketing', fill: 'Product ID and published, from PIMCore', returns: 'Marketing, Import', needs: ['courses', 'courseListings', 'sessions'] },
  docebo_listings: { label: 'Docebo listing verification', owner: 'Marketing', fill: 'Session ID and published, from Docebo', returns: 'Marketing, Import', needs: ['courses', 'sessions', 'sessionListings'] },
  non_working_days: { label: 'Non-working days', owner: 'Marketing', fill: 'Date and name of each day', returns: 'Marketing settings, by hand', needs: [] },
}

/** Which sources of a list gave no answer. A count from a failed read is never shown as zero. */
export function missingSources(needs: SourceKey[], sources: SourceStates): SourceKey[] {
  return needs.filter((key) => sources[key] !== 'loaded' && sources[key] !== 'empty')
}

const header = <T,>(name: string, value: CsvColumn<T>['value']): CsvColumn<T> => ({ header: name, value })
const blank = () => ''
const kind = (sample: boolean) => (sample ? 'Sample, leave out' : 'Business record')
const level = (priority: Priority | null) => (priority ? `${PRIORITIES[priority].label}, ${PRIORITIES[priority].period.toLowerCase()}` : 'No session planned')

/**
 * A work file: what the portal knows is filled in, what a person has to find out stays empty. The column names are the ones
 * the imports read. The "note_" columns are for the reader and the imports pass over them.
 */
export function workFile(file: WorkFile, gaps: Gaps): string {
  const [name, sap] = SETUP_FIELDS.customer_sap_numbers.map((field) => field.key)
  const [trainer, code, until] = SETUP_FIELDS.trainer_qualifications.map((field) => field.key)
  if (file === 'sap_numbers') return toCsv(gaps.customers, [header(name, (row) => row.name), header(sap, blank), header('note_open_orders', (row) => row.openOrders), header('note_record', (row) => kind(row.sample))])
  if (file === 'trainer_qualifications') return toCsv(gaps.courses.filter((item) => item.noTrainer), [header(trainer, blank), header(code, (row) => row.code), header(until, blank), header('note_course', (row) => row.title), header('note_next_session', (row) => row.next), header('note_priority', (row) => level(row.priority)), header('note_upcoming_sessions', (row) => row.sessions), header('note_record', (row) => kind(row.sample))])
  if (file === 'session_trainers') return toCsv(gaps.sessions.filter((item) => item.noTrainer), [header('session', (row) => row.number), header('course_code', (row) => row.code), header('course', (row) => row.title), header('first_day', (row) => row.starts_on), header('last_day', (row) => row.ends_on), header('trainer_name', blank), header('note_priority', (row) => level(row.priority)), header('note_qualification', (row) => (row.noCover ? 'No trainer is qualified in the portal. Record the qualification first.' : 'A qualified trainer is on file.')), header('note_record', (row) => kind(row.sample))])
  if (file === 'pimcore_products') {
    const filled: Record<string, (row: CourseGap) => string> = { course_code: (row) => row.code, title: (row) => row.title }
    return toCsv(gaps.courses.filter((item) => item.noProduct), [...IMPORT_FIELDS.pimcore_products.map((field) => header<CourseGap>(field.key, filled[field.key] ?? blank)), header('note_next_session', (row) => row.next), header('note_priority', (row) => level(row.priority)), header('note_record', (row) => kind(row.sample))])
  }
  if (file === 'docebo_listings') {
    // The start date stays empty on purpose: the import compares the date in Docebo with the calendar, so it has to come from Docebo.
    const filled: Record<string, (row: SessionGap) => string> = { course_code: (row) => row.code }
    return toCsv(gaps.sessions.filter((item) => item.noListing), [...IMPORT_FIELDS.docebo_sessions.map((field) => header<SessionGap>(field.key, filled[field.key] ?? blank)), header('note_portal_session', (row) => row.number), header('note_portal_date', (row) => row.starts_on), header('note_course', (row) => row.title), header('note_priority', (row) => level(row.priority)), header('note_record', (row) => kind(row.sample))])
  }
  return toCsv<never>([], [header('date', blank), header('name', blank)])
}

/** The number of rows a work file holds. */
export function workFileRows(file: WorkFile, gaps: Gaps): number {
  if (file === 'sap_numbers') return gaps.customers.length
  if (file === 'trainer_qualifications') return gaps.courses.filter((item) => item.noTrainer).length
  if (file === 'session_trainers') return gaps.sessions.filter((item) => item.noTrainer).length
  if (file === 'pimcore_products') return gaps.courses.filter((item) => item.noProduct).length
  if (file === 'docebo_listings') return gaps.sessions.filter((item) => item.noListing).length
  return 0
}

/** Sales with Marketing access reads the webshop files. The other files belong to roles that read customers and trainers. */
export function workFilesFor(role: string): WorkFile[] {
  return role === 'sales' ? ['pimcore_products', 'docebo_listings', 'non_working_days'] : [...WORK_FILES]
}
