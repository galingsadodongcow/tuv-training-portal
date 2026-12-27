import type { Participant } from '@/features/delivery/types'
import type { SessionEvaluation, SurveyProgress, SurveyResponse } from './types'

export const RATING_QUESTIONS = [
  { field: 'course_rating', label: 'Course content', question: 'How do you rate the course content?' },
  { field: 'trainer_rating', label: 'Trainer', question: 'How do you rate the trainer?' },
  { field: 'materials_rating', label: 'Materials', question: 'How do you rate the training materials?' },
  { field: 'logistics_rating', label: 'Venue or online setup', question: 'How do you rate the venue or online setup?' },
] as const

export type RatingField = (typeof RATING_QUESTIONS)[number]['field']

export function averageRating(responses: SurveyResponse[], field: RatingField): number | null {
  if (!responses.length) return null
  return responses.reduce((sum, item) => sum + item[field], 0) / responses.length
}

// Net Promoter Score: share scoring 9 or 10, less the share scoring 6 or below.
export function netPromoterScore(responses: Pick<SurveyResponse, 'recommend_score'>[]): number | null {
  if (!responses.length) return null
  const promoters = responses.filter((item) => item.recommend_score >= 9).length
  const detractors = responses.filter((item) => item.recommend_score <= 6).length
  return Math.round(((promoters - detractors) / responses.length) * 100)
}

/** Results need this many answers. Fewer would point at a person. The database holds the same limit. */
export const MINIMUM_ANSWERS = 3

/** Same rule as survey_eligible in the database: a seat was held and the person was not absent. */
export function surveyEligible(participant: Pick<Participant, 'status' | 'attendance_status'>): boolean {
  return !['waitlisted', 'cancelled', 'transferred', 'no_show'].includes(participant.status) && participant.attendance_status !== 'absent'
}

/** Says why results are hidden, or null when they show. */
export function hiddenResultsReason(progress: Pick<SurveyProgress, 'answered' | 'results_open'> | undefined, state: EvaluationState): string | null {
  if (!progress || progress.results_open) return null
  if (state === 'collecting') return `Results show after the survey closes, with at least ${MINIMUM_ANSWERS} answers. This protects the people who answer.`
  return progress.answered ? `Fewer than ${MINIMUM_ANSWERS} people answered, so the results stay hidden. This protects the people who answered.` : null
}

export type EvaluationState = 'not_started' | 'collecting' | 'to_evaluate' | 'completed'

export function evaluationState(evaluation: SessionEvaluation | undefined, today: string): EvaluationState {
  if (!evaluation) return 'not_started'
  if (evaluation.completed_at) return 'completed'
  return evaluation.survey_status === 'open' && evaluation.closes_on !== null && evaluation.closes_on >= today
    ? 'collecting' : 'to_evaluate'
}

export const EVALUATION_LABELS: Record<EvaluationState, string> = {
  not_started: 'Not started',
  collecting: 'Collecting answers',
  to_evaluate: 'To evaluate',
  completed: 'Completed',
}

export function formatRating(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(1)} / 5`
}

export function isSurveyToken(value: string): boolean {
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
}

export function integerInRange(raw: string, min: number, max: number): number | null {
  if (!/^\d{1,2}$/.test(raw)) return null
  const parsed = Number(raw)
  return parsed >= min && parsed <= max ? parsed : null
}
