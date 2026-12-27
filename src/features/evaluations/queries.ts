import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import type { PublicSurvey, SessionEvaluation, SurveyProgress, SurveyResponse } from './types'

export async function getEvaluations(): Promise<{ evaluations: SessionEvaluation[]; responses: SurveyResponse[]; progress: Map<string, SurveyProgress> | null }> {
  const supabase = await createClient()
  const [evaluations, responses, progress] = await Promise.all([
    fetchAll((from, to) => supabase.from('session_evaluations').select('session_id, survey_status, closes_on, summary, follow_up, completed_by, completed_at').order('session_id').range(from, to)),
    fetchAll((from, to) => supabase.from('survey_responses').select('id, session_id, course_rating, trainer_rating, materials_rating, logistics_rating, recommend_score, liked, improve').order('id').range(from, to)),
    fetchAll((from, to) => supabase.rpc('survey_progress').order('session_id').range(from, to)),
  ])
  if (evaluations.error || responses.error) throw new Error('Evaluation data could not be loaded.')
  return {
    evaluations: (evaluations.data ?? []) as SessionEvaluation[],
    responses: (responses.data ?? []) as SurveyResponse[],
    // Null while the database update for single-use links is waiting.
    progress: progress.error ? null : new Map(((progress.data ?? []) as SurveyProgress[]).map((item) => [item.session_id, item])),
  }
}

export async function getPublicSurvey(token: string): Promise<PublicSurvey | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('get_survey_access', { p_token: token })
  if (error) throw new Error('The survey could not be loaded.')
  return ((data ?? []) as PublicSurvey[])[0] ?? null
}

/** The people of one session who hold a link. Operations only. It does not say who used it. */
export async function getSurveyLinkHolders(sessionId: string): Promise<Set<string>> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('survey_link_holders', { p_session_id: sessionId })
  if (error) throw new Error('The survey links could not be loaded.')
  return new Set(((data ?? []) as { participant_id: string }[]).map((row) => row.participant_id))
}
