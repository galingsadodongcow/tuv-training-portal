import type { LearningType } from '@/features/training/types'

export type SessionStatus = 'scheduled' | 'open' | 'in_progress' | 'completed' | 'cancelled'
export type OfferingType = 'public' | 'private' | 'internal'
export type PublicationStatus = 'draft' | 'published' | 'closed'
export type GoStatus = 'pending' | 'go' | 'no_go'
export type ParticipantStatus = 'registered' | 'waitlisted' | 'confirmed' | 'transferred' | 'cancelled' | 'completed' | 'no_show'
export type AttendanceStatus = 'pending' | 'present' | 'partial' | 'absent'
export type AssessmentStatus = 'not_required' | 'pending' | 'passed' | 'failed'
export type CertificateStatus = 'not_eligible' | 'eligible' | 'issued' | 'revoked'

export interface DeliverySession {
  id: string
  session_number: number
  order_id: string | null
  order_line_id: string | null
  course_id: string
  learning_type: LearningType
  trainer_id: string | null
  venue_id: string
  room_id: string | null
  operations_owner_id: string
  status: SessionStatus
  starts_at: string
  ends_at: string
  timezone: string
  capacity: number
  minimum_participants: number
  offering_type: OfferingType
  publication_status: PublicationStatus
  go_status: GoStatus
  go_decided_by: string | null
  go_decided_at: string | null
  go_reason: string | null
  notes: string | null
  cancellation_reason: string | null
  created_at: string
  /** Changes on every save. The side panel sends it back so that a stale screen cannot overwrite a colleague. */
  updated_at: string
}

export interface Participant {
  id: string
  participant_number: number
  session_id: string
  customer_id: string
  order_line_id: string | null
  full_name: string
  email: string | null
  phone: string | null
  employee_reference: string | null
  status: ParticipantStatus
  attendance_status: AttendanceStatus
  attended_minutes: number | null
  assessment_status: AssessmentStatus
  assessment_score: number | null
  certificate_status: CertificateStatus
  certificate_number: string | null
  certificate_issued_at: string | null
  certificate_note: string | null
  created_at: string
}

export interface DeliveryOrder {
  id: string
  order_number: number
  customer_id: string
  sales_owner_id: string
  operations_owner_id: string | null
  operations_target_id: string | null
  status: string
  requested_start_date: string | null
}

export interface DeliveryOrderLine {
  id: string
  order_id: string
  course_id: string
  learning_type: LearningType
  participant_count: number
  delivery_intent: 'existing_session' | 'private_session' | 'operations_to_assign'
  session_id: string | null
}

export interface DeliveryCourse {
  id: string
  category_id: string
  code: string
  title: string
  duration_minutes: number
  default_capacity: number
  default_min_participants: number
  /** Public webshop page. Absent when none is on record. */
  webshop_url?: string | null
  /** True when the course ends with an assessment. */
  assessment_required?: boolean
  /** Approved attendance rule. Absent while the database does not hold the rule yet. */
  attendance_rule?: { minimumPercent: number | null; overrideAllowed: boolean }
}

/** A manager's decision to grant a certificate to a participant who missed time. */
export interface CertificateDecision {
  participant_id: string
  session_id: string
  reason: string
  decided_by: string
  decided_at: string
}

/** A manager's sign-off of the certificates of one session. */
export interface CertificateSignoff {
  session_id: string
  requested_at: string
  requested_by: string
  signed_at: string | null
  signed_by: string | null
}

export interface DeliveryTrainer {
  id: string
  name: string
  is_active: boolean
}

export interface DeliveryTrainerCourse {
  trainer_id: string
  course_id: string
  qualified_until: string | null
  is_active: boolean
}

export interface DeliveryVenue {
  id: string
  name: string
  venue_type: 'physical' | 'virtual'
  capacity: number | null
  address: string | null
  is_active: boolean
}

export interface DeliveryRoom {
  id: string
  venue_id: string
  name: string
  capacity: number
  equipment: string | null
  is_active: boolean
}

export interface DeliveryScheduleBlock {
  id: string
  session_id: string
  block_number: number
  trainer_id: string | null
  venue_id: string
  room_id: string | null
  starts_at: string
  ends_at: string
}

export interface SessionReservation {
  id: string
  session_id: string
  order_line_id: string
  requested_seats: number
  confirmed_seats: number
  waitlisted_seats: number
  status: 'confirmed' | 'partial' | 'waitlisted' | 'released'
}

export interface DeliveryCategory {
  id: string
  parent_id: string | null
  name: string
}

export interface DeliveryCustomer {
  id: string
  name: string
}

export interface DeliveryProfile {
  id: string
  full_name: string
}

export interface DeliveryWorkspace {
  sessions: DeliverySession[]
  participants: Participant[]
  orders: DeliveryOrder[]
  orderLines: DeliveryOrderLine[]
  courses: DeliveryCourse[]
  trainers: DeliveryTrainer[]
  trainerCourses: DeliveryTrainerCourse[]
  venues: DeliveryVenue[]
  customers: DeliveryCustomer[]
  profiles: DeliveryProfile[]
  rooms: DeliveryRoom[]
  scheduleBlocks: DeliveryScheduleBlock[]
  reservations: SessionReservation[]
  categories: DeliveryCategory[]
  certificateSignoffs: CertificateSignoff[]
  certificateDecisions: CertificateDecision[]
  /** False while the database does not hold the management decision yet. */
  decisionRule: boolean
  /** False while the database does not hold the sign-off rule yet. Certificates are then issued as before. */
  signoffRule: boolean
}
