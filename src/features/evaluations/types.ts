export interface SessionEvaluation {
  session_id: string
  survey_token: string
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
  trainer_name: string
  starts_at: string
  is_open: boolean
}
