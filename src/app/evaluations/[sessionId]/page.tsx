import { BackToList } from '@/components/ui/BackToList'
import { Notice } from '@/components/ui/Notice'
import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { headers } from 'next/headers'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { MetricCard } from '@/components/ui/MetricCard'
import { currentManilaDate } from '@/features/delivery/calendar'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displaySessionNumber, formatSessionDate } from '@/features/delivery/rules'
import { completeEvaluationAction, setSurveyAction } from '@/features/evaluations/actions'
import { SurveyLinks } from '@/features/evaluations/SurveyLinks'
import { getEvaluations, getSurveyLinkHolders } from '@/features/evaluations/queries'
import { averageRating, EVALUATION_LABELS, evaluationState, formatRating, hiddenResultsReason, netPromoterScore, RATING_QUESTIONS, surveyEligible } from '@/features/evaluations/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageDelivery, canViewEvaluations } from '@/lib/permissions'

export const metadata = { title: 'Session evaluation' }

export default async function SessionEvaluationPage({
  params,
  searchParams,
}: {
  params: Promise<{ sessionId: string }>
  searchParams: Promise<{ message?: string; error?: string }>
}) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canViewEvaluations(profile.role)) redirect('/?refused=1')
  const [{ sessionId }, notice, delivery, data, requestHeaders] = await Promise.all([params, searchParams, getDeliveryWorkspace(), getEvaluations(), headers()])
  const session = delivery.sessions.find((item) => item.id === sessionId)
  if (!session) notFound()
  const today = currentManilaDate()
  const evaluation = data.evaluations.find((item) => item.session_id === sessionId)
  const answers = data.responses.filter((item) => item.session_id === sessionId)
  const comments = answers.filter((item) => item.liked || item.improve)
  const state = evaluationState(evaluation, today)
  const course = delivery.courses.find((item) => item.id === session.course_id)
  const trainer = delivery.trainers.find((item) => item.id === session.trainer_id)
  const nps = netPromoterScore(answers)
  const eligible = delivery.participants.filter((item) => item.session_id === sessionId && surveyEligible(item))
  const progress = data.progress?.get(sessionId)
  const answered = progress?.answered ?? 0
  const hidden = hiddenResultsReason(progress, state)
  const mayManage = canManageDelivery(profile.role)
  const holders = mayManage && state === 'collecting' && data.progress ? await getSurveyLinkHolders(sessionId) : null
  const started = ['in_progress', 'completed'].includes(session.status)
  const host = requestHeaders.get('x-forwarded-host') ?? requestHeaders.get('host') ?? ''
  const protocol = requestHeaders.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https')

  return (
    <AppShell profile={profile} active="evaluations">
      <div className="breadcrumb"><BackToList href="/evaluations">Evaluations</BackToList><span>/</span><span>{displaySessionNumber(session.session_number)}</span></div>
      <div className="page-heading"><div><p className="eyebrow">Session evaluation</p><h1>{course?.title}</h1><p>{displaySessionNumber(session.session_number)} · {formatSessionDate(session.starts_at)} · {trainer?.name}</p></div><span className={`workflow-status status-${state}`}>{EVALUATION_LABELS[state]}</span></div>
      <Notice message={notice.message} error={notice.error} />
      <section className="metric-grid" aria-label="Survey results">
        {RATING_QUESTIONS.map(({ field, label }) => <MetricCard key={field} label={label} value={formatRating(averageRating(answers, field))} detail="Average rating" />)}
      </section>

      <div className="detail-layout">
        <div>
          <section className="workspace-section" aria-labelledby="survey-answers">
            <div className="section-heading"><div><h2 id="survey-answers">Participant answers</h2><p>{answered} of {eligible.length} answered{nps !== null ? ` · Recommendation score ${nps}` : ''}. Answers carry no names.</p></div><Link className="table-link" href={`/training/sessions/${session.id}`}>Open session</Link></div>
            {comments.length ? <div className="table-wrap"><table><thead><tr><th>What went well</th><th>What to improve</th></tr></thead><tbody>{comments.map((item) => <tr key={item.id}><td>{item.liked ?? '—'}</td><td>{item.improve ?? '—'}</td></tr>)}</tbody></table></div> : <EmptyState>{hidden ?? 'No written comments yet.'}</EmptyState>}
          </section>
          {evaluation?.completed_at ? <section className="workspace-section" aria-labelledby="evaluation-record"><div className="section-heading"><div><h2 id="evaluation-record">Operations evaluation</h2><p>{delivery.profiles.find((item) => item.id === evaluation.completed_by)?.full_name ?? 'Inactive user'}, {formatSessionDate(evaluation.completed_at)}</p></div></div><div className="form-spaced"><dl className="detail-grid"><div className="detail-wide"><dt>Summary</dt><dd>{evaluation.summary}</dd></div><div className="detail-wide"><dt>Follow-up</dt><dd>{evaluation.follow_up ?? 'None recorded'}</dd></div></dl></div></section> : null}
        </div>

        <aside className="action-panel" aria-label="Evaluation actions">
          <h2>Next step</h2>
          {mayManage && state === 'collecting' && evaluation ? <>
            <p className="action-note">The survey closes after {formatSessionDate(`${evaluation.closes_on}T00:00:00+08:00`)}. {holders?.size ?? 0} of {eligible.length} participants have a link.</p>
            {holders ? <SurveyLinks sessionId={session.id} origin={`${protocol}://${host}`} people={eligible.map((item) => ({ id: item.id, name: item.full_name, email: item.email, hasLink: holders.has(item.id) }))} /> : <p className="action-note">Personal links wait for a database update.</p>}
            <ActionForm name="evaluations-sessionid-1" action={setSurveyAction}><input type="hidden" name="session_id" value={session.id} /><input type="hidden" name="survey_action" value="close" /><SubmitButton className="button-secondary">Close survey</SubmitButton></ActionForm>
          </> : null}
          {mayManage && started && progress?.results_open && state === 'to_evaluate' ? <p className="action-note">The results are open, so this survey stays closed.</p> : null}
          {mayManage && started && ['not_started', 'to_evaluate'].includes(state) && !progress?.results_open ? <ActionForm name="evaluations-sessionid-2" action={setSurveyAction} className="action-form"><input type="hidden" name="session_id" value={session.id} /><input type="hidden" name="survey_action" value="open" /><label className="field"><span>Survey closes on</span><input name="closes_on" type="date" min={today} required /></label><SubmitButton className={state === 'to_evaluate' ? 'button-secondary' : undefined}>{state === 'to_evaluate' ? 'Reopen survey' : 'Open survey'}</SubmitButton></ActionForm> : null}
          {mayManage && session.status === 'completed' ? <ActionForm name="evaluations-sessionid-3" action={completeEvaluationAction} className="action-form"><input type="hidden" name="session_id" value={session.id} /><label className="field"><span>Evaluation summary</span><textarea name="summary" rows={4} minLength={5} maxLength={2000} required defaultValue={evaluation?.summary ?? ''} /></label><label className="field"><span>Follow-up <small>optional</small></span><textarea name="follow_up" rows={3} minLength={3} maxLength={2000} defaultValue={evaluation?.follow_up ?? ''} /></label><SubmitButton>{state === 'completed' ? 'Update evaluation' : 'Complete evaluation'}</SubmitButton>{state === 'collecting' ? <p className="action-note">Completing the evaluation closes the survey.</p> : null}</ActionForm> : null}
          {mayManage && !started ? <p className="action-note">Open the survey once the session has started.</p> : null}
          {!mayManage ? <p className="action-note">Operations runs the survey and records the evaluation.</p> : null}
        </aside>
      </div>
    </AppShell>
  )
}
