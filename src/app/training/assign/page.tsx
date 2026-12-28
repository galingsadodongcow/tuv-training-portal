import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { BulkTrainerForm, type BulkRow } from '@/features/delivery/BulkTrainerForm'
import { BULK_LIMIT } from '@/features/delivery/bulkTrainer'
import { currentManilaDate, formatCalendarDay, isDateKey, sessionDateKey } from '@/features/delivery/calendar'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displaySessionNumber, formatSessionTime } from '@/features/delivery/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageDelivery } from '@/lib/permissions'

type Query = { trainer?: string; course?: string; from?: string; to?: string; show?: string }

/** One trainer for many sessions. By default it lists what this trainer is qualified for and nobody teaches yet. */
export default async function AssignTrainersPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canManageDelivery(profile.role)) redirect('/training')
  const [workspace, query] = await Promise.all([getDeliveryWorkspace({ participants: false }), searchParams])
  const today = currentManilaDate()
  const trainer = workspace.trainers.find((item) => item.id === query.trainer)
  const course = new Map(workspace.courses.map((item) => [item.id, item]))
  const venue = new Map(workspace.venues.map((item) => [item.id, item.name]))
  const room = new Map(workspace.rooms.map((item) => [item.id, item.name]))
  const trainerName = new Map(workspace.trainers.map((item) => [item.id, item.name]))
  const everything = query.show === 'all'
  const from = isDateKey(query.from) && query.from > today ? query.from : today
  const to = isDateKey(query.to) ? query.to : undefined

  const upcoming = workspace.sessions.filter((session) => ['scheduled', 'open'].includes(session.status) && sessionDateKey(session) >= today)
  const open = upcoming.filter((session) => !session.trainer_id)
  const valid = workspace.trainerCourses.filter((item) => !item.qualified_until || item.qualified_until >= today)
  const qualifiedFor = (id: string) => new Set(valid.filter((item) => item.trainer_id === id).map((item) => item.course_id))
  const own = trainer ? qualifiedFor(trainer.id) : new Set<string>()
  const matching = trainer ? (everything ? upcoming : open.filter((session) => own.has(session.course_id)))
    .filter((session) => sessionDateKey(session) >= from && (!to || sessionDateKey(session) <= to) && (!query.course || session.course_id === query.course))
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at)) : []
  const listed = matching.slice(0, BULK_LIMIT)
  const rows: BulkRow[] = listed.map((session) => ({
    id: session.id, updatedAt: session.updated_at, number: displaySessionNumber(session.session_number),
    course: `${course.get(session.course_id)?.code ?? ''} · ${course.get(session.course_id)?.title ?? 'Course unavailable'}`,
    startsAt: session.starts_at,
    day: formatCalendarDay(sessionDateKey(session), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
    time: `${formatSessionTime(session.starts_at)} to ${formatSessionTime(session.ends_at)}`,
    place: `${session.learning_type.charAt(0).toUpperCase()}${session.learning_type.slice(1)} · ${venue.get(session.venue_id) ?? 'Venue unavailable'}${session.room_id ? ` · ${room.get(session.room_id) ?? ''}` : ''}`,
    trainer: session.trainer_id ? trainerName.get(session.trainer_id) ?? 'Inactive trainer' : null,
  }))
  const courses = [...new Set((everything ? upcoming : open.filter((session) => own.has(session.course_id))).map((session) => session.course_id))]
    .map((id) => course.get(id)).filter((item) => item !== undefined).sort((a, b) => a.title.localeCompare(b.title))

  return (
    <AppShell profile={profile} active="training">
      <div className="breadcrumb"><Link href="/training">Training delivery</Link><span>/</span><span>Assign trainers</span></div>
      <div className="page-heading"><div><h1>Assign trainers</h1><p>{open.length} upcoming session{open.length === 1 ? ' has' : 's have'} no trainer. Choose a trainer, choose the sessions, check, then save. A session that has a trainer is never changed here.</p></div></div>
      <AutoFilters path="/training/assign" label="Choose trainer and sessions">
        <label className="field"><span>Trainer</span><select name="trainer" defaultValue={trainer?.id ?? ''}><option value="">Choose a trainer</option>{workspace.trainers.map((item) => { const set = qualifiedFor(item.id); const waiting = open.filter((session) => set.has(session.course_id)).length; return <option key={item.id} value={item.id}>{item.name} · {set.size === 0 ? 'no qualification' : `${waiting} open`}</option> })}</select></label>
        <label className="field"><span>Sessions</span><select name="show" defaultValue={everything ? 'all' : ''}><option value="">Qualified and without trainer</option><option value="all">Every upcoming session</option></select></label>
        <label className="field"><span>Course</span><select name="course" defaultValue={query.course ?? ''}><option value="">All courses</option>{courses.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.title}</option>)}</select></label>
        <label className="field"><span>From <small>optional</small></span><input name="from" type="date" min={today} defaultValue={from === today ? '' : from} /></label>
        <label className="field"><span>To <small>optional</small></span><input name="to" type="date" min={today} defaultValue={to ?? ''} /></label>
      </AutoFilters>
      {!trainer ? <EmptyState>Choose a trainer. The number beside each name counts the sessions this person is qualified for and nobody teaches yet.</EmptyState>
        // The form stays when the last session leaves the list, because it holds the result of the save.
        : <BulkTrainerForm key={`${trainer.id}|${everything}|${query.course ?? ''}|${from}|${to ?? ''}`} trainerId={trainer.id} trainerName={trainer.name} rows={rows}
            intro={matching.length > rows.length ? `The first ${rows.length} of ${matching.length} sessions by date. Use the filters for the rest.` : `${matching.length} session${matching.length === 1 ? '' : 's'}.`}
            empty={<EmptyState>{own.size === 0 && !everything ? <>{trainer.name} has no valid course qualification. Add one under <Link className="table-link" href="/administration/qualifications">Trainer qualifications</Link>.</> : 'No session matches these filters.'}</EmptyState>} />}
    </AppShell>
  )
}
