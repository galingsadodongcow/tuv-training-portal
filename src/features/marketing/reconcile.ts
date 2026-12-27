/**
 * Publication verification and reconciliation. The portal never reads Pimcore, Docebo or the webshop.
 * "Verified" always rests on evidence a person recorded or on an export file that was imported.
 */
export type VerificationState = 'removal_required' | 'publication_discrepancy' | 'missing_reference' | 'pending_publication' | 'recorded_published' | 'verification_overdue' | 'partially_verified' | 'manually_verified' | 'externally_verified' | 'not_applicable'

export const VERIFICATION_LABELS: Record<VerificationState, string> = {
  removal_required: 'Removal required',
  publication_discrepancy: 'Publication discrepancy',
  missing_reference: 'Missing external reference',
  pending_publication: 'Pending publication',
  recorded_published: 'Recorded as published',
  verification_overdue: 'Verification overdue',
  partially_verified: 'Partially verified',
  manually_verified: 'Manually verified',
  externally_verified: 'Externally verified',
  not_applicable: 'Not on sale',
}

/** Work first. */
export const VERIFICATION_ORDER: VerificationState[] = ['removal_required', 'publication_discrepancy', 'missing_reference', 'pending_publication', 'verification_overdue', 'recorded_published', 'partially_verified', 'manually_verified', 'externally_verified', 'not_applicable']
export const VERIFICATION_CLASS: Record<VerificationState, string> = {
  removal_required: 'rejected', publication_discrepancy: 'rejected', missing_reference: 'pending', pending_publication: 'pending', recorded_published: 'open', verification_overdue: 'pending', partially_verified: 'open', manually_verified: 'active', externally_verified: 'active', not_applicable: 'cancelled',
}

/**
 * How often a record is checked, in days. Sessions that start soon: daily. Other public sessions: weekly.
 * Products of the master catalogue: monthly. "Soon" is 14 days until the project owner sets another window.
 */
export const VERIFICATION_RULES = { soonDays: 14, soonEvery: 1, sessionEvery: 7, productEvery: 30 }

export interface VerificationInput {
  /** On sale now: public, published, not started. */
  sellable: boolean
  externalId: string | null
  live: boolean
  lastVerifiedOn: string | null
  method: 'manual' | 'external' | 'external_partial' | null
  /** Names of the fields the export file did not hold. They stay unverified. */
  unverified?: string[]
  discrepancyOpen: boolean
  /** The recorded listing date differs from the calendar. */
  datesDiffer: boolean
  /** Recorded live while the session is no longer on sale. */
  removal: boolean
  /** Days until the start. Null for a product. */
  days: number | null
}

const dayNumber = (dateKey: string) => Math.round(Date.parse(`${dateKey}T00:00:00Z`) / 86_400_000)

export function verificationEvery(days: number | null, soonDays: number = VERIFICATION_RULES.soonDays): number {
  if (days === null) return VERIFICATION_RULES.productEvery
  return days <= soonDays ? VERIFICATION_RULES.soonEvery : VERIFICATION_RULES.sessionEvery
}

export function verificationState(input: VerificationInput, today: string, soonDays: number = VERIFICATION_RULES.soonDays): { state: VerificationState; why: string } {
  if (input.removal) return { state: 'removal_required', why: 'The portal record says live, and the session is no longer on sale.' }
  if (!input.sellable) return { state: 'not_applicable', why: 'Not on sale, so there is nothing to verify.' }
  if (input.discrepancyOpen) return { state: 'publication_discrepancy', why: 'A discrepancy was recorded and is not resolved.' }
  if (input.live && input.datesDiffer) return { state: 'publication_discrepancy', why: 'The calendar date changed after the listing was recorded.' }
  if (!input.externalId) return { state: 'missing_reference', why: 'No external ID is on record.' }
  if (!input.live) return { state: 'pending_publication', why: 'An external ID is on record. The record does not say live.' }
  if (!input.lastVerifiedOn || !input.method) return { state: 'recorded_published', why: 'Recorded as live by Marketing. No check with evidence is on record.' }
  const every = verificationEvery(input.days, soonDays)
  const age = dayNumber(today) - dayNumber(input.lastVerifiedOn)
  if (age >= every) return { state: 'verification_overdue', why: `Last check ${age} ${age === 1 ? 'day' : 'days'} ago. This record is checked every ${every} ${every === 1 ? 'day' : 'days'}.` }
  if (input.method === 'manual') return { state: 'manually_verified', why: 'Checked by a person, with evidence on record.' }
  // A file that left a required field out never gives "externally verified", whatever the portal holds for that field.
  if (input.method === 'external_partial') return { state: 'partially_verified', why: `Found in an imported export file. Not in the file, so not verified: ${input.unverified?.length ? input.unverified.join(', ').toLowerCase() : 'at least one required field'}.` }
  return { state: 'externally_verified', why: 'Found in an imported export file with every required field.' }
}

export type ReconciliationClass = 'published_public' | 'pending_publication' | 'awaiting_matching' | 'missing_listing' | 'publication_discrepancy' | 'removal_required' | 'unpublished_public' | 'private' | 'internal' | 'cancelled' | 'completed'

export const RECONCILIATION_LABELS: Record<ReconciliationClass, string> = {
  published_public: 'Published public training',
  pending_publication: 'Pending publication',
  awaiting_matching: 'External listing awaiting matching',
  missing_listing: 'Missing external listing',
  publication_discrepancy: 'Publication discrepancy',
  removal_required: 'Removal required',
  unpublished_public: 'Unpublished public training',
  private: 'Private training',
  internal: 'Internal training',
  cancelled: 'Cancelled training',
  completed: 'Completed training',
}

export const RECONCILIATION_ORDER: ReconciliationClass[] = ['removal_required', 'publication_discrepancy', 'awaiting_matching', 'missing_listing', 'pending_publication', 'published_public', 'unpublished_public', 'private', 'internal', 'cancelled', 'completed']
/** The classes that are work for Marketing. The others are listed so that no session counts as a failure by mistake. */
export const RECONCILIATION_WORK: ReconciliationClass[] = ['removal_required', 'publication_discrepancy', 'awaiting_matching', 'missing_listing', 'pending_publication']

export interface ReconciliationInput {
  offering: string
  status: string
  publication: string
  started: boolean
  externalId: string | null
  live: boolean
  discrepancyOpen: boolean
  datesDiffer: boolean
  /** A row of an import file names this session's course and found no session. */
  unmatchedImport: boolean
}

/** One class per session. A session without a Docebo record is a missing listing only when it is public, published and still to come. */
export function reconciliationClass(input: ReconciliationInput): ReconciliationClass {
  const onSale = input.offering === 'public' && input.publication === 'published' && ['scheduled', 'open'].includes(input.status) && !input.started
  if (input.live && !onSale && !input.started) return 'removal_required'
  if (input.status === 'cancelled') return 'cancelled'
  if (input.status === 'completed' || input.started) return 'completed'
  if (input.offering === 'private') return 'private'
  if (input.offering === 'internal') return 'internal'
  if (input.publication !== 'published') return 'unpublished_public'
  if (input.discrepancyOpen || (input.live && input.datesDiffer)) return 'publication_discrepancy'
  if (input.live && input.externalId) return 'published_public'
  if (input.externalId || input.live) return 'pending_publication'
  return input.unmatchedImport ? 'awaiting_matching' : 'missing_listing'
}
