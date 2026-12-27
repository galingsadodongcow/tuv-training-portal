import { manilaDateKey } from '../delivery/calendar'
import { REQUIRED_FIELDS, VERIFICATION_FIELD_LABELS, type VerificationField } from './importing'
import type { VerificationFields } from './opsTypes'
import { verificationState, type VerificationState } from './reconcile'
import type { MarketingRow } from './workspace'

const REQUIRED = new Set<VerificationField>([...REQUIRED_FIELDS.pimcore_products, ...REQUIRED_FIELDS.docebo_sessions])

/** States that rest on evidence. Every other listing counts as not verified. */
export const VERIFIED_STATES: VerificationState[] = ['partially_verified', 'manually_verified', 'externally_verified']

export const missingRequired = (fields: VerificationFields | undefined) => (fields?.unverified_fields ?? []).filter((field) => REQUIRED.has(field)).map((field) => VERIFICATION_FIELD_LABELS[field])
export const verifiedOn = (fields: VerificationFields | undefined) => fields?.last_verified_at ? manilaDateKey(fields.last_verified_at) : null

/** Verification of one session listing. The Verification page and the Today list use this one rule. */
export function listingCheck(row: MarketingRow, fields: VerificationFields | undefined, today: string, soonDays: number) {
  return verificationState({ sellable: row.sellable, externalId: row.doceboId, live: row.listingLive, lastVerifiedOn: verifiedOn(fields), method: fields?.verification_method ?? null, unverified: missingRequired(fields), discrepancyOpen: fields?.discrepancy_status === 'open', datesDiffer: row.gaps.includes('dates'), removal: row.gaps.includes('remove'), days: row.days }, today, soonDays)
}
