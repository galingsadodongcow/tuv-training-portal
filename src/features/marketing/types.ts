export type MarketingKind = 'campaign' | 'social_post' | 'email' | 'design' | 'webshop' | 'other'
export type MarketingStatus = 'new' | 'in_progress' | 'awaiting_info' | 'done' | 'declined' | 'cancelled'

export interface CourseWebshop {
  course_id: string
  pimcore_id: string | null
  is_live: boolean
}

export interface SessionWebshop {
  session_id: string
  docebo_id: string | null
  is_live: boolean
  listed_starts_at: string | null
}

export interface MarketingRequest {
  id: string
  request_number: number
  kind: MarketingKind
  title: string
  details: string | null
  needed_by: string
  status: MarketingStatus
  response_note: string | null
  version: number
  requested_by: string
  // Set when a change to this session created the request.
  session_id: string | null
  created_at: string
  updated_at: string
}

export interface MarketingWorkspace {
  courses: CourseWebshop[]
  sessions: SessionWebshop[]
  requests: MarketingRequest[]
  /** Active standard prices, to show a course that has none for a delivery type. */
  prices: { course_id: string; learning_type: string }[]
}
