import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { MetricCard } from '@/components/ui/MetricCard'
import { SortTable } from '@/components/ui/SortTable'
import { currentManilaDate } from '@/features/delivery/calendar'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displaySessionNumber, formatSessionDate } from '@/features/delivery/rules'
import { getEvaluations } from '@/features/evaluations/queries'
import { averageRating, EVALUATION_LABELS, evaluationState, formatRating, netPromoterScore, surveyEligible } from '@/features/evaluations/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canViewEvaluations } from '@/lib/permissions'

export const metadata = { title: 'Evaluations' }

const ORDERS = [['date.desc', 'Newest first'], ['date.asc', 'Oldest first'], ['status.desc', 'To evaluate first']] as const
/** The evaluation Operations still owes comes first, the finished ones last. */
const EVALUATION_URGENCY = ['to_evaluate', 'not_started', 'collecting', 'completed']

export default async function EvaluationsPage() {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canViewEvaluations(profile.role)) redirect('/?refused=1')
  const [delivery, { evaluations, responses, progress }] = await Promise.all([getDeliveryWorkspace(), getEvaluations()])
  const today = currentManilaDate()
  const evaluationBySession = new Map(evaluations.map((item) => [item.session_id, item]))
  const courseName = new Map(delivery.courses.map((item) => [item.id, `${item.code} · ${item.title}`]))
  const trainerName = new Map(delivery.trainers.map((item) => [item.id, item.name]))
  const rows = delivery.sessions
    .filter((session) => ['in_progress', 'completed'].includes(session.status) || evaluationBySession.has(session.id))
    .sort((a, b) => b.starts_at.localeCompare(a.starts_at))
    .map((session) => ({
      session,
      state: evaluationState(evaluationBySession.get(session.id), today),
      answers: responses.filter((item) => item.session_id === session.id),
    }))
  const pending = rows.filter(({ session, state }) => session.status === 'completed' && state !== 'completed').length
  const nps = netPromoterScore(responses)

  return (
    <AppShell profile={profile} active="evaluations">
      <div className="page-heading"><div><h1>Participant surveys and evaluations</h1><p>Each participant answers once, with a personal link and no login. Results show after a survey closes with at least 3 answers.</p></div><div className="summary-chip">{pending} to complete</div></div>
      <section className="metric-grid" aria-label="Evaluation summary">
        <MetricCard label="Course rating" value={formatRating(averageRating(responses, 'course_rating'))} detail={`${responses.length} answers in closed surveys`} />
        <MetricCard label="Trainer rating" value={formatRating(averageRating(responses, 'trainer_rating'))} detail="All surveyed sessions" />
        <MetricCard label="Recommendation score" value={nps === null ? '—' : nps} detail="NPS, from -100 to 100" />
        <MetricCard label="Evaluations" value={rows.filter(({ state }) => state === 'completed').length} detail="Completed" />
      </section>
      <section className="workspace-section" aria-labelledby="evaluation-sessions"><div className="section-heading"><div><h2 id="evaluation-sessions">Sessions</h2><p>A session appears here once it starts.</p></div></div>
        {rows.length ? <SortTable name="evaluations" className="stack-table" columns={[{ label: 'Session', sort: 'session', kind: 'number' }, { label: 'Course / trainer', sort: 'course' }, { label: 'Date', sort: 'date', kind: 'date' }, { label: 'Answers', sort: 'answers', kind: 'number' }, { label: 'Course', name: 'Course rating', sort: 'rating', kind: 'number' }, { label: 'Trainer', name: 'Trainer rating', sort: 'trainer', kind: 'number' }, { label: 'Status', sort: 'status', kind: 'rank' }]} usual="date.desc" choices={ORDERS} rows={rows.map(({ session, state, answers }) => ({ id: session.id, sort: { session: session.session_number, course: courseName.get(session.course_id), date: session.starts_at, answers: progress?.get(session.id)?.answered ?? 0, rating: averageRating(answers, 'course_rating'), trainer: averageRating(answers, 'trainer_rating'), status: EVALUATION_URGENCY.indexOf(state) }, row: (<tr>
          <td data-label="Session"><Link className="code table-link" href={`/evaluations/${session.id}`}>{displaySessionNumber(session.session_number)}</Link></td>
          <td data-label="Course / trainer"><span className="cell-title">{courseName.get(session.course_id)}</span><span className="cell-subtitle">{session.trainer_id ? trainerName.get(session.trainer_id) : 'Trainer to be assigned'}</span></td>
          <td data-label="Date">{formatSessionDate(session.starts_at)}</td>
          <td data-label="Answers">{progress?.get(session.id)?.answered ?? 0} of {delivery.participants.filter((item) => item.session_id === session.id && surveyEligible(item)).length}</td>
          <td data-label="Course">{formatRating(averageRating(answers, 'course_rating'))}</td>
          <td data-label="Trainer">{formatRating(averageRating(answers, 'trainer_rating'))}</td>
          <td data-label="Status"><span className={`workflow-status status-${state}`}>{EVALUATION_LABELS[state]}</span></td>
        </tr>) }))} /> : <EmptyState>No session has started yet.</EmptyState>}
      </section>
    </AppShell>
  )
}
