import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { formatCalendarDay } from '@/features/delivery/calendar'
import { COVERAGE_LABELS, COVERAGE_RANK, coverageCounts, expiryList, EXPIRY_WINDOWS, matchesCourseLine, matchesTrainerLine, QUALIFICATION_STATE_LABELS, sortCourseLines, type Coverage, type MatrixCell } from '@/features/qualifications/matrix'
import { getQualificationMatrix } from '@/features/qualifications/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, pageRows, readListState, sortRows, type SortChoice } from '@/lib/listState'
import { canManageTraining, canViewDelivery } from '@/lib/permissions'

export const metadata = { title: 'Trainer qualification matrix' }

const PATH = '/administration/qualifications'
type Query = Partial<Record<'view' | 'coverage' | 'within' | 'ended' | 'q' | 'sort' | 'dir' | 'page', string>>
const VIEWS = { courses: 'By course', trainers: 'By trainer', expiry: 'Ending soon' } as const
type View = keyof typeof VIEWS
const COLUMNS = { courses: ['cover', 'course', 'sessions'], trainers: ['trainer', 'courses', 'sessions'], expiry: ['until', 'trainer', 'course', 'state'] } as const
const ORDERS: Record<View, readonly SortChoice[]> = {
  courses: [['cover.asc', 'Least cover first'], ['sessions.desc', 'Most sessions first'], ['course.asc', 'Course, A to Z']],
  trainers: [['trainer.asc', 'Trainer, A to Z'], ['courses.desc', 'Most courses first'], ['courses.asc', 'Fewest courses first'], ['sessions.desc', 'Most sessions first']],
  expiry: [['until.asc', 'Most urgent first'], ['until.desc', 'Latest end date first'], ['trainer.asc', 'Trainer, A to Z'], ['course.asc', 'Course, A to Z']],
}
const COVERAGE_STYLE: Record<Coverage, string> = { none: 'status-returned', single: 'status-draft', covered: 'status-active' }
const day = (dateKey: string) => formatCalendarDay(dateKey, { day: 'numeric', month: 'short', year: 'numeric' })

function Holder({ cell, by }: { cell: MatrixCell; by: 'trainer' | 'course' }) {
  const name = by === 'trainer' ? cell.trainer.name : `${cell.course.code} · ${cell.course.title}`
  const until = cell.qualification.qualified_until
  return <li>{name}{until ? <span className={cell.state === 'expiring' || cell.state === 'expired' ? 'cell-urgent' : 'muted'}> · {cell.state === 'expired' ? 'ended' : 'until'} {day(until)}</span> : <span className="muted"> · no end date</span>}{cell.state === 'off' || cell.state === 'trainer_off' ? <span className="muted"> · {QUALIFICATION_STATE_LABELS[cell.state].toLowerCase()}</span> : null}</li>
}

export default async function QualificationMatrixPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  // The matrix shows what the Training calendar already shows these roles. Changes stay in Setup.
  if (!profile?.is_active || !canViewDelivery(profile.role) || profile.role === 'sales') redirect('/?refused=1')
  const query = await searchParams
  const view: View = query.view && query.view in VIEWS ? query.view as View : 'courses'
  const within = EXPIRY_WINDOWS.includes(Number(query.within) as (typeof EXPIRY_WINDOWS)[number]) ? Number(query.within) : 90
  const { matrix, today } = await getQualificationMatrix(within)
  const mayManage = canManageTraining(profile.role)
  const coverage = query.coverage && query.coverage in COVERAGE_LABELS ? query.coverage as Coverage : undefined
  const search = query.q?.trim() || undefined
  const ended = query.ended === '1'
  const place: Query = { view: view === 'courses' ? undefined : view, coverage: view === 'courses' ? coverage : undefined, within: within === 90 ? undefined : String(within), ended: view === 'expiry' && ended ? '1' : undefined, q: search }
  const counts = coverageCounts(matrix.courses)
  const state = readListState<string>(query, COLUMNS[view], { sort: COLUMNS[view][0], dir: 'asc' })
  const list: Query = { ...place, sort: query.sort, dir: query.dir }
  const sortProps = { path: PATH, query: list, state }
  const setupHref = (text: string) => `/administration?tab=trainers&view=qualifications&q=${encodeURIComponent(text)}`

  let body = null
  if (view === 'courses') {
    const lines = sortCourseLines(matrix.courses.filter((line) => (!coverage || line.coverage === coverage) && matchesCourseLine(line, search ?? '')))
    const page = pageRows(sortRows(lines, (line) => state.sort === 'course' ? line.course.code : state.sort === 'sessions' ? line.upcoming : COVERAGE_RANK[line.coverage], state.dir), state.page)
    body = <>
      <nav className="summary-line" aria-label="Courses by cover">
        {(Object.keys(COVERAGE_LABELS) as Coverage[]).map((key) => <Link key={key} href={listHref(PATH, { ...list, coverage: coverage === key ? undefined : key })} scroll={false} aria-current={coverage === key ? 'true' : undefined}
          className={`summary-item${coverage === key ? ' summary-item-active' : ''}${counts[key] === 0 ? ' summary-item-empty' : key === 'none' ? ' summary-item-urgent' : ''}`}><strong>{counts[key]}</strong> {COVERAGE_LABELS[key]}</Link>)}
      </nav>
      {page.total === 0 ? <EmptyState>No course matches.</EmptyState> : (
        <div className="table-wrap"><table className="stack-table">
          <caption className="sr-only">Active courses with the trainers who may teach them today.</caption>
          <thead><tr><SortHeader {...sortProps} column="course">Course</SortHeader><SortHeader {...sortProps} column="cover" kind="due">Cover</SortHeader><th scope="col">Qualified trainers</th><th scope="col">No longer valid</th><SortHeader {...sortProps} column="sessions" kind="number" className="numeric">Upcoming sessions</SortHeader></tr></thead>
          <tbody>{page.rows.map((line) => (
            <tr key={line.course.id}>
              <td data-label="Course">{mayManage ? <Link className="cell-title" href={setupHref(line.course.code)}>{line.course.code}</Link> : <span className="cell-title">{line.course.code}</span>}<span className="cell-subtitle">{line.course.title}</span></td>
              <td data-label="Cover"><span className={`status ${COVERAGE_STYLE[line.coverage]}`}>{COVERAGE_LABELS[line.coverage]}</span></td>
              <td data-label="Qualified trainers">{line.qualified.length ? <ul className="plain-list">{line.qualified.map((cell) => <Holder key={cell.qualification.id} cell={cell} by="trainer" />)}</ul> : '—'}</td>
              <td data-label="No longer valid">{line.lapsed.length ? <ul className="plain-list">{line.lapsed.map((cell) => <Holder key={cell.qualification.id} cell={cell} by="trainer" />)}</ul> : '—'}</td>
              <td data-label="Upcoming sessions" className="numeric">{line.upcoming}{line.upcomingWithoutTrainer ? <span className="cell-subtitle">{line.upcomingWithoutTrainer} without a trainer</span> : null}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <Pager path={PATH} query={list} page={page} noun="courses" />
    </>
  } else if (view === 'trainers') {
    const lines = matrix.trainers.filter((line) => matchesTrainerLine(line, search ?? ''))
    // The usual order keeps the trainers who are switched off at the end.
    const usual = state.sort === 'trainer' && state.dir === 'asc'
    const page = pageRows(usual ? lines : sortRows(lines, (line) => state.sort === 'courses' ? line.qualified.length : state.sort === 'sessions' ? line.upcoming : line.trainer.name, state.dir), state.page)
    body = <>
      {page.total === 0 ? <EmptyState>No trainer matches.</EmptyState> : (
        <div className="table-wrap"><table className="stack-table">
          <caption className="sr-only">Trainers with the courses they may teach today.</caption>
          <thead><tr><SortHeader {...sortProps} column="trainer">Trainer</SortHeader><SortHeader {...sortProps} column="courses" kind="number" className="numeric">Courses</SortHeader><th scope="col">May teach</th><th scope="col">No longer valid</th><SortHeader {...sortProps} column="sessions" kind="number" className="numeric">Upcoming sessions</SortHeader></tr></thead>
          <tbody>{page.rows.map((line) => (
            <tr key={line.trainer.id}>
              <td data-label="Trainer">{mayManage ? <Link className="cell-title" href={setupHref(line.trainer.name)}>{line.trainer.name}</Link> : <span className="cell-title">{line.trainer.name}</span>}{line.trainer.is_active ? null : <span className="cell-subtitle">Switched off</span>}</td>
              <td data-label="Courses" className="numeric">{line.qualified.length}</td>
              <td data-label="May teach">{line.qualified.length ? <ul className="plain-list">{line.qualified.map((cell) => <Holder key={cell.qualification.id} cell={cell} by="course" />)}</ul> : line.trainer.is_active ? <span className="cell-urgent">No valid qualification</span> : '—'}</td>
              <td data-label="No longer valid">{line.lapsed.length ? <ul className="plain-list">{line.lapsed.map((cell) => <Holder key={cell.qualification.id} cell={cell} by="course" />)}</ul> : '—'}</td>
              <td data-label="Upcoming sessions" className="numeric">{line.upcoming}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <Pager path={PATH} query={list} page={page} noun="trainers" />
    </>
  } else {
    const words = (search ?? '').toLowerCase()
    const cells = expiryList(matrix, today, within, ended).filter((cell) => !words || [cell.trainer.name, cell.course.code, cell.course.title].some((text) => text.toLowerCase().includes(words)))
    const page = pageRows(sortRows(cells, (cell) => state.sort === 'trainer' ? cell.trainer.name : state.sort === 'course' ? cell.course.code : state.sort === 'state' ? QUALIFICATION_STATE_LABELS[cell.state] : cell.qualification.qualified_until, state.dir), state.page)
    body = <>
      {page.total === 0 ? <EmptyState>No qualification ends within {within} days{ended ? ' or has ended' : ''}.</EmptyState> : (
        <div className="table-wrap"><table className="stack-table">
          <caption className="sr-only">Qualifications by end date.</caption>
          <thead><tr><SortHeader {...sortProps} column="trainer">Trainer</SortHeader><SortHeader {...sortProps} column="course">Course</SortHeader><SortHeader {...sortProps} column="until" kind="due">Qualified until</SortHeader><SortHeader {...sortProps} column="state">State</SortHeader></tr></thead>
          <tbody>{page.rows.map((cell) => (
            <tr key={cell.qualification.id}>
              <td data-label="Trainer">{mayManage ? <Link className="cell-title" href={setupHref(cell.trainer.name)}>{cell.trainer.name}</Link> : cell.trainer.name}</td>
              <td data-label="Course">{cell.course.code}<span className="cell-subtitle">{cell.course.title}</span></td>
              <td data-label="Qualified until">{day(cell.qualification.qualified_until as string)}<span className="cell-subtitle">{(cell.days ?? 0) < 0 ? `${-(cell.days ?? 0)} days ago` : cell.days === 0 ? 'Today' : `In ${cell.days} days`}</span></td>
              <td data-label="State"><span className={`status ${cell.state === 'expired' ? 'status-returned' : 'status-draft'}`}>{QUALIFICATION_STATE_LABELS[cell.state]}</span></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <Pager path={PATH} query={list} page={page} noun="qualifications" />
    </>
  }

  return (
    <AppShell profile={profile} active="administration">
      <div className="page-heading">
        <div><h1>Trainer qualification matrix</h1><p>Which trainer may teach which course today, where a course has one trainer or none, and which qualifications end soon. Read only. A qualification is added in Setup or through the import, by a person.</p></div>
        <div className="button-row">
          {mayManage ? <Link className="button button-secondary" href="/administration?tab=trainers&view=qualifications">Edit in Setup</Link> : null}
          {mayManage ? <Link className="button button-secondary" href="/administration/imports?kind=trainer_qualifications">Import a mapping</Link> : null}
          <a className="button button-secondary" href={`${PATH}/export${listHref('', place)}`}>Download (CSV)</a>
        </div>
      </div>
      <section className="workspace-section" aria-labelledby="matrix-title">
        <div className="section-heading"><div><h2 id="matrix-title">{VIEWS[view]}</h2><p>{matrix.courses.length} active courses, {matrix.trainers.filter((line) => line.trainer.is_active).length} active trainers. &quot;Ends soon&quot; means within {within} days.</p></div></div>
        <nav className="summary-line" aria-label="Views">
          {(Object.keys(VIEWS) as View[]).map((key) => <Link key={key} href={listHref(PATH, { view: key === 'courses' ? undefined : key, within: place.within })} aria-current={view === key ? 'page' : undefined} className={`summary-item${view === key ? ' summary-item-active' : ''}`}>{VIEWS[key]}</Link>)}
        </nav>
        <AutoFilters path={PATH} keep={{ view: place.view, coverage: place.coverage }} label="Filter the matrix">
          <label className="field"><span>Search</span><input name="q" type="search" defaultValue={search ?? ''} placeholder="Course or trainer" /></label>
          <label className="field"><span>Ends within</span><select name="within" defaultValue={within === 90 ? '' : String(within)}>{EXPIRY_WINDOWS.map((value) => <option key={value} value={value === 90 ? '' : value}>{value} days</option>)}</select></label>
          {view === 'expiry' ? <label className="field"><span>Ended</span><select name="ended" defaultValue={ended ? '1' : ''}><option value="">Leave out</option><option value="1">Include</option></select></label> : null}
          <SortSelect state={state} usual={`${COLUMNS[view][0]}.asc`} choices={ORDERS[view]} />
          {search || coverage || ended || within !== 90 ? <Link className="button button-secondary" href={listHref(PATH, { view: place.view })}>Reset</Link> : null}
        </AutoFilters>
        {body}
      </section>
    </AppShell>
  )
}
