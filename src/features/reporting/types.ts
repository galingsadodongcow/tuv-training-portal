import type { SessionStatus } from '@/features/delivery/types'

export type ReportingMode = 'live' | 'simulation'

export interface ReportingFilters {
  from: string
  to: string
  customerId: string
  courseId: string
  trainerId: string
  venueId: string
  currency: string
}

export interface ReportMetric {
  label: string
  value: number | string
  detail: string
  format: 'number' | 'percent' | 'currency'
}

export interface MonthlyDeliveryPoint {
  key: string
  label: string
  sessions: number
  enrolled: number
  capacity: number
}

export interface PipelinePoint {
  key: string
  label: string
  count: number
  value: number
}

export interface OutcomePoint {
  key: string
  label: string
  count: number
}

export interface CoursePerformanceRow {
  id: string
  code: string
  title: string
  sessions: number
  enrolled: number
  capacity: number
  utilization: number | null
  completedOutcomes: number
  certificates: number
}

export interface TrainerPerformanceRow {
  id: string
  name: string
  sessions: number
  /** Scheduled training hours from the schedule blocks. Not attendance and not verified teaching time. */
  deliveryHours: number
  /** Hours from session start to session end, nights included. Live reports only. */
  elapsedHours?: number
  enrolled: number
  waitlisted: number
}

export interface DeliveryFollowUp {
  id: string
  sessionNumber: number
  course: string
  startsAt: string
  status: SessionStatus
  enrolled: number
  capacity: number
  waitlisted: number
  pendingOutcomes: number
}

export interface ManagementReport {
  mode: ReportingMode
  currency: string
  availableCurrencies: string[]
  metrics: ReportMetric[]
  monthlyDelivery: MonthlyDeliveryPoint[]
  pipeline: PipelinePoint[]
  outcomes: OutcomePoint[]
  courses: CoursePerformanceRow[]
  trainers: TrainerPerformanceRow[]
  followUps: DeliveryFollowUp[]
  /** All sessions to follow up, also the ones past the first ten. */
  followUpTotal?: number
  /** Live reports only. Counts of the records in the same filter scope as the metrics above. */
  funnel?: CountPoint[]
  quotes?: CountPoint[]
  sessionStatus?: CountPoint[]
  owners?: OwnerRow[]
  /** Orders that count toward committed value. */
  committedOrders?: number
  committedValue?: number
  /** The filtered records, for sections that summarize them further. */
  scope?: { inquiryIds: string[]; sessionIds: string[] }
  sourceCounts: {
    inquiries: number
    orders: number
    sessions: number
    participants: number
  }
}

export interface CountPoint {
  key: string
  label: string
  count: number
}

export interface OwnerRow {
  id: string
  name: string
  leads: number
  open: number
  won: number
  lost: number
  /** Won leads divided by closed leads. Null while none has closed. */
  conversion: number | null
}
