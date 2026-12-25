import { describe, expect, it } from 'vitest'
import { averageRating, evaluationState, integerInRange, isSurveyToken, netPromoterScore, surveySeats } from './rules'
import type { SessionEvaluation, SurveyResponse } from './types'

const response = (course_rating: number, recommend_score: number): SurveyResponse => ({
  id: 'r', session_id: 's', course_rating, trainer_rating: 5, materials_rating: 4, logistics_rating: 3, recommend_score, liked: null, improve: null,
})
const evaluation: SessionEvaluation = {
  session_id: 's', survey_token: 't', survey_status: 'open', closes_on: '2026-12-31', summary: null, follow_up: null, completed_by: null, completed_at: null,
}

describe('evaluation rules', () => {
  it('averages ratings and shows nothing without answers', () => {
    expect(averageRating([], 'course_rating')).toBeNull()
    expect(averageRating([response(5, 10), response(4, 7)], 'course_rating')).toBe(4.5)
  })

  it('scores promoters less detractors and ignores 7 and 8', () => {
    expect(netPromoterScore([])).toBeNull()
    expect(netPromoterScore([response(5, 10), response(5, 9), response(5, 8), response(5, 6)])).toBe(25)
  })

  it('counts only people who hold a seat', () => {
    expect(surveySeats([
      { session_id: 's', status: 'completed' }, { session_id: 's', status: 'no_show' },
      { session_id: 's', status: 'waitlisted' }, { session_id: 'other', status: 'completed' },
    ], 's')).toBe(1)
  })

  it('moves from collecting to evaluating after the closing date', () => {
    expect(evaluationState(undefined, '2026-12-30')).toBe('not_started')
    expect(evaluationState(evaluation, '2026-12-31')).toBe('collecting')
    expect(evaluationState(evaluation, '2027-01-01')).toBe('to_evaluate')
    expect(evaluationState({ ...evaluation, survey_status: 'closed', completed_at: '2027-01-02' }, '2027-01-02')).toBe('completed')
  })

  it('rejects malformed tokens and scores', () => {
    expect(isSurveyToken('086c332e-0666-4048-b2fc-627b2dc6c455')).toBe(true)
    expect(isSurveyToken('086c332e')).toBe(false)
    expect(integerInRange('0', 0, 10)).toBe(0)
    expect(integerInRange('', 0, 10)).toBeNull()
    expect(integerInRange('6', 1, 5)).toBeNull()
  })
})
