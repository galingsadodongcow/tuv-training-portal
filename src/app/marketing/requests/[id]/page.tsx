import { RecordSelect } from '@/components/ui/RecordSelect'
import { serviceText } from '@/features/marketing/settings'
import { getMarketingSettings } from '@/features/marketing/settingsQueries'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ActionForm } from '@/components/ui/ActionForm'
import { SortTable } from '@/components/ui/SortTable'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { currentManilaDate, formatCalendarDay } from '@/features/delivery/calendar'
import { displaySessionNumber } from '@/features/delivery/rules'
import { MarketingFrame, manilaTime } from '@/features/marketing/MarketingFrame'
import { answerRequestAction, planRequestAction, stepRequestAction } from '@/features/marketing/opsActions'
import { getCampaignOptions, getMarketingPeople, getRequest, hasMarketingOps } from '@/features/marketing/opsQueries'
import { OPS_OPEN, OPS_STATUS_CLASS, OPS_STATUS_LABELS, ORIGIN_LABELS, type RequestActivity } from '@/features/marketing/opsTypes'
import { displayRequestNumber, MARKETING_KINDS } from '@/features/marketing/rules'
import { dueGroup, PRIORITY_LABELS, PRIORITY_ORDER } from '@/features/marketing/sla'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageMarketingAs } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Marketing request' }

const ACTIVITY: Record<string, string> = {
  created: 'Request created', assigned: 'Owner set', reassigned: 'Owner changed', unassigned: 'Owner removed', priority_changed: 'Priority changed', due_changed: 'Due date changed',
  start: 'Work started', await: 'Waiting for information', complete: 'Completed', decline: 'Declined', verify: 'Completion verified', reopen: 'Reopened', cancel: 'Cancelled', answer: 'Information given', due_recalculated: 'Due date recalculated',
}
type Step = 'await' | 'complete' | 'decline' | 'verify' | 'reopen' | 'cancel'
const STEP_TITLE: Record<Step, string> = { await: 'Wait for information', complete: 'Complete the request', decline: 'Decline the request', verify: 'Verify the completion', reopen: 'Reopen the request', cancel: 'Cancel the request' }

const day = (key: string) => formatCalendarDay(key, { day: 'numeric', month: 'short', year: 'numeric' })

function activityText(item: RequestActivity): string {
  const label = (value: string | null) => value === null ? 'none' : value in OPS_STATUS_LABELS ? OPS_STATUS_LABELS[value as keyof typeof OPS_STATUS_LABELS] : value in PRIORITY_LABELS ? PRIORITY_LABELS[value as keyof typeof PRIORITY_LABELS] : /^\d{4}-\d{2}-\d{2}$/.test(value) ? day(value) : value
  if (item.action === 'created') return item.to_value ? `Priority ${label(item.to_value)}` : ''
  if (item.from_value === null && item.to_value === null) return ''
  return `${label(item.from_value)} to ${label(item.to_value)}`
}

export default async function MarketingRequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ step?: string; message?: string; error?: string }> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const [{ id }, query, ops] = await Promise.all([params, searchParams, hasMarketingOps()])
  if (!ops) redirect('/marketing/requests')
  const found = await getRequest(id)
  if (!found) return <MarketingFrame profile={profile} active="queue" ops title="Request" lead="" message={query.message} error={query.error}><section className="workspace-section"><p>This request is not available to you, or the address is wrong.</p><p><Link className="button" href="/marketing/requests">Open the action queue</Link></p></section></MarketingFrame>
  const { request, activity } = found
  const supabase = await createClient()
  const [people, campaigns, session, course, actors] = await Promise.all([
    getMarketingPeople(), getCampaignOptions(),
    request.session_id ? supabase.from('sessions').select('id, session_number').eq('id', request.session_id).maybeSingle() : Promise.resolve({ data: null }),
    request.course_id ? supabase.from('courses').select('id, code, title').eq('id', request.course_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from('profiles').select('id, full_name').in('id', [...new Set([request.requested_by, request.completed_by, request.verified_by, ...activity.map((item) => item.actor_id)].filter(Boolean) as string[])]),
  ])
  const names = new Map<string, string>([...people.map((person) => [person.id, person.full_name] as [string, string]), ...((actors.data ?? []) as { id: string; full_name: string }[]).map((item) => [item.id, item.full_name] as [string, string])])
  const who = (value: string | null) => value ? names.get(value) ?? 'A colleague' : 'The portal'
  const mayManage = canManageMarketingAs(profile)
  const serviceDays = (await getMarketingSettings()).serviceDays
  const serviceWords = Object.fromEntries(PRIORITY_ORDER.map((key) => [key, serviceText(serviceDays[key])])) as Record<(typeof PRIORITY_ORDER)[number], string>
  const isRequester = request.requested_by === profile.id && request.origin === 'person'
  const open = OPS_OPEN.includes(request.status)
  const today = currentManilaDate()
  const path = `/marketing/requests/${request.id}`
  const campaign = campaigns?.find((item) => item.id === request.campaign_id)
  const allowed: Step[] = [
    ...(mayManage && (request.status === 'new' || request.status === 'in_progress') ? ['await'] as Step[] : []),
    ...(mayManage && open ? ['complete', 'decline'] as Step[] : []),
    ...(mayManage && request.status === 'done' && !request.verified_at ? ['verify'] as Step[] : []),
    ...(mayManage && !open ? ['reopen'] as Step[] : []),
    ...((request.status === 'new' || request.status === 'awaiting_info' || (mayManage && request.status === 'in_progress')) && request.origin !== 'session_change' && (mayManage || isRequester) ? ['cancel'] as Step[] : []),
  ]
  const step = allowed.find((item) => item === query.step)
  const group = open ? dueGroup(request.needed_by, today) : null
  const hidden = (extra = '') => <><input type="hidden" name="return_to" value={`${path}${extra}`} /><input type="hidden" name="request_id" value={request.id} /><input type="hidden" name="version" value={request.version} /></>
  const answering = isRequester && request.status === 'awaiting_info'
  // Marketing reads its own next step. Everybody else reads where the request stands and with whom.
  const nextAction = !mayManage ? (answering ? 'Marketing needs information from you. Answer below.'
    : request.status === 'new' || request.status === 'in_progress' ? 'With Marketing. Nothing to do for you.'
    : request.status === 'awaiting_info' ? 'With the person who asked. Marketing waits for information.'
    : request.status === 'done' ? 'Nothing. Marketing completed the request.' : request.status === 'declined' ? 'Nothing. Marketing declined the request, the reason is below.' : 'Nothing. The request is cancelled.')
    : request.status === 'new' ? (request.assigned_to ? 'Start the work.' : 'Give the request an owner.')
    : request.status === 'in_progress' ? 'Do the work, then complete the request with what was done.'
    : request.status === 'awaiting_info' ? 'Waiting for information. Resume once it arrives.'
    : request.status === 'done' ? (request.verified_at ? 'Nothing. The completion is verified.' : 'A second look: verify the completion.') : 'Nothing. Reopen it if the work is needed after all.'

  return (
    <MarketingFrame profile={profile} active="queue" ops title={`${displayRequestNumber(request.request_number)} · ${request.title}`} lead={`${MARKETING_KINDS[request.kind]} · ${ORIGIN_LABELS[request.origin]} · asked by ${who(request.requested_by)} on ${manilaTime(request.created_at)}`} message={query.message} error={query.error}
      back={<p className="back-link"><Link href="/marketing/requests">Back to the action queue</Link></p>}>
      <section className="workspace-section" aria-labelledby="request-facts">
        <div className="section-heading"><div><h2 id="request-facts">Request</h2><p>Next action: {nextAction}</p></div>
          <div className="row-actions">
            {mayManage && (request.status === 'new' || request.status === 'awaiting_info') && request.assigned_to ? <ActionForm name="marketing-request-start" action={stepRequestAction} aria-label="Start request">{hidden()}<SubmitButton name="step" value="start">{request.status === 'new' ? 'Start' : 'Resume'}</SubmitButton></ActionForm> : null}
            {allowed.map((item) => <Link key={item} className={`button button-small ${item === 'complete' || item === 'verify' ? '' : 'button-secondary'}`} href={`${path}?step=${item}`} scroll={false}>{STEP_TITLE[item].replace(/ the (request|completion)$/, '')}</Link>)}
          </div></div>
        <dl className="detail-grid">
          <div><dt>Status</dt><dd><span className={`workflow-status status-${OPS_STATUS_CLASS[request.status]}`}>{OPS_STATUS_LABELS[request.status]}</span></dd></div>
          <div><dt>Priority</dt><dd>{PRIORITY_LABELS[request.priority]} <span className="muted">· {serviceWords[request.priority]}</span></dd></div>
          <div><dt>Marketing owner</dt><dd>{request.assigned_to ? who(request.assigned_to) : <span className="cell-urgent">Unassigned</span>}</dd></div>
          <div><dt>Due</dt><dd>{day(request.needed_by)}{group === 'overdue' ? <span className="cell-urgent"> · Overdue</span> : group === 'today' ? <span className="cell-urgent"> · Due today</span> : null} <span className="muted">· {request.due_agreed ? 'agreed date' : 'from the service level'}</span></dd></div>
          {session.data ? <div><dt>Session</dt><dd><Link className="code table-link" href={`/training/sessions/${(session.data as { id: string }).id}`}>{displaySessionNumber((session.data as { session_number: number }).session_number)}</Link></dd></div> : null}
          {course.data ? <div><dt>Course</dt><dd>{(course.data as { code: string }).code} · {(course.data as { title: string }).title}</dd></div> : null}
          {campaign ? <div><dt>Campaign</dt><dd><Link className="table-link" href={`/marketing/campaigns/${campaign.id}`}>{campaign.code} · {campaign.name}</Link></dd></div> : null}
          {request.completed_at ? <div><dt>Completed</dt><dd>{manilaTime(request.completed_at)} by {who(request.completed_by)}</dd></div> : null}
          {request.verified_at ? <div><dt>Verified</dt><dd>{manilaTime(request.verified_at)} by {who(request.verified_by)}</dd></div> : null}
        </dl>
        {request.details ? <><h3>Details</h3><p className="preserve-lines">{request.details}</p></> : null}
        {request.response_note ? <><h3>Marketing note</h3><p className="preserve-lines">{request.response_note}</p></> : null}
        {request.completion_evidence ? <><h3>Completion evidence</h3><p className="preserve-lines">{request.completion_evidence}</p></> : null}

        {answering ? <div className="setup-form"><h3>Answer Marketing</h3>
          <ActionForm name="marketing-request-answer" action={answerRequestAction} className="workflow-form" aria-label="Answer Marketing">{hidden()}
            <label className="field field-wide"><span>Your answer <small>Marketing reads this in the history and continues the work</small></span><textarea name="answer" rows={3} minLength={5} maxLength={1000} required /></label>
            <SubmitButton>Send the answer</SubmitButton>
          </ActionForm></div> : null}

        {step ? <div className="setup-form"><div className="section-heading"><h3>{STEP_TITLE[step]}</h3><Link className="button button-quiet button-small" href={path}>Cancel</Link></div>
          <ActionForm name={`marketing-request-${step}`} action={stepRequestAction} className="workflow-form" aria-label={STEP_TITLE[step]}>{hidden(`?step=${step}`)}<input type="hidden" name="step" value={step} />
            {step === 'complete' || step === 'verify' ? <label className="field field-wide"><span>{step === 'complete' ? 'Completion evidence' : 'What was checked'} <small>{step === 'complete' ? 'what was done and where to see it, such as a page address' : 'needed when the request holds no evidence yet'}</small></span><textarea name="evidence" rows={2} maxLength={1000} required={step === 'complete' || !request.completion_evidence} /></label> : null}
            {step !== 'verify' ? <label className="field field-wide"><span>{step === 'await' ? 'Which information is missing?' : step === 'complete' ? 'Note to the requester' : 'Reason'} {step === 'complete' ? <small>optional</small> : null}</span><textarea name="note" rows={2} maxLength={1000} minLength={step === 'complete' ? undefined : 5} required={step !== 'complete'} /></label> : null}
            <SubmitButton>{STEP_TITLE[step]}</SubmitButton>
          </ActionForm></div> : null}

        {mayManage && open ? <ActionForm name="marketing-request-plan" action={planRequestAction} className="workflow-form" aria-label="Owner, priority and due date">{hidden()}
          <div className="field-grid field-grid-three">
            <label className="field"><span>Marketing owner</span><RecordSelect name="assignee" defaultValue={request.assigned_to ?? ''}><option value="">Unassigned</option>{people.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}</RecordSelect></label>
            <label className="field"><span>Priority</span><RecordSelect name="priority" defaultValue={request.priority}>{PRIORITY_ORDER.map((key) => <option key={key} value={key}>{PRIORITY_LABELS[key]} · {serviceWords[key]}</option>)}</RecordSelect></label>
            <label className="field"><span>Due date</span><input name="needed_by" type="date" defaultValue={request.needed_by} required /></label>
          </div><SubmitButton className="button-secondary">Save owner, priority and due date</SubmitButton></ActionForm> : null}
      </section>

      <section className="workspace-section" aria-labelledby="request-history">
        <div className="section-heading"><div><h2 id="request-history">History</h2><p>Every change of owner, priority, due date and status. Times in Philippine time.</p></div></div>
        <SortTable name="request-history" className="stack-table" columns={[{ label: 'When', sort: 'when', kind: 'date' }, { label: 'Who', sort: 'who' }, { label: 'What', sort: 'what' }, { label: 'Change' }, { label: 'Note' }]} usual="when.asc" rows={activity.map((item) => ({ id: item.id, sort: { when: item.occurred_at, who: who(item.actor_id), what: ACTIVITY[item.action] ?? item.action }, row: (<tr>
          <td data-label="When">{manilaTime(item.occurred_at)}</td><td data-label="Who">{who(item.actor_id)}</td><td data-label="What">{ACTIVITY[item.action] ?? item.action}</td>
          <td data-label="Change">{activityText(item) || <span className="muted">—</span>}</td><td data-label="Note">{item.note ?? <span className="muted">—</span>}</td>
        </tr>) }))} />
      </section>
    </MarketingFrame>
  )
}
