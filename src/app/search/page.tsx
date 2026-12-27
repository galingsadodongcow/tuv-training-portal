import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { groupHits, hitHref, hitNumber, SEARCH_LIMIT } from '@/features/search/results'
import { searchPortal } from '@/features/search/queries'
import { getCurrentProfile } from '@/lib/auth/profile'

export const metadata = { title: 'Search' }

const status = (value: string | null) => value ? value.replaceAll('_', ' ') : '—'

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ find?: string | string[] }> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const { find } = await searchParams
  const words = (Array.isArray(find) ? find[0] : find ?? '').trim().slice(0, 80)
  const answer = words ? await searchPortal(words) : null
  const groups = answer?.state === 'ok' ? groupHits(profile, answer.hits) : []

  return (
    <AppShell profile={profile} find={words}>
      <div className="page-heading"><div>
        <p className="eyebrow">Whole portal</p>
        <h1>{words ? `Search: ${words}` : 'Search'}</h1>
        <p>Search by company, contact name, SAP number, course, participant name, certificate number or record number, such as ORD-00012. You see the records your role reads.</p>
      </div></div>
      {!words ? <EmptyState>Type a name or a number in Find a record.</EmptyState> : null}
      {answer?.state === 'waiting' ? <div className="alert" role="status">The search waits for a database update. Use the search on the list pages until then.</div> : null}
      {answer?.state === 'failed' ? <div className="alert alert-error" role="alert">The search gave no answer. This does not mean that no record exists. Try again.</div> : null}
      {answer?.state === 'ok' && groups.length === 0 ? <EmptyState>{words.length < 2 ? 'Type at least two characters.' : `No record your role reads matches “${words}”. Past and cancelled sessions show up by number only.`}</EmptyState> : null}
      {groups.map((group) => (
        <section className="workspace-section" key={group.kind} aria-labelledby={`find-${group.kind}`}>
          <div className="section-heading"><div><h2 id={`find-${group.kind}`}>{group.label}</h2>{group.more ? <p>The first {SEARCH_LIMIT}. Add a word to narrow the search.</p> : null}</div></div>
          <div className="table-wrap"><table className="stack-table" aria-label={`Search results, ${group.label}`}>
            <thead><tr><th scope="col">Record</th><th scope="col">Details</th><th scope="col">Status</th></tr></thead>
            <tbody>{group.hits.map((hit) => {
              const number = hitNumber(hit)
              return <tr key={`${hit.kind}-${hit.id}-${hit.number}`}>
                <td data-label="Record"><Link className="table-link" href={hitHref(hit)}>{number ? <><span className="code">{number}</span> · </> : null}{hit.title}</Link></td>
                <td data-label="Details">{hit.detail || '—'}</td>
                <td data-label="Status" className="capitalize">{status(hit.status)}</td>
              </tr>
            })}</tbody>
          </table></div>
        </section>
      ))}
    </AppShell>
  )
}
