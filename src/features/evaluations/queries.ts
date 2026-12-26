import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import type { PublicSurvey, SessionEvaluation, SurveyResponse } from './types'

export async function getEvaluations(): Promise<{ evaluations: SessionEvaluation[]; responses: SurveyResponse[] }> {
  const supabase = await createClient()
  const [evaluations, responses] = await Promise.all([
    fetchAll((from, to) => supabase.from('session_evaluations').select('session_id, survey_token, survey_status, closes_on, summary, follow_up, completed_by, completed_at').order('session_id').range(from, to)),
    fetchAll((from, to) => supabase.from('survey_responses').select('id, session_id, course_rating, trainer_rating, materials_rating, logistics_rating, recommend_score, liked, improve').order('id').range(from, to)),
  ])
  if (evaluations.error || responses.error) throw new Error('Evaluation data could not be loaded.')
  return {
    evaluations: (evaluations.data ?? []) as SessionEvaluation[],
    responses: (responses.data ?? []) as SurveyResponse[],
  }
}

export async function getPublicSurvey(token: string): Promise<PublicSurvey | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('get_survey', { p_token: token })
  if (error) throw new Error('The survey could not be loaded.')
  return ((data ?? []) as PublicSurvey[])[0] ?? null
}
