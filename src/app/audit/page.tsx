import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { AutoFilters } from '@/components/ui/AutoFilters'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pager, SortHeader } from '@/components/ui/ListParts'
import { SortSelect } from '@/components/ui/SortSelect'
import { actionLabel, AUDIT_ACTIONS, AUDIT_ENTITIES, AUDIT_MODULES, describeDetails, entityLabel, moduleOf, recordArea, recordPath, type AuditModule } from '@/features/audit/catalogue'
import { getAuditPage } from '@/features/audit/queries'
import type { AuditFilters } from '@/features/audit/types'
import { getCurrentProfile } from '@/lib/auth/profile'
import { listHref, readListState } from '@/lib/listState'
import { canViewAudit, navigationForProfile } from '@/lib/permissions'

export const metadata = { title: 'Audit trail' }

const PATH = '/audit'
const roleLabel = (role: string) => role.charAt(0).toUpperCase() + role.slice(1)
const when = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' })
type Query = AuditFilters & { sort?: string; page?: string }

export default async function AuditPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canViewAudit(profile.role)) redirect('/?refused=1')
  const query = await searchParams
  const filters: AuditFilters = { q: query.q, from: query.from, to: query.to, actor: query.actor, module: query.module, action: query.action, entity: query.entity }
  const state = readListState({ ...query }, ['when'] as const, { sort: 'when', dir: 'desc' })
  const result = await getAuditPage({ ...filters, dir: state.dir }, state.page)
  const people = new Map(result.profiles.map((item) => [item.id, item]))
  const allowed: string[] = navigationForProfile(profile).map((item) => item.href)
  const filtered = Object.values(filters).some((value) => value)
  const moduleKey = filters.module && filters.module in AUDIT_MODULES ? (filters.module as AuditModule) : null
  const actions = AUDIT_ACTIONS.filter((action) => !moduleKey || moduleOf(action) === moduleKey)
  const list: Record<string, string | undefined> = { ...filters, ...(state.dir === 'asc' ? { sort: 'when', dir: 'asc' } : {}) }

  return (
    <AppShell profile={profile} active="audit">
      <div className="page-heading"><div><h1>Audit trail</h1><p>Read only. Each entry is written by the portal when a record changes, and no one edits or deletes an entry. Times are Philippine time.</p></div>{result.total ? <a className="button button-secondary" href={`${PATH}/export${listHref('', list)}`}>Download {result.total} {result.total === 1 ? 'entry' : 'entries'} (CSV)</a> : null}</div>
      <section className="workspace-section" aria-labelledby="audit-events-title">
        <h2 id="audit-events-title" className="sr-only">Audit entries</h2>
        <AutoFilters path={PATH} label="Find audit entries">
          <label className="field"><span>Search</span><input name="q" type="search" defaultValue={filters.q ?? ''} placeholder="Reason, action, or a number such as SES-00012, RFQ-3 or REM-7" /></label>
          <label className="field"><span>From</span><input name="from" type="date" defaultValue={filters.from ?? ''} /></label>
          <label className="field"><span>To</span><input name="to" type="date" defaultValue={filters.to ?? ''} /></label>
          <label className="field"><span>Person</span><select name="actor" defaultValue={filters.actor ?? ''}><option value="">Everyone</option><option value="system">System</option>{result.profiles.map((item) => <option key={item.id} value={item.id}>{item.full_name}</option>)}</select></label>
          <label className="field"><span>Area</span><select name="module" defaultValue={filters.module ?? ''}><option value="">All areas</option>{(Object.keys(AUDIT_MODULES) as AuditModule[]).map((key) => <option key={key} value={key}>{AUDIT_MODULES[key].label}</option>)}</select></label>
          <label className="field"><span>Action</span><select name="action" defaultValue={filters.action ?? ''}><option value="">All actions</option>{filters.action && !(actions as readonly string[]).includes(filters.action) ? <option value={filters.action}>{entityLabel(filters.action.split('.')[0])}: {actionLabel(filters.action)}</option> : null}{actions.map((action) => <option key={action} value={action}>{entityLabel(action.split('.')[0])}: {actionLabel(action)}</option>)}</select></label>
          <label className="field"><span>Record type</span><select name="entity" defaultValue={filters.entity ?? ''}><option value="">All records</option>{AUDIT_ENTITIES.map((entity) => <option key={entity} value={entity}>{entityLabel(entity)}</option>)}</select></label>
          <SortSelect state={state} usual="when.desc" choices={[['when.desc', 'Newest first'], ['when.asc', 'Oldest first']]} />
          {filtered ? <Link className="button button-secondary" href={PATH}>Reset</Link> : null}
        </AutoFilters>
        {result.total === 0 ? <EmptyState>{filtered ? 'No audit entry matches these filters.' : 'No audit entries yet.'}</EmptyState> : (
          <>
            <div className="table-wrap"><table className="stack-table audit-table"><thead><tr><SortHeader path={PATH} query={list} state={state} column="when" kind="date">When</SortHeader><th scope="col">Who</th><th scope="col">Action</th><th scope="col">Record</th><th scope="col">Reason</th><th scope="col">Recorded details</th></tr></thead><tbody>
              {result.events.map((event) => {
                const actor = event.actor_id ? people.get(event.actor_id) : null
                const area = moduleOf(event.action)
                const { changes, facts } = describeDetails(event.details ?? {}, result.references)
                const reference = result.references[event.entity_id]
                const path = recordPath(event.entity_type, event.entity_id, event.details ?? {})
                const href = path && allowed.includes(recordArea(path)) ? path : null
                const sessionId = typeof event.details?.session_id === 'string' ? event.details.session_id : null
                const sessionReference = sessionId && event.entity_type !== 'session' ? result.references[sessionId] : null
                return (
                  <tr key={event.id}>
                    <td data-label="When"><time dateTime={event.occurred_at}>{when.format(new Date(event.occurred_at))}</time></td>
                    <td data-label="Who">{event.actor_id ? actor?.full_name ?? 'Former user' : 'System'}{actor ? <span className="cell-subtitle">{roleLabel(actor.role)}</span> : null}</td>
                    <td data-label="Action">{actionLabel(event.action)}<span className="cell-subtitle">{area ? AUDIT_MODULES[area].label : entityLabel(event.action.split('.')[0])}</span></td>
                    <td data-label="Record">{href ? <Link className="table-link" href={href}>{entityLabel(event.entity_type)}{reference ? ` ${reference}` : ''}</Link> : <>{entityLabel(event.entity_type)}{reference ? ` ${reference}` : ''}</>}{sessionReference ? <span className="cell-subtitle">Session {sessionReference}</span> : null}{!reference ? <span className="cell-subtitle audit-id">{event.entity_id}</span> : null}</td>
                    <td data-label="Reason">{event.reason ?? <span className="muted">None recorded</span>}</td>
                    <td data-label="Recorded details">
                      {changes.length === 0 && facts.length === 0 ? <span className="muted">None recorded</span> : null}
                      {changes.length ? <ul className="audit-changes">{changes.map((change) => <li key={change.field}><strong>{change.field}:</strong> {change.before} <span aria-hidden="true">→</span><span className="sr-only"> changed to </span> {change.after}</li>)}</ul> : null}
                      {facts.length ? <details className="audit-facts"><summary>{facts.length} more {facts.length === 1 ? 'detail' : 'details'}</summary><dl>{facts.map((fact) => <div key={fact.field}><dt>{fact.field}</dt><dd>{fact.value}</dd></div>)}</dl></details> : null}
                    </td>
                  </tr>
                )
              })}
            </tbody></table></div>
            <Pager path={PATH} query={list} page={{ rows: result.events, total: result.total, page: result.page, pages: result.pages, from: result.from, to: result.to }} noun="entries" />
          </>
        )}
      </section>
    </AppShell>
  )
}
