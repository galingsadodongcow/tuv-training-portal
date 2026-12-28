import { RecordSelect } from '@/components/ui/RecordSelect'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { AppShell } from '@/components/AppShell'
import { ActionForm } from '@/components/ui/ActionForm'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { Notice } from '@/components/ui/Notice'
import { SortSelect } from '@/components/ui/SortSelect'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { updateProfileAccessAction } from '@/features/access/actions'
import { getManagedProfiles } from '@/features/access/queries'
import {
  createCategoryAction,
  createCourseAction,
  createPriceAction,
  createQualificationAction,
  createRoomAction,
  createTrainerAction,
  createTrainerUnavailabilityAction,
  createVenueAction,
  setCourseAttendanceRuleAction,
  updateCourseAction,
  updateQualificationAction,
} from '@/features/training/actions'
import { currentManilaDate, formatCalendarDay } from '@/features/delivery/calendar'
import { getTrainingCatalogue } from '@/features/training/queries'
import { SETUP_TABS, isValidQualification, matchesActive, matchesText, setupPlace } from '@/features/training/setup'
import { SetupList } from '@/features/training/SetupList'
import { LEARNING_TYPES, LEARNING_TYPE_LABELS } from '@/features/training/types'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, pageRows, readListState, sortRows } from '@/lib/listState'
import { canManageTraining } from '@/lib/permissions'
import { ROLES } from '@/types/auth'

export const metadata = { title: 'Setup' }

const PATH = '/administration'

const money = (amount: number, currency: string) =>
  new Intl.NumberFormat('en-PH', { style: 'currency', currency, maximumFractionDigits: 2 }).format(Number(amount))
const manilaTime = (value: string) => new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }).format(new Date(value))
const day = (dateKey: string) => formatCalendarDay(dateKey, { day: 'numeric', month: 'short', year: 'numeric' })
const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`

type Query = { tab?: string; view?: string; q?: string; status?: string; sort?: string; dir?: string; page?: string; add?: string; edit?: string; course?: string; trainer?: string; venue?: string; message?: string; error?: string }

export default async function AdministrationPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canManageTraining(profile.role)) redirect('/?refused=1')
  const isAdministrator = profile.role === 'administrator'

  const [catalogue, query, managedProfiles] = await Promise.all([
    getTrainingCatalogue(),
    searchParams,
    isAdministrator ? getManagedProfiles() : Promise.resolve([]),
  ])
  const { tab, view } = setupPlace(query.tab, query.view, isAdministrator)
  const tabs = SETUP_TABS.filter((item) => item.key !== 'users' || isAdministrator)
  const views = tabs.find((item) => item.key === tab)!.views
  // The first workspace and the first list of a workspace need no word in the address.
  const tabParam = (key: string) => key === tabs[0].key ? undefined : key
  const viewParam = (tabKey: string, key: string) => key === SETUP_TABS.find((item) => item.key === tabKey)!.views[0].key ? undefined : key
  const placeOf = (tabKey: string, viewKey: string, more: Record<string, string | undefined> = {}) => ({ tab: tabParam(tabKey), view: viewParam(tabKey, viewKey), ...more })
  const href = (tabKey: string, viewKey: string, more: Record<string, string | undefined> = {}) => listHref(PATH, placeOf(tabKey, viewKey, more))

  const categoryName = new Map(catalogue.categories.map((item) => [item.id, item.name]))
  const courseOf = new Map(catalogue.courses.map((item) => [item.id, item]))
  const courseLabel = (id: string) => { const course = courseOf.get(id); return course ? `${course.code} · ${course.title}` : 'Course' }
  const trainerName = new Map(catalogue.trainers.map((item) => [item.id, item.name]))
  const venueName = new Map(catalogue.venues.map((item) => [item.id, item.name]))
  const hasAssessmentSetting = catalogue.courses.some((item) => item.assessment_required !== undefined)
  const hasAttendanceRule = catalogue.courses.some((item) => item.attendance_rule !== undefined)
  const ruleCourse = isAdministrator ? catalogue.courses.find((item) => item.id === query.course && item.attendance_rule) : undefined
  const editCourse = catalogue.courses.find((item) => item.id === query.course)
  const editQualification = catalogue.trainerCourses.find((item) => item.id === query.edit)
  const today = currentManilaDate()
  const roots = catalogue.categories.filter((item) => !item.parent_id && item.is_active)
  const activeCategories = catalogue.categories.filter((item) => item.is_active)
  const activeCourses = catalogue.courses.filter((item) => item.is_active)
  const activeTrainers = catalogue.trainers.filter((item) => item.is_active)
  const physicalVenues = catalogue.venues.filter((item) => item.is_active && item.venue_type === 'physical')

  // Counts that tie a record to the records that depend on it.
  const tally = <Row,>(rows: Row[], key: (row: Row) => string | null) => { const map = new Map<string, number>(); for (const row of rows) { const id = key(row); if (id) map.set(id, (map.get(id) ?? 0) + 1) } return map }
  const activePrices = catalogue.prices.filter((item) => item.is_active)
  const activeQualifications = catalogue.trainerCourses.filter((item) => item.is_active)
  const activeTrainerIds = new Set(activeTrainers.map((item) => item.id))
  const validQualifications = catalogue.trainerCourses.filter((item) => isValidQualification(item, activeTrainerIds, today))
  const pricesOfCourse = tally(activePrices, (item) => item.course_id)
  const trainersOfCourse = tally(validQualifications, (item) => item.course_id)
  const coursesOfCategory = tally(catalogue.courses, (item) => item.category_id)
  const childrenOfCategory = tally(catalogue.categories, (item) => item.parent_id)
  const roomsOfVenue = tally(catalogue.rooms.filter((item) => item.is_active), (item) => item.venue_id)
  const timeOffOfTrainer = tally(catalogue.trainerUnavailability.filter((item) => item.is_active), (item) => item.trainer_id)
  const qualifiedCourses = new Map<string, string[]>()
  for (const item of activeQualifications.filter((row) => !row.qualified_until || row.qualified_until >= today)) qualifiedCourses.set(item.trainer_id, [...(qualifiedCourses.get(item.trainer_id) ?? []), courseOf.get(item.course_id)?.code ?? 'Course'])

  const place = placeOf(tab, view, { course: query.course, trainer: query.trainer, venue: query.venue })
  const here = listHref(PATH, { ...place, q: query.q, status: query.status, sort: query.sort, dir: query.dir, page: query.page })
  const addHref = (kind: string, more: Record<string, string | undefined> = {}) => listHref(PATH, { ...place, q: query.q, status: query.status, sort: query.sort, dir: query.dir, ...more, add: kind })
  const returnTo = listHref(PATH, { ...place, q: query.q, status: query.status, sort: query.sort, dir: query.dir, add: query.add, edit: query.edit })
  const narrowed = (text: string) => <p className="filter-note">{text} <Link className="table-link" href={href(tab, view)}>Show all</Link></p>
  const formShell = (title: string, form: ReactNode) => <div className="setup-form"><div className="section-heading"><h3>{title}</h3><Link className="button button-quiet button-small" href={here}>Cancel</Link></div>{form}</div>
  const hidden = <input type="hidden" name="return_to" value={returnTo} />
  const listProps = { query, place }

  const ADD: Record<string, { kind: string; label: string }[]> = {
    courses: [{ kind: 'course', label: 'New course' }], prices: [{ kind: 'price', label: 'Add price' }], categories: [{ kind: 'category', label: 'New category' }],
    trainers: [{ kind: 'trainer', label: 'New trainer' }], qualifications: [{ kind: 'qualification', label: 'Add qualification' }], timeoff: [{ kind: 'timeoff', label: 'Block trainer time' }],
    venues: [{ kind: 'venue', label: 'New venue' }], rooms: [{ kind: 'room', label: 'New room' }], users: [],
  }
  const viewNote: Record<string, string> = {
    courses: 'Course facts for selling and scheduling. Each course links to its prices and its trainers.',
    prices: 'One active price per course and learning type. Deactivate a price before you add its replacement.',
    categories: 'One hierarchy holds categories and subcategories.',
    trainers: 'A trainer needs a qualification for a course before Operations assigns a session.',
    qualifications: 'Which trainer teaches which course.',
    timeoff: 'A blocked period stops a schedule for that trainer in that time.',
    venues: 'Physical venues need a capacity. Virtual venues do not.',
    rooms: 'Rooms of one venue run at the same time. A venue-wide booking still blocks the whole venue.',
    users: 'Role and status changes are audited.',
  }

  return (
    <AppShell profile={profile} active="administration">
      <div className="page-heading">
        <div><h1>{tabs.find((item) => item.key === tab)!.label}</h1><p>Master data for Sales and Operations: courses, prices, trainers, venues and access.</p></div>
        <div className="heading-actions">{ADD[view].filter((item) => item.kind !== query.add).map((item) => <Link key={item.kind} className="button" href={addHref(item.kind)}>{item.label}</Link>)}{tab === 'users' ? <Link className="button button-secondary" href="/administration/role-preview">Role preview</Link> : null}{tab === 'trainers' ? <Link className="button button-secondary" href="/administration/qualifications">Qualification matrix</Link> : null}<Link className="button button-secondary" href="/administration/imports">Data imports</Link></div>
      </div>
      <Notice message={query.message} error={query.error} />

      <nav className="tabs" aria-label="Setup workspaces">
        {tabs.map((item) => <Link key={item.key} href={href(item.key, item.views[0].key)} className={`tab${item.key === tab ? ' tab-active' : ''}`} aria-current={item.key === tab ? 'page' : undefined}>{item.label}</Link>)}
      </nav>

      <section className="workspace-section" aria-labelledby="setup-list-title">
        {views.length > 1 ? <nav className="summary-line" aria-label="Lists in this workspace">
          {views.map((item) => {
            const size = { courses: activeCourses.length, prices: activePrices.length, categories: activeCategories.length, trainers: activeTrainers.length, qualifications: activeQualifications.length, timeoff: catalogue.trainerUnavailability.filter((row) => row.is_active).length, venues: catalogue.venues.filter((row) => row.is_active).length, rooms: catalogue.rooms.filter((row) => row.is_active).length, users: managedProfiles.length }[item.key]
            return <Link key={item.key} href={href(tab, item.key)} className={`summary-item${item.key === view ? ' summary-item-active' : ''}`} aria-current={item.key === view ? 'true' : undefined}><strong>{size}</strong> {item.label}</Link>
          })}
        </nav> : null}
        <div className="section-heading"><div><h2 id="setup-list-title">{views.find((item) => item.key === view)!.label}</h2><p>{viewNote[view]}</p></div></div>

        {query.add === 'category' && view === 'categories' ? formShell('New category', <ActionForm name="administration-new-1" action={createCategoryAction} className="workflow-form" aria-label="Create category">{hidden}<div className="field-grid field-grid-three"><label className="field"><span>Name</span><input name="name" maxLength={100} required /></label><label className="field"><span>Parent <small>optional</small></span><select name="parent_id" defaultValue=""><option value="">Top level</option>{roots.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label></div><SubmitButton>Create category</SubmitButton></ActionForm>) : null}

        {query.add === 'course' && view === 'courses' ? formShell('New course', <ActionForm name="administration-new-2" action={createCourseAction} className="workflow-form" aria-label="Create course">{hidden}<div className="field-grid field-grid-three">
          <label className="field"><span>Code</span><input name="code" maxLength={60} placeholder="ISO-9001" required /></label>
          <label className="field"><span>Category</span><select name="category_id" required defaultValue=""><option value="" disabled>Choose category</option>{activeCategories.map((category) => <option key={category.id} value={category.id}>{category.parent_id ? `${categoryName.get(category.parent_id)} / ` : ''}{category.name}</option>)}</select></label>
          <label className="field field-wide"><span>Title</span><input name="title" maxLength={160} required /></label>
          <label className="field"><span>Duration (hours)</span><input name="duration_hours" type="number" min="0.5" max="1000" step="0.5" defaultValue="8" required /></label>
          <label className="field"><span>Default capacity</span><input name="default_capacity" type="number" min="1" step="1" defaultValue="20" required /></label>
          <label className="field"><span>Default minimum participants</span><input name="default_min_participants" type="number" min="1" step="1" defaultValue="8" required /></label>
        </div><SubmitButton disabled={activeCategories.length === 0}>Create course</SubmitButton></ActionForm>) : null}

        {query.add === 'edit-course' && view === 'courses' && editCourse ? formShell(`Edit ${editCourse.code}`, <ActionForm name={`administration-edit-course-${editCourse.id}`} action={updateCourseAction} className="workflow-form" aria-label="Edit course">{hidden}<input type="hidden" name="course_id" value={editCourse.id} /><div className="field-grid field-grid-three">
          <label className="field"><span>Code</span><input name="code" maxLength={60} defaultValue={editCourse.code} required /></label>
          <label className="field"><span>Category</span><RecordSelect name="category_id" required defaultValue={activeCategories.some((item) => item.id === editCourse.category_id) ? editCourse.category_id : ''}><option value="" disabled>Choose category</option>{activeCategories.map((category) => <option key={category.id} value={category.id}>{category.parent_id ? `${categoryName.get(category.parent_id)} / ` : ''}{category.name}</option>)}</RecordSelect></label>
          <label className="field field-wide"><span>Title</span><input name="title" maxLength={160} defaultValue={editCourse.title} required /></label>
          <label className="field"><span>Duration (hours)</span><input name="duration_hours" type="number" min="0.5" max="1000" step="any" defaultValue={editCourse.duration_minutes / 60} required /></label>
          <label className="field"><span>Default capacity</span><input name="default_capacity" type="number" min="1" step="1" defaultValue={editCourse.default_capacity} required /></label>
          <label className="field"><span>Default minimum participants</span><input name="default_min_participants" type="number" min="1" step="1" defaultValue={editCourse.default_min_participants} required /></label>
        </div><p className="muted">Sessions, quotations and orders on record keep their figures. The change is in the audit trail.</p><SubmitButton>Save course</SubmitButton></ActionForm>) : null}

        {query.add === 'attendance' && view === 'courses' && ruleCourse?.attendance_rule ? formShell(`Attendance rule of ${ruleCourse.code}`, <ActionForm name="administration-attendance-rule" action={setCourseAttendanceRuleAction} className="workflow-form" aria-label="Set attendance rule">{hidden}<input type="hidden" name="course_id" value={ruleCourse.id} /><div className="field-grid field-grid-three">
          <label className="field"><span>Required attendance in percent <small>optional</small></span><input name="minimum_percent" type="number" min="1" max="100" step="1" defaultValue={ruleCourse.attendance_rule.minimumPercent ?? ''} /><small>Empty: no approved course rule. A certificate then needs the full time, and less waits for a Manager.</small></label>
          <label className="field"><span>Below the requirement</span><RecordSelect name="override_allowed" defaultValue={String(ruleCourse.attendance_rule.overrideAllowed)}><option value="true">A Manager decides, with a reason</option><option value="false">No certificate, accreditation or regulatory requirement</option></RecordSelect></label>
          <label className="field field-wide"><span>Who approved this rule, and where it comes from</span><input name="note" minLength={5} maxLength={500} defaultValue={ruleCourse.attendance_rule.note ?? ''} required /></label>
        </div><SubmitButton>Save attendance rule</SubmitButton></ActionForm>) : null}

        {query.add === 'price' && view === 'prices' ? formShell('Add standard price', <ActionForm name="administration-new-3" action={createPriceAction} className="workflow-form" aria-label="Add standard price">{hidden}<div className="field-grid field-grid-three">
          <label className="field field-wide"><span>Course</span><select name="course_id" required defaultValue={query.course && courseOf.get(query.course)?.is_active ? query.course : ''}><option value="" disabled>Choose course</option>{activeCourses.map((course) => <option key={course.id} value={course.id}>{course.code} · {course.title}</option>)}</select></label>
          <label className="field"><span>Learning type</span><select name="learning_type">{LEARNING_TYPES.map((type) => <option key={type} value={type}>{LEARNING_TYPE_LABELS[type]}</option>)}</select></label>
          <label className="field"><span>Currency</span><input name="currency" defaultValue="PHP" minLength={3} maxLength={3} required /></label>
          <label className="field"><span>Amount</span><input name="amount" inputMode="decimal" placeholder="45,000.00" required /></label>
        </div><SubmitButton disabled={activeCourses.length === 0}>Add price</SubmitButton></ActionForm>) : null}

        {query.add === 'trainer' && view === 'trainers' ? formShell('New trainer', <ActionForm name="administration-new-4" action={createTrainerAction} className="workflow-form" aria-label="Create trainer">{hidden}<div className="field-grid field-grid-three"><label className="field"><span>Name</span><input name="name" maxLength={120} required /></label></div><SubmitButton>Create trainer</SubmitButton></ActionForm>) : null}

        {query.add === 'qualification' && (view === 'trainers' || view === 'qualifications') ? formShell('Add qualification', <ActionForm name="administration-new-5" action={createQualificationAction} className="workflow-form" aria-label="Add trainer qualification">{hidden}<div className="field-grid field-grid-three">
          <label className="field"><span>Trainer</span><select name="trainer_id" required defaultValue={query.trainer && trainerName.has(query.trainer) ? query.trainer : ''}><option value="" disabled>Choose trainer</option>{activeTrainers.map((trainer) => <option key={trainer.id} value={trainer.id}>{trainer.name}</option>)}</select></label>
          <label className="field field-wide"><span>Course</span><select name="course_id" required defaultValue={query.course && courseOf.get(query.course)?.is_active ? query.course : ''}><option value="" disabled>Choose course</option>{activeCourses.map((course) => <option key={course.id} value={course.id}>{course.code} · {course.title}</option>)}</select></label>
          <label className="field"><span>Qualified until <small>optional</small></span><input name="qualified_until" type="date" /></label>
        </div><SubmitButton disabled={!activeTrainers.length || !activeCourses.length}>Add qualification</SubmitButton></ActionForm>) : null}

        {query.add === 'end-date' && view === 'qualifications' && editQualification ? formShell(`End date: ${trainerName.get(editQualification.trainer_id) ?? 'Trainer'} for ${courseOf.get(editQualification.course_id)?.code ?? 'course'}`, <ActionForm name={`administration-end-date-${editQualification.id}`} action={updateQualificationAction} className="workflow-form" aria-label="Change qualification end date">{hidden}<input type="hidden" name="qualification_id" value={editQualification.id} /><div className="field-grid field-grid-three">
          <label className="field"><span>Qualified until <small>optional</small></span><input name="qualified_until" type="date" defaultValue={editQualification.qualified_until ?? ''} /><small>The last day the qualification holds. Empty: no end date on record.</small></label>
        </div><SubmitButton>Save end date</SubmitButton></ActionForm>) : null}

        {query.add === 'timeoff' && view === 'timeoff' ? formShell('Block trainer time', <ActionForm name="administration-2" action={createTrainerUnavailabilityAction} className="workflow-form">{hidden}<div className="field-grid field-grid-three">
          <label className="field"><span>Trainer</span><select name="trainer_id" required defaultValue={query.trainer && trainerName.has(query.trainer) ? query.trainer : ''}><option value="" disabled>Choose trainer</option>{activeTrainers.map((trainer) => <option value={trainer.id} key={trainer.id}>{trainer.name}</option>)}</select></label>
          <label className="field"><span>Starts (Manila)</span><input name="starts_at" type="datetime-local" required /></label>
          <label className="field"><span>Ends (Manila)</span><input name="ends_at" type="datetime-local" required /></label>
          <label className="field field-wide"><span>Reason</span><input name="reason" minLength={3} maxLength={300} required /></label>
        </div><SubmitButton>Record unavailability</SubmitButton></ActionForm>) : null}

        {query.add === 'venue' && view === 'venues' ? formShell('New venue', <ActionForm name="administration-new-6" action={createVenueAction} className="workflow-form" aria-label="Create venue">{hidden}<div className="field-grid field-grid-three">
          <label className="field"><span>Name</span><input name="name" maxLength={120} required /></label>
          <label className="field"><span>Type</span><select name="venue_type"><option value="physical">Physical</option><option value="virtual">Virtual</option></select></label>
          <label className="field"><span>Capacity <small>physical only</small></span><input name="capacity" type="number" min="1" step="1" /></label>
          <label className="field field-wide"><span>Address or joining reference <small>optional</small></span><textarea name="address" rows={2} maxLength={500} /></label>
        </div><SubmitButton>Create venue</SubmitButton></ActionForm>) : null}

        {query.add === 'room' && view === 'rooms' ? formShell('New room', <ActionForm name="administration-3" action={createRoomAction} className="workflow-form">{hidden}<div className="field-grid field-grid-three">
          <label className="field"><span>Physical venue</span><select name="venue_id" required defaultValue={query.venue && physicalVenues.some((item) => item.id === query.venue) ? query.venue : ''}><option value="" disabled>Choose venue</option>{physicalVenues.map((venue) => <option value={venue.id} key={venue.id}>{venue.name}</option>)}</select></label>
          <label className="field"><span>Room name</span><input name="name" maxLength={120} required /></label>
          <label className="field"><span>Capacity</span><input name="capacity" type="number" min="1" step="1" required /></label>
          <label className="field field-wide"><span>Equipment <small>optional</small></span><textarea name="equipment" rows={2} maxLength={1000} /></label>
        </div><SubmitButton>Create room</SubmitButton></ActionForm>) : null}

        {view === 'courses' ? <SetupList {...listProps} rows={catalogue.courses} entity="courses" noun="courses" placeholder="Code, title or category" name={(row) => row.code}
          columns={[
            { key: 'course', label: 'Course', value: (row) => `${row.code} ${row.title}`, cell: (row) => <><span className="code">{row.code}</span><span className="cell-title">{row.title}</span></> },
            { key: 'category', label: 'Category', value: (row) => categoryName.get(row.category_id) },
            { key: 'hours', label: 'Hours', kind: 'number', value: (row) => row.duration_minutes / 60 },
            { key: 'seats', label: 'Seats', kind: 'number', value: (row) => row.default_capacity, cell: (row) => `${row.default_min_participants} to ${row.default_capacity}` },
            { key: 'prices', label: 'Prices', kind: 'number', value: (row) => pricesOfCourse.get(row.id) ?? 0, cell: (row) => pricesOfCourse.get(row.id) ? <Link className="table-link" href={href('catalogue', 'prices', { course: row.id })}>{count(pricesOfCourse.get(row.id)!, 'price', 'prices')}</Link> : <Link className="table-link cell-warning" href={href('catalogue', 'prices', { course: row.id, add: 'price' })}>Add a price</Link> },
            { key: 'trainers', label: 'Trainers', kind: 'number', value: (row) => trainersOfCourse.get(row.id) ?? 0, cell: (row) => trainersOfCourse.get(row.id) ? <Link className="table-link" href={href('trainers', 'qualifications', { course: row.id })}>{count(trainersOfCourse.get(row.id)!, 'trainer', 'trainers')}</Link> : <Link className="table-link" href={href('trainers', 'qualifications', { course: row.id, add: 'qualification' })}>None yet</Link> },
            ...(hasAssessmentSetting ? [{ key: 'assessment', label: 'Assessment', value: (row: typeof catalogue.courses[number]) => row.assessment_required ? 'Yes' : 'No' }] : []),
            ...(hasAttendanceRule ? [{ key: 'attendance', label: 'Attendance rule', kind: 'number' as const, value: (row: typeof catalogue.courses[number]) => row.attendance_rule?.minimumPercent ?? 0, cell: (row: typeof catalogue.courses[number]) => { const rule = row.attendance_rule?.minimumPercent ? `${row.attendance_rule.minimumPercent}%${row.attendance_rule.overrideAllowed ? '' : ', no override'}` : row.attendance_rule?.overrideAllowed === false ? 'Full time, no override' : 'Not set'; return !isAdministrator ? rule : <Link className="table-link" aria-label={`${rule}: attendance rule for ${row.title}`} href={addHref('attendance', { course: row.id })}>{rule}</Link> } }] : []),
          ]}
          actions={(row) => <><Link className="button button-secondary button-small" href={addHref('edit-course', { course: row.id })} aria-label={`Edit ${row.title}`}>Edit</Link>{hasAssessmentSetting ? <SubmitButton name="do" value={`${row.assessment_required ? 'assess-off' : 'assess-on'}:${row.id}`} className="button-quiet button-small" aria-label={`${row.assessment_required ? 'Assessment off' : 'Assessment on'} for ${row.title}`}>{row.assessment_required ? 'Assessment off' : 'Assessment on'}</SubmitButton> : null}</>}
        /> : null}

        {view === 'prices' ? <SetupList {...listProps} rows={catalogue.prices.filter((row) => !query.course || row.course_id === query.course)} entity="course_prices" noun="prices" placeholder="Course or learning type" name={(row) => `price of ${courseOf.get(row.course_id)?.code ?? 'course'}`}
          filterNote={query.course && courseOf.has(query.course) ? narrowed(`Prices of ${courseLabel(query.course)}.`) : null}
          columns={[
            { key: 'course', label: 'Course', value: (row) => courseLabel(row.course_id) },
            { key: 'type', label: 'Learning type', value: (row) => LEARNING_TYPE_LABELS[row.learning_type] },
            { key: 'amount', label: 'Price', kind: 'number', value: (row) => Number(row.amount), cell: (row) => money(row.amount, row.currency) },
            { key: 'from', label: 'Effective', kind: 'date', value: (row) => row.effective_from, cell: (row) => day(row.effective_from) },
          ]} /> : null}

        {view === 'categories' ? <SetupList {...listProps} rows={catalogue.categories} entity="categories" noun="categories" placeholder="Category name" name={(row) => row.name}
          columns={[
            { key: 'name', label: 'Name', value: (row) => row.name, cell: (row) => <span className="cell-strong">{row.name}</span> },
            { key: 'parent', label: 'Parent', value: (row) => row.parent_id ? categoryName.get(row.parent_id) : 'Top level' },
            { key: 'children', label: 'Subcategories', kind: 'number', value: (row) => childrenOfCategory.get(row.id) ?? 0 },
            { key: 'courses', label: 'Courses', kind: 'number', value: (row) => coursesOfCategory.get(row.id) ?? 0, cell: (row) => coursesOfCategory.get(row.id) ? <Link className="table-link" href={href('catalogue', 'courses', { q: row.name, status: 'all' })}>{count(coursesOfCategory.get(row.id)!, 'course', 'courses')}</Link> : 0 },
          ]} /> : null}

        {view === 'trainers' ? <SetupList {...listProps} rows={catalogue.trainers} entity="trainers" noun="trainers" placeholder="Trainer or course code" name={(row) => row.name}
          columns={[
            { key: 'name', label: 'Trainer', value: (row) => row.name, cell: (row) => <span className="cell-strong">{row.name}</span> },
            { key: 'courses', label: 'Qualified courses', value: (row) => (qualifiedCourses.get(row.id) ?? []).join(', '), cell: (row) => qualifiedCourses.get(row.id)?.length ? <Link className="table-link" href={href('trainers', 'qualifications', { trainer: row.id })}>{qualifiedCourses.get(row.id)!.join(', ')}</Link> : <span className="cell-warning">None recorded</span> },
            { key: 'timeoff', label: 'Time off', kind: 'number', value: (row) => timeOffOfTrainer.get(row.id) ?? 0, cell: (row) => timeOffOfTrainer.get(row.id) ? <Link className="table-link" href={href('trainers', 'timeoff', { trainer: row.id })}>{count(timeOffOfTrainer.get(row.id)!, 'period', 'periods')}</Link> : <span className="muted">None</span> },
          ]}
          actions={(row) => row.is_active ? <><Link className="button button-secondary button-small" href={addHref('qualification', { trainer: row.id })} aria-label={`Add qualification for ${row.name}`}>Add qualification</Link><Link className="button button-quiet button-small" href={href('trainers', 'timeoff', { trainer: row.id, add: 'timeoff' })} aria-label={`Block time for ${row.name}`}>Block time</Link></> : null}
        /> : null}

        {view === 'qualifications' ? <SetupList {...listProps} rows={catalogue.trainerCourses.filter((row) => (!query.trainer || row.trainer_id === query.trainer) && (!query.course || row.course_id === query.course))} entity="trainer_courses" noun="qualifications" placeholder="Trainer or course" name={(row) => `${trainerName.get(row.trainer_id) ?? 'trainer'} for ${courseOf.get(row.course_id)?.code ?? 'course'}`}
          filterNote={query.trainer && trainerName.has(query.trainer) ? narrowed(`Qualifications of ${trainerName.get(query.trainer)}.`) : query.course && courseOf.has(query.course) ? narrowed(`Trainers qualified for ${courseLabel(query.course)}.`) : null}
          columns={[
            { key: 'trainer', label: 'Trainer', value: (row) => trainerName.get(row.trainer_id) },
            { key: 'course', label: 'Course', value: (row) => courseLabel(row.course_id) },
            { key: 'until', label: 'Qualified until', kind: 'due', value: (row) => row.qualified_until, cell: (row) => !row.qualified_until ? <span className="muted">No end date</span> : row.qualified_until < today ? <span className="cell-warning">Ended {day(row.qualified_until)}</span> : day(row.qualified_until) },
          ]}
          actions={(row) => <Link className="button button-secondary button-small" href={addHref('end-date', { edit: row.id })} aria-label={`Change end date of ${trainerName.get(row.trainer_id) ?? 'trainer'} for ${courseOf.get(row.course_id)?.code ?? 'course'}`}>Change end date</Link>} /> : null}

        {view === 'timeoff' ? <SetupList {...listProps} rows={catalogue.trainerUnavailability.filter((row) => !query.trainer || row.trainer_id === query.trainer)} entity="trainer_unavailability" noun="periods" placeholder="Trainer or reason" name={(row) => `time off of ${trainerName.get(row.trainer_id) ?? 'trainer'}`}
          filterNote={query.trainer && trainerName.has(query.trainer) ? narrowed(`Time off of ${trainerName.get(query.trainer)}.`) : null}
          columns={[
            { key: 'trainer', label: 'Trainer', value: (row) => trainerName.get(row.trainer_id) },
            { key: 'from', label: 'From', kind: 'date', value: (row) => row.starts_at, cell: (row) => manilaTime(row.starts_at) },
            { key: 'to', label: 'To', kind: 'date', value: (row) => row.ends_at, cell: (row) => manilaTime(row.ends_at) },
            { key: 'reason', label: 'Reason', value: (row) => row.reason },
          ]} /> : null}

        {view === 'venues' ? <SetupList {...listProps} rows={catalogue.venues} entity="venues" noun="venues" placeholder="Venue, type or address" name={(row) => row.name}
          columns={[
            { key: 'name', label: 'Venue', value: (row) => row.name, cell: (row) => <span className="cell-strong">{row.name}</span> },
            { key: 'type', label: 'Type', value: (row) => row.venue_type === 'physical' ? 'Physical' : 'Virtual' },
            { key: 'capacity', label: 'Capacity', kind: 'number', value: (row) => row.capacity, cell: (row) => row.capacity ?? (row.venue_type === 'physical' ? <span className="cell-warning">Not recorded</span> : <span className="muted">No limit</span>) },
            { key: 'rooms', label: 'Rooms', kind: 'number', value: (row) => roomsOfVenue.get(row.id) ?? 0, cell: (row) => row.venue_type !== 'physical' ? <span className="muted">—</span> : roomsOfVenue.get(row.id) ? <Link className="table-link" href={href('venues', 'rooms', { venue: row.id })}>{count(roomsOfVenue.get(row.id)!, 'room', 'rooms')}</Link> : <span className="muted">None</span> },
            { key: 'address', label: 'Address or reference', value: (row) => row.address },
          ]}
          actions={(row) => row.is_active && row.venue_type === 'physical' ? <Link className="button button-secondary button-small" href={href('venues', 'rooms', { venue: row.id, add: 'room' })} aria-label={`Add room to ${row.name}`}>Add room</Link> : null}
        /> : null}

        {view === 'rooms' ? <SetupList {...listProps} rows={catalogue.rooms.filter((row) => !query.venue || row.venue_id === query.venue)} entity="venue_rooms" noun="rooms" placeholder="Room, venue or equipment" name={(row) => row.name}
          filterNote={query.venue && venueName.has(query.venue) ? narrowed(`Rooms of ${venueName.get(query.venue)}.`) : null}
          columns={[
            { key: 'venue', label: 'Venue', value: (row) => venueName.get(row.venue_id) },
            { key: 'room', label: 'Room', value: (row) => row.name, cell: (row) => <span className="cell-strong">{row.name}</span> },
            { key: 'capacity', label: 'Capacity', kind: 'number', value: (row) => row.capacity, cell: (row) => { const venue = catalogue.venues.find((item) => item.id === row.venue_id); return venue?.capacity && row.capacity > venue.capacity ? <span className="cell-warning">{row.capacity}, above the venue ({venue.capacity})</span> : row.capacity } },
            { key: 'equipment', label: 'Equipment', value: (row) => row.equipment },
          ]} /> : null}

        {view === 'users' ? (() => {
          const columns = ['user', 'role', 'status', 'added'] as const
          const state = readListState(query, columns, { sort: 'user', dir: 'asc' })
          const authority = (row: typeof managedProfiles[number]) => `${row.is_sales_supervisor ? 'Sales supervisor' : row.role[0].toUpperCase() + row.role.slice(1)}${row.is_marketing && row.role !== 'administrator' ? ' + Marketing' : ''}`
          const status = query.status ?? ''
          const matching = managedProfiles.filter((row) => (status === 'all' || !status ? status === 'all' || row.is_active : matchesActive(row.is_active, status)) && matchesText([row.full_name, authority(row)], query.q ?? ''))
          const page = pageRows(sortRows(matching, (row) => state.sort === 'added' ? row.created_at : state.sort === 'role' ? authority(row) : state.sort === 'status' ? (row.is_active ? 'Active' : 'Inactive') : row.full_name, state.dir), state.page)
          const list = { ...place, q: query.q, status: query.status, sort: query.sort, dir: query.dir, page: query.page }
          const editing = managedProfiles.find((row) => row.id === query.edit)
          const activeAdministrators = managedProfiles.filter((row) => row.is_active && row.role === 'administrator').length
          return <>
            {editing ? formShell(`Change access for ${editing.full_name}`, <ActionForm name="administration-4" action={updateProfileAccessAction} className="workflow-form"><input type="hidden" name="id" value={editing.id} /><div className="field-grid field-grid-three">
              {editing.id === profile.id ? <input type="hidden" name="role" value={editing.role} /> : null}{editing.id === profile.id ? <input type="hidden" name="status" value="active" /> : null}
              <label className="field"><span>Role{editing.id === profile.id ? <small> your own role is changed by another Administrator</small> : null}</span><RecordSelect name={editing.id === profile.id ? undefined : 'role'} defaultValue={editing.role} disabled={editing.id === profile.id}>{ROLES.map((role) => <option key={role} value={role}>{role[0].toUpperCase() + role.slice(1)}</option>)}</RecordSelect></label>
              <label className="field"><span>Sales scope <small>sales role only</small></span><RecordSelect name="sales_scope" defaultValue={editing.is_sales_supervisor ? 'supervisor' : 'individual'}><option value="individual">Individual scope</option><option value="supervisor">Sales supervisor</option></RecordSelect></label>
              <label className="field"><span>Status{editing.id === profile.id ? <small> your own account stays on</small> : null}</span><RecordSelect name={editing.id === profile.id ? undefined : 'status'} defaultValue={editing.is_active ? 'active' : 'inactive'} disabled={editing.id === profile.id}><option value="active">Active</option><option value="inactive">Inactive</option></RecordSelect></label>
              {editing.is_marketing !== undefined ? <label className="field"><span>Marketing work <small>requests, campaigns, webshop records, imports. No user, finance or approval rights. Not for auditors.</small></span><RecordSelect name="marketing_scope" defaultValue={editing.is_marketing ? 'yes' : 'no'}><option value="no">No</option><option value="yes">Yes</option></RecordSelect></label> : null}
              {editing.sales_form_code !== undefined ? <label className="field"><span>Sales form code <small>the code after rep= in the person’s form link. New requests with it go to this person.</small></span><input name="sales_form_code" defaultValue={editing.sales_form_code ?? ''} maxLength={20} pattern="[A-Za-z0-9_\-]{2,20}" title="2 to 20 letters or digits" autoComplete="off" /></label> : null}
            </div>{editing.role === 'administrator' && activeAdministrators <= 1 ? <p className="form-help">This is the only active Administrator. The portal keeps one active Administrator at all times, so appoint a second one before any change here. Administrators do not approve discounts, certificates or PnL. Those stay with the Manager role.</p> : null}<SubmitButton>Save access</SubmitButton></ActionForm>) : null}
            <AutoFilters path={PATH} keep={place} label="Find users">
              <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Name or role" /></label>
              <label className="field"><span>Status</span><select name="status" defaultValue={status}><option value="">Active</option><option value="inactive">Inactive ({managedProfiles.filter((row) => !row.is_active).length})</option><option value="all">All</option></select></label>
              <SortSelect state={state} usual="user.asc" choices={[['user.asc', 'Name, A to Z'], ['added.desc', 'Newest first'], ['added.asc', 'Oldest first'], ['role.asc', 'Role, A to Z']]} />
              {query.q || status ? <Link className="button button-secondary" href={href('users', 'users')}>Reset</Link> : null}
            </AutoFilters>
            {page.total === 0 ? <EmptyState>No users match this view.</EmptyState> : <div className="table-wrap"><table className="stack-table"><thead><tr>
              <SortHeader path={PATH} query={list} state={state} column="user">User</SortHeader>
              <SortHeader path={PATH} query={list} state={state} column="role">Role and scope</SortHeader>
              <SortHeader path={PATH} query={list} state={state} column="status">Status</SortHeader>
              <th scope="col">Actions</th>
            </tr></thead><tbody>{page.rows.map((row) => <tr key={row.id}><td data-label="User" className="cell-strong">{row.full_name}{row.id === profile.id ? <span className="cell-subtitle">You</span> : null}</td><td data-label="Role and scope">{authority(row)}</td><td data-label="Status"><StatusBadge active={row.is_active} /></td><td data-label="Actions"><Link className="button button-secondary button-small" href={listHref(PATH, list, { edit: row.id })} aria-label={`Change access for ${row.full_name}`}>Change access</Link></td></tr>)}</tbody></table></div>}
            <Pager path={PATH} query={list} page={page} noun="users" />
          </>
        })() : null}
      </section>
    </AppShell>
  )
}
