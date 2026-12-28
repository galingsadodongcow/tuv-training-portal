import { getMarketingSettings } from '@/features/marketing/settingsQueries'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ActionForm } from '@/components/ui/ActionForm'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { CheckAll } from '@/components/ui/CheckAll'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { currentManilaDate, formatCalendarDay } from '@/features/delivery/calendar'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displaySessionNumber } from '@/features/delivery/rules'
import { MarketingFrame, manilaTime } from '@/features/marketing/MarketingFrame'
import { resolveDiscrepancyAction, verifyListingsAction } from '@/features/marketing/opsActions'
import { getListings, getMarketingPeople, hasMarketingOps } from '@/features/marketing/opsQueries'
import type { VerificationFields } from '@/features/marketing/opsTypes'
import { getMarketingWorkspace } from '@/features/marketing/queries'
import { listingCheck, missingRequired, verifiedOn, VERIFIED_STATES } from '@/features/marketing/listingChecks'
import { VERIFICATION_CLASS, VERIFICATION_LABELS, VERIFICATION_ORDER, VERIFICATION_RULES, verificationState, type VerificationState } from '@/features/marketing/reconcile'
import { marketingRows } from '@/features/marketing/workspace'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, pageRows, readListState, sortRows, type SortChoice } from '@/lib/listState'
import { canManageMarketingAs } from '@/lib/permissions'

export const metadata = { title: 'Publication verification' }

const PATH = '/marketing/verification'
const WINDOWS = ['14', '30', '60', '90']
const COLUMNS = ['date', 'record', 'state', 'checked'] as const
type Query = Partial<Record<'kind' | 'q' | 'state' | 'within' | 'sort' | 'dir' | 'page' | 'check' | 'resolve' | 'message' | 'error', string>>

interface Line {
  id: string; kind: 'session' | 'course'; label: string; href: string | null; title: string; subtitle: string; days: number | null; dateKey: string | null
  externalId: string | null; live: boolean; recorded: boolean; url: string | null; state: VerificationState; why: string; fields: VerificationFields | null
}

const day = (key: string) => formatCalendarDay(key, { day: 'numeric', month: 'short', year: 'numeric' })

export default async function VerificationPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const [query, ops, delivery, marketing] = await Promise.all([searchParams, hasMarketingOps(), getDeliveryWorkspace(), getMarketingWorkspace()])
  const [listings, people] = ops ? await Promise.all([getListings(), getMarketingPeople()]) : [{ sessions: [], courses: [] }, []]
  const mayManage = ops && canManageMarketingAs(profile)
  const today = currentManilaDate()
  const kind = query.kind === 'products' ? 'products' : 'sessions'
  const settings = await getMarketingSettings()
  const rows = marketingRows(delivery, marketing, new Date(), today, settings.thresholds)
  const sessionFields = new Map(listings.sessions.map((item) => [item.session_id, item]))
  const courseFields = new Map(listings.courses.map((item) => [item.course_id, item]))
  const names = new Map(people.map((person) => [person.id, person.full_name]))

  let lines: Line[]
  if (kind === 'sessions') {
    lines = rows.map((row) => {
      const fields = sessionFields.get(row.session.id)
      const result = listingCheck(row, fields, today, settings.soonDays)
      return { id: row.session.id, kind: 'session' as const, label: displaySessionNumber(row.session.session_number), href: `/training/sessions/${row.session.id}`, title: row.title, subtitle: `${day(row.dateKey)}${row.sellable ? ` · in ${row.days} ${row.days === 1 ? 'day' : 'days'}` : ''}`, days: row.days, dateKey: row.dateKey,
        externalId: row.doceboId, live: row.listingLive, recorded: Boolean(row.doceboId || row.listingLive || fields), url: fields?.webshop_url ?? row.webshopUrl, state: result.state, why: result.why, fields: fields ?? null }
    })
  } else {
    const selling = rows.filter((row) => row.sellable)
    const byCourse = new Map<string, typeof selling>()
    for (const row of selling) byCourse.set(row.session.course_id, [...(byCourse.get(row.session.course_id) ?? []), row])
    lines = [...byCourse.values()].map((items) => {
      const first = items[0]
      const fields = courseFields.get(first.session.course_id)
      const result = verificationState({ sellable: true, externalId: first.pimcoreId, live: first.productLive, lastVerifiedOn: verifiedOn(fields), method: fields?.verification_method ?? null, unverified: missingRequired(fields), discrepancyOpen: fields?.discrepancy_status === 'open', datesDiffer: false, removal: false, days: null }, today, settings.soonDays)
      return { id: first.session.course_id, kind: 'course' as const, label: first.code, href: null, title: first.title, subtitle: `${items.length} ${items.length === 1 ? 'session' : 'sessions'} on sale · next ${day(first.dateKey)}`, days: null, dateKey: first.dateKey,
        externalId: first.pimcoreId, live: first.productLive, recorded: Boolean(first.pimcoreId || first.productLive || fields), url: first.webshopUrl, state: result.state, why: result.why, fields: fields ?? null }
    }).sort((a, b) => a.title.localeCompare(b.title))
  }
  lines = lines.filter((line) => line.state !== 'not_applicable')

  const within = kind === 'sessions' && WINDOWS.includes(query.within ?? '') ? Number(query.within) : 0
  const wanted = VERIFICATION_ORDER.includes(query.state as VerificationState) ? query.state as VerificationState : query.state === 'due' || query.state === 'unverified' ? query.state : ''
  const DUE: VerificationState[] = ['removal_required', 'publication_discrepancy', 'verification_overdue', 'recorded_published']
  const needle = (query.q ?? '').trim().toLowerCase()
  const inWindow = lines.filter((line) => !within || (line.days !== null && line.days <= within))
  const matching = inWindow.filter((line) => (!wanted || (wanted === 'due' ? DUE.includes(line.state) : wanted === 'unverified' ? !VERIFIED_STATES.includes(line.state) : line.state === wanted)) && (!needle || [line.label, line.title, line.externalId].some((value) => value?.toLowerCase().includes(needle))))
  // The next session comes first. Products have no date of their own, so they start from A.
  const usual = kind === 'sessions' ? 'date.asc' : 'record.asc'
  const state = readListState(query, COLUMNS, kind === 'sessions' ? { sort: 'date', dir: 'asc' } : { sort: 'record', dir: 'asc' })
  const page = pageRows(sortRows(matching, (line) => state.sort === 'date' ? line.dateKey : state.sort === 'state' ? VERIFICATION_ORDER.indexOf(line.state) : state.sort === 'checked' ? line.fields?.last_verified_at : kind === 'sessions' ? line.label : line.title, state.dir), state.page)
  const orders: SortChoice[] = [...(kind === 'sessions' ? [] : [['record.asc', 'Name, A to Z'] as const]), ['date.asc', kind === 'sessions' ? 'Earliest session first' : 'Next session first'], ['date.desc', 'Latest session first'], ['state.asc', 'Highest priority first'], ['checked.desc', 'Newest check first'], ['checked.asc', 'Oldest check first']]
  const place: Query = { kind: kind === 'sessions' ? undefined : kind, q: query.q, state: query.state, within: within ? String(within) : undefined, sort: query.sort, dir: query.dir, page: query.page }
  const here = listHref(PATH, place)
  const count = (state: VerificationState) => inWindow.filter((line) => line.state === state).length
  const resolving = mayManage ? lines.find((line) => line.id === query.resolve && line.fields?.discrepancy_status === 'open') : undefined
  const checking = mayManage && query.check === '1'
  const every = kind === 'sessions' ? `Sessions that start within ${settings.soonDays} days are checked every day, later sessions every ${VERIFICATION_RULES.sessionEvery} days.` : `Products are checked every ${VERIFICATION_RULES.productEvery} days.`
  const sortProps = { path: PATH, query: { ...place, check: checking ? '1' : undefined }, state }
  const table = <div className="table-wrap"><table className="stack-table marketing-table" aria-label="Publication verification"><thead><tr>
    {checking ? <th scope="col">Tick</th> : null}<SortHeader {...sortProps} column={kind === 'sessions' ? 'date' : 'record'} kind={kind === 'sessions' ? 'due' : 'text'}>{kind === 'sessions' ? 'Session' : 'Course'}</SortHeader><th scope="col">{kind === 'sessions' ? 'Docebo ID' : 'PIMCore ID'}</th><SortHeader {...sortProps} column="state" kind="due">Verification</SortHeader><SortHeader {...sortProps} column="checked" kind="date">Last check</SortHeader><th scope="col">Discrepancy</th>{mayManage && !checking ? <th scope="col">Action</th> : null}
  </tr></thead><tbody>{page.rows.map((line) => <tr key={line.id}>
    {checking ? <td data-label="Tick">{line.recorded ? <input type="checkbox" name="ids" value={line.id} aria-label={`Tick ${line.label}`} /> : <span className="muted">No record</span>}</td> : null}
    <td data-label={kind === 'sessions' ? 'Session' : 'Course'}>{line.href ? <Link className="code table-link" href={line.href}>{line.label}</Link> : <span className="code">{line.label}</span>}<span className="cell-title">{line.title}</span><span className="cell-subtitle">{line.subtitle}</span>
      {line.url ? <span className="cell-subtitle"><a className="table-link" href={line.url} target="_blank" rel="noreferrer">Open the webshop page</a></span> : null}</td>
    <td data-label={kind === 'sessions' ? 'Docebo ID' : 'PIMCore ID'}>{line.externalId ? <span className="code">{line.externalId}</span> : <span className="muted">None</span>}<span className="cell-subtitle">{line.live ? 'Recorded as live' : line.fields?.publication_state === 'unpublished' ? 'Recorded as not published' : line.fields?.publication_state === 'published' ? 'Published per the file, start time not confirmed' : 'Publication unknown'}</span></td>
    <td data-label="Verification"><span className={`workflow-status status-${VERIFICATION_CLASS[line.state]}`}>{VERIFICATION_LABELS[line.state]}</span><span className="cell-subtitle">{line.why}</span></td>
    <td data-label="Last check">{line.fields?.last_verified_at ? <>{manilaTime(line.fields.last_verified_at)}<span className="cell-subtitle">{line.fields.verification_method === 'external' || line.fields.verification_method === 'external_partial' ? 'From an import file' : `By ${names.get(line.fields.verified_by ?? '') ?? 'a colleague'}`}</span>{line.fields.verification_evidence ? <span className="cell-subtitle">{line.fields.verification_evidence}</span> : null}</> : <span className="muted">Never</span>}</td>
    <td data-label="Discrepancy">{line.fields?.discrepancy_status === 'open' ? <><span className="cell-urgent">Open</span><span className="cell-subtitle">{line.fields.discrepancy_note}</span>{line.fields.corrective_action ? <span className="cell-subtitle">To do: {line.fields.corrective_action}</span> : null}</>
      : line.fields?.discrepancy_status === 'resolved' ? <>Resolved<span className="cell-subtitle">{manilaTime(line.fields.resolved_at)} by {names.get(line.fields.resolved_by ?? '') ?? 'a colleague'}</span></> : <span className="muted">None</span>}</td>
    {mayManage && !checking ? <td data-label="Action">{line.fields?.discrepancy_status === 'open' ? <Link className="button button-secondary button-small" href={listHref(PATH, { ...place, resolve: line.id })} scroll={false} aria-label={`Resolve discrepancy of ${line.label}`}>Resolve</Link> : null}</td> : null}
  </tr>)}</tbody></table></div>

  return (
    <MarketingFrame profile={profile} active="verification" ops={ops} title="Publication verification" lead="What the portal has on record for each listing, and when a person last checked the webshop. The portal does not read or change Docebo or PIMCore." message={query.message} error={query.error}
      actions={mayManage && !checking ? <Link className="button" href={listHref(PATH, { ...place, check: '1' })}>Record a check</Link> : null}>
      {!ops ? <section className="workspace-section"><p className="muted">Checks with evidence, discrepancies and their resolution need a database update that waits for approval. Until then this page shows what is on record: no listing is shown as verified.</p></section> : null}
      <section className="workspace-section" aria-labelledby="verification-title">
        <div className="section-heading"><div><h2 id="verification-title">{kind === 'sessions' ? 'Docebo session listings' : 'PIMCore products'}</h2><p>{every} A listing counts as verified only with a recorded check and its evidence.</p></div>
          <nav className="month-tabs" aria-label="Record type"><Link className={kind === 'sessions' ? 'active' : ''} aria-current={kind === 'sessions' ? 'true' : undefined} href={PATH}>Sessions</Link><Link className={kind === 'products' ? 'active' : ''} aria-current={kind === 'products' ? 'true' : undefined} href={listHref(PATH, { kind: 'products' })}>Products</Link></nav></div>
        <nav className="summary-line" aria-label="Verification states">
          {VERIFICATION_ORDER.filter((state) => state !== 'not_applicable').map((state) => { const value = count(state); return <Link key={state} href={listHref(PATH, { kind: place.kind, within: place.within, sort: query.sort, dir: query.dir, state })} className={`summary-item${wanted === state ? ' summary-item-active' : ''}${value === 0 ? ' summary-item-empty' : state === 'removal_required' || state === 'publication_discrepancy' ? ' summary-item-urgent' : ''}`} aria-current={wanted === state ? 'true' : undefined} scroll={false}><strong>{value}</strong> {VERIFICATION_LABELS[state].toLowerCase()}</Link> })}
        </nav>

        {resolving ? <div className="setup-form"><div className="section-heading"><h3>Resolve the discrepancy of {resolving.label}</h3><Link className="button button-quiet button-small" href={here}>Cancel</Link></div>
          <ActionForm name="verification-resolve" action={resolveDiscrepancyAction} className="workflow-form" aria-label="Resolve discrepancy"><input type="hidden" name="return_to" value={listHref(PATH, { ...place, resolve: resolving.id })} /><input type="hidden" name="kind" value={resolving.kind} /><input type="hidden" name="id" value={resolving.id} />
            <p className="muted">{resolving.fields?.discrepancy_note}</p>
            <label className="field field-wide"><span>What was corrected, and where</span><textarea name="note" rows={2} minLength={5} maxLength={1000} required /></label>
            <SubmitButton>Resolve discrepancy</SubmitButton></ActionForm></div> : null}

        <AutoFilters path={PATH} keep={{ kind: place.kind, check: checking ? '1' : undefined }} label="Find listings">
          <label className="field"><span>Search</span><input name="q" type="search" defaultValue={query.q ?? ''} placeholder={kind === 'sessions' ? 'Session, course, Docebo ID' : 'Course, PIMCore ID'} /></label>
          <label className="field"><span>Verification</span><select name="state" defaultValue={wanted}><option value="">All</option><option value="due">Needs a check or a correction</option><option value="unverified">Not verified</option>{VERIFICATION_ORDER.filter((state) => state !== 'not_applicable').map((state) => <option key={state} value={state}>{VERIFICATION_LABELS[state]}</option>)}</select></label>
          {kind === 'sessions' ? <label className="field"><span>Starts within</span><select name="within" defaultValue={within ? String(within) : ''}><option value="">Any time</option>{WINDOWS.map((value) => <option key={value} value={value}>{value} days</option>)}</select></label> : null}
          <SortSelect state={state} usual={usual} choices={orders} />
          {needle || wanted || within ? <Link className="button button-secondary" href={listHref(PATH, { kind: place.kind, check: checking ? '1' : undefined })}>Reset</Link> : null}
        </AutoFilters>

        {page.total === 0 ? <EmptyState>{lines.length === 0 ? 'No public session is on sale.' : 'No listing matches this view.'}</EmptyState>
          : checking ? <ActionForm name="verification-check" action={verifyListingsAction} aria-label="Record a check"><input type="hidden" name="return_to" value={listHref(PATH, { ...place, check: '1' })} /><input type="hidden" name="kind" value={kind === 'sessions' ? 'session' : 'course'} />
            <div className="setup-form"><div className="section-heading"><h3>Record a check of the ticked {kind === 'sessions' ? 'listings' : 'products'}</h3><Link className="button button-quiet button-small" href={here}>Cancel</Link></div>
              <p className="muted">Open each webshop page yourself, compare it with the portal, then tick what you compared. Only a recorded listing takes a check.</p>
              <div className="field-grid field-grid-three">
                <label className="field"><span>Result</span><select name="result" defaultValue="ok"><option value="ok">Matches the portal</option><option value="discrepancy">Differs from the portal</option></select></label>
                <label className="field field-wide"><span>Evidence <small>what you compared and where, such as the page address and the date shown</small></span><input name="evidence" minLength={5} maxLength={500} required /></label>
                <label className="field field-wide"><span>Difference <small>needed when the listing differs</small></span><input name="note" maxLength={500} /></label>
                <label className="field field-wide"><span>Corrective action <small>optional</small></span><input name="corrective_action" maxLength={500} /></label>
                {kind === 'sessions' ? <label className="field field-wide"><span>Webshop address of the listing <small>optional, saved on each ticked listing</small></span><input name="webshop_url" type="url" maxLength={500} placeholder="https://" /></label> : null}
              </div>
              <div className="row-actions"><SubmitButton>Record check</SubmitButton><CheckAll name="ids" /></div></div>
            {table}</ActionForm>
          : table}
        <Pager path={PATH} query={{ ...place, check: checking ? '1' : undefined }} page={page} noun={kind === 'sessions' ? 'listings' : 'products'} />
      </section>
    </MarketingFrame>
  )
}
