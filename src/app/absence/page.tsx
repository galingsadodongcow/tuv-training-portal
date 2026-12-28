import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { ActionForm } from '@/components/ui/ActionForm'
import { EmptyState } from '@/components/ui/EmptyState'
import { Notice } from '@/components/ui/Notice'
import { RecordSelect } from '@/components/ui/RecordSelect'
import { SortTable } from '@/components/ui/SortTable'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { createDelegationAction, endDelegationAction } from '@/features/absence/actions'
import { getCoverPeople, getDelegations } from '@/features/absence/queries'
import { COVER_REASONS, COVER_SCOPES, coverState, holdsScope, mayEnd, plannableOwners, plannableScopes, sortCovers, type CoverScope } from '@/features/absence/rules'
import { currentManilaDate, formatCalendarDay } from '@/features/delivery/calendar'
import { getCurrentProfile } from '@/lib/auth/profile'

export const metadata = { title: 'Absence and cover' }

const day = (dateKey: string) => formatCalendarDay(dateKey, { day: 'numeric', month: 'short', year: 'numeric' })
const STATE = { running: 'Running', planned: 'Planned', ended: 'Ended' } as const
const TONE = { running: 'status-approved', planned: 'status-pending', ended: 'status-draft' } as const

export default async function AbsencePage({ searchParams }: { searchParams: Promise<{ message?: string; error?: string; scope?: string }> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const [query, items, people] = await Promise.all([searchParams, getDelegations(), getCoverPeople()])
  const today = currentManilaDate()
  const names = new Map(people.map((person) => [person.id, person.full_name]))
  const name = (id: string) => id === profile.id ? 'You' : names.get(id) ?? 'A colleague'
  const scopes = plannableScopes(profile, people)
  const scope = scopes.find((key) => key === query.scope) ?? scopes[0]
  const owners = scope ? plannableOwners(profile, people, scope) : []
  const delegates = scope ? people.filter((person) => holdsScope(person, scope) && !(owners.length === 1 && person.id === owners[0].id)) : []
  const shown = sortCovers(items ?? [], today)

  return (
    <AppShell profile={profile}>
      <div className="page-heading"><div><h1>Absence and cover</h1><p>Name the colleague who takes over while a person is away. The cover starts and ends by itself. It gives no right that the colleague&apos;s own role does not hold.</p></div></div>
      <Notice message={query.message} error={query.error} />
      {items === null ? <div className="alert" role="status">This page waits for a database update.</div> : <>
        {scope ? (
          <section className="workspace-section" aria-labelledby="plan-title">
            <div className="section-heading"><div><h2 id="plan-title">Plan a cover</h2><p>{COVER_SCOPES[scope].effect}</p></div></div>
            {scopes.length > 1 ? <nav className="summary-line" aria-label="Kind of work">{scopes.map((key: CoverScope) => <Link key={key} href={`/absence?scope=${key}`} className={`summary-item${key === scope ? ' summary-item-active' : ''}`} aria-current={key === scope ? 'true' : undefined}>{COVER_SCOPES[key].label}</Link>)}</nav> : null}
            <ActionForm key={scope} name={`cover-${scope}`} action={createDelegationAction} className="workflow-form" aria-label="Plan a cover">
              <input type="hidden" name="scope" value={scope} />
              <div className="field-grid field-grid-three">
                {owners.length > 1
                  ? <label className="field"><span>Who is away</span><RecordSelect name="owner_id" required defaultValue={owners.some((person) => person.id === profile.id) ? profile.id : ''}><option value="">Choose a person</option>{owners.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}</RecordSelect></label>
                  : <><input type="hidden" name="owner_id" value={owners[0].id} /><div className="field"><span>Who is away</span><p style={{ margin: '9px 0 0' }}>{owners[0].full_name}</p></div></>}
                <label className="field"><span>Who covers</span><RecordSelect name="delegate_id" required defaultValue=""><option value="">Choose a colleague</option>{delegates.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}</RecordSelect></label>
                <label className="field"><span>Reason</span><RecordSelect name="reason" required defaultValue="leave">{Object.entries(COVER_REASONS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</RecordSelect></label>
                <label className="field"><span>First day</span><input type="date" name="starts_on" required min={today} defaultValue={today} /></label>
                <label className="field"><span>Last day <small>included, three months at most</small></span><input type="date" name="ends_on" required min={today} /></label>
              </div>
              <SubmitButton>Save cover</SubmitButton>
            </ActionForm>
          </section>
        ) : <p className="muted">{profile.role === 'auditor' ? 'You read the covers here.' : 'No colleague holds the same role, so nobody covers your work. An administrator adds a second person to the role.'}</p>}

        <section className="workspace-section" aria-labelledby="covers-title">
          <div className="section-heading"><div><h2 id="covers-title">Covers</h2><p>The audit trail keeps every change and names the person who did the work.</p></div></div>
          {shown.length === 0 ? <EmptyState>No cover is planned.</EmptyState> : (
            <SortTable name="covers" label="Covers" className="stack-table" columns={[{ label: 'Away', sort: 'away' }, { label: 'Covered by', sort: 'by' }, { label: 'Work', sort: 'work' }, { label: 'Days', sort: 'days', kind: 'date' }, { label: 'Reason', sort: 'reason' }, { label: 'Status', sort: 'status', kind: 'rank' }, { label: 'Action' }]} usual="status.desc" choices={[['status.desc', 'Running first'], ['days.desc', 'Newest first'], ['days.asc', 'Oldest first']]} rows={shown.map((item) => {
                const state = coverState(item, today)
                return { id: item.id, sort: { away: name(item.owner_id), by: name(item.delegate_id), work: COVER_SCOPES[item.scope].label, days: item.starts_on, reason: COVER_REASONS[item.reason], status: ['running', 'planned', 'ended'].indexOf(state) }, row: (<tr>
                  <td data-label="Away">{name(item.owner_id)}</td>
                  <td data-label="Covered by">{name(item.delegate_id)}</td>
                  <td data-label="Work">{COVER_SCOPES[item.scope].label}</td>
                  <td data-label="Days">{day(item.starts_on)} to {day(item.ends_on)}</td>
                  <td data-label="Reason">{COVER_REASONS[item.reason]}</td>
                  <td data-label="Status"><span className={`workflow-status ${TONE[state]}`}>{STATE[state]}</span></td>
                  <td data-label="Action" className="cell-action">{state !== 'ended' && mayEnd(profile, item) ? (
                    <ActionForm name={`end-${item.id}`} action={endDelegationAction}><input type="hidden" name="id" value={item.id} /><SubmitButton className="button-secondary button-small" pendingLabel="Ending…" aria-label={`End now: cover of ${names.get(item.owner_id) ?? 'a colleague'}`}>End now</SubmitButton></ActionForm>
                  ) : '—'}</td>
                </tr>) }
              })} />
          )}
        </section>
      </>}
    </AppShell>
  )
}
