import type { Metadata } from 'next'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { formatSessionDate } from '@/features/delivery/rules'
import { submitSurveyAction } from '@/features/evaluations/actions'
import { getPublicSurvey } from '@/features/evaluations/queries'
import { isSurveyToken, RATING_QUESTIONS } from '@/features/evaluations/rules'

export const metadata: Metadata = {
  title: 'Training survey',
  description: 'Tell us about your training session.',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

function Scale({ name, min, max, low, high, legend }: { name: string; min: number; max: number; low: string; high: string; legend: string }) {
  return <fieldset className="survey-scale"><legend>{legend}</legend><div className="survey-options">{Array.from({ length: max - min + 1 }, (_, index) => min + index).map((score) => <label key={score}><input type="radio" name={name} value={score} required /><span>{score}</span></label>)}</div><p className="survey-ends"><span>{min} = {low}</span><span>{max} = {high}</span></p></fieldset>
}

export default async function SurveyPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>
  searchParams: Promise<{ sent?: string; error?: string }>
}) {
  const [{ token }, notice] = await Promise.all([params, searchParams])
  const survey = isSurveyToken(token) ? await getPublicSurvey(token) : null

  if (!survey || notice.sent || survey.state !== 'open') {
    const [title, detail] = !survey
      ? ['This survey link does not work', 'Check the link, or ask your training coordinator for a new one.']
      : notice.sent
        ? ['Thank you for your feedback', `We received your answers for ${survey.course_title}. Close this page when you are ready.`]
        : survey.state === 'used'
          ? ['You answered this survey already', 'Each link works once. Contact your training coordinator to add something.']
          : ['This survey is closed', 'Contact your training coordinator to share feedback.']
    return <main className="center-page"><section className="message-card"><h1>{title}</h1><p className="muted">{detail}</p></section></main>
  }

  return (
    <main className="auth-page">
      <section className="auth-card survey-card" aria-labelledby="survey-title">
        <p className="eyebrow">Training survey</p>
        <h1 id="survey-title">{survey.course_title}</h1>
        <p className="muted">{formatSessionDate(survey.starts_at)}{survey.trainer_name ? ` · Trainer: ${survey.trainer_name}` : ''}</p>
        <p className="muted">This takes about 2 minutes. Your link works once. The portal notes that the link was used and stores your answers apart from it, without your name. The training team and its managers read the results after the survey closes and at least 3 people answered. Leave out names and personal details in your comments.</p>
        {notice.error ? <div className="alert alert-error" role="alert">{notice.error}</div> : null}
        <form action={submitSurveyAction} className="form-stack">
          <input type="hidden" name="token" value={token} />
          {RATING_QUESTIONS.map(({ field, question }) => <Scale key={field} name={field} legend={question} min={1} max={5} low="Poor" high="Excellent" />)}
          <Scale name="recommend_score" legend="How likely are you to recommend this training to a colleague?" min={0} max={10} low="Not likely" high="Very likely" />
          <label className="field"><span>What went well? <small>optional</small></span><textarea name="liked" rows={3} maxLength={1000} /></label>
          <label className="field"><span>What should we improve? <small>optional</small></span><textarea name="improve" rows={3} maxLength={1000} /></label>
          <SubmitButton pendingLabel="Sending…">Send answers</SubmitButton>
        </form>
      </section>
    </main>
  )
}
