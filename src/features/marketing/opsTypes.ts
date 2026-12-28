import type { Campaign, CampaignTouch } from './campaigns'
import type { Candidate, FieldChange, ImportKind, ImportSummary, MatchStatus, RowAction, RowFlag, VerificationField } from './importing'
import type { MarketingPriority } from './sla'
import type { MarketingKind } from './types'

/** Request statuses once the Marketing operations update is in the database. */
export type OpsStatus = 'new' | 'in_progress' | 'awaiting_info' | 'done' | 'declined' | 'cancelled'
export const OPS_STATUS_LABELS: Record<OpsStatus, string> = { new: 'New', in_progress: 'In progress', awaiting_info: 'Awaiting information', done: 'Completed', declined: 'Declined', cancelled: 'Cancelled' }
export const OPS_STATUS_CLASS: Record<OpsStatus, string> = { new: 'pending', in_progress: 'in_progress', awaiting_info: 'waitlisted', done: 'completed', declined: 'rejected', cancelled: 'cancelled' }
export const OPS_OPEN: OpsStatus[] = ['new', 'in_progress', 'awaiting_info']
export const ORIGIN_LABELS = { person: 'Colleague', session_change: 'Session change', reconciliation: 'Reconciliation' } as const

export interface OpsRequest {
  id: string
  request_number: number
  kind: MarketingKind
  title: string
  details: string | null
  needed_by: string
  status: OpsStatus
  response_note: string | null
  version: number
  requested_by: string
  session_id: string | null
  created_at: string
  updated_at: string
  assigned_to: string | null
  priority: MarketingPriority
  origin: keyof typeof ORIGIN_LABELS
  due_agreed: boolean
  course_id: string | null
  campaign_id: string | null
  completion_evidence: string | null
  completed_at: string | null
  completed_by: string | null
  verified_at: string | null
  verified_by: string | null
}

export interface RequestActivity { id: number; request_id: string; actor_id: string | null; action: string; from_value: string | null; to_value: string | null; note: string | null; occurred_at: string }

export interface VerificationFields {
  last_verified_at: string | null
  verified_by: string | null
  verification_method: 'manual' | 'external' | 'external_partial' | null
  /** Present once the import integrity update is in the database. */
  publication_state?: 'published' | 'unpublished' | 'unknown' | null
  verified_fields?: VerificationField[] | null
  unverified_fields?: VerificationField[] | null
  verification_evidence: string | null
  discrepancy_status: 'none' | 'open' | 'resolved'
  discrepancy_note: string | null
  corrective_action: string | null
  resolved_at: string | null
  resolved_by: string | null
}

export interface SessionListing extends VerificationFields { session_id: string; docebo_id: string | null; is_live: boolean; listed_starts_at: string | null; webshop_url: string | null }
export interface CourseProduct extends VerificationFields { course_id: string; pimcore_id: string | null; is_live: boolean }

export interface ImportBatch {
  id: string
  batch_number: number
  kind: ImportKind
  file_name: string
  status: 'previewed' | 'applied' | 'reverted'
  total_rows: number
  summary: Partial<ImportSummary>
  file_hash?: string | null
  created_by: string | null
  created_at: string
  applied_at: string | null
  reverted_at: string | null
  /** Rows of the file that are recorded. */
  recorded_rows?: number
}

export interface ImportBatchRow { id: number; batch_id: string; row_number: number; external_id: string | null; payload: Record<string, string | boolean | null>; match_status: MatchStatus; course_id: string | null; session_id: string | null; message: string | null; applied: boolean
  action: RowAction | null; flags: RowFlag[]; changes: FieldChange[] | null; verified_fields: VerificationField[] | null; unverified_fields: VerificationField[] | null; candidates: Candidate[] | null
  resolution: 'confirm_mapping' | 'select_record' | 'keep_portal' | 'reject_match' | null; resolution_reason: string | null; resolved_by: string | null; resolved_at: string | null; stale: boolean; revert_note: string | null }

export interface Person { id: string; full_name: string }

export const displayBatchNumber = (value: number) => `IMP-${String(value).padStart(5, '0')}`

export type { Campaign, CampaignTouch }
