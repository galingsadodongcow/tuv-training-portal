export interface SessionEvaluation {
  session_id: string
  survey_status: 'open' | 'closed'
  closes_on: string | null
  summary: string | null
  follow_up: string | null
  completed_by: string | null
  completed_at: string | null
}

export interface SurveyResponse {
  id: string
  session_id: string
  course_rating: number
  trainer_rating: number
  materials_rating: number
  logistics_rating: number
  recommend_score: number
  liked: string | null
  improve: string | null
}

export interface PublicSurvey {
  course_title: string
  trainer_name: string | null
  starts_at: string
  state: 'open' | 'used' | 'closed'
}

/** Counts of one survey. They never say who answered. */
export interface SurveyProgress {
  session_id: string
  eligible: number
  links: number
  answered: number
  results_open: boolean
}
