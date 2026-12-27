import { listHref } from '@/lib/listState'

/** Downloads every row of the list as it is filtered and sorted now, not only the page on screen. */
export function ExportLink({ kind, query, total }: { kind: 'leads' | 'customers' | 'quotations' | 'orders'; query: Record<string, string | undefined>; total: number }) {
  if (total === 0) return null
  const { q, owner, status, stage, industry, sap, sort, dir } = query
  // A plain link: the answer is a file, not a page of the portal.
  return <a className="button button-quiet" href={listHref(`/api/exports/${kind}`, { q, owner, status, stage, industry, sap, sort, dir })} download>Export {total} {total === 1 ? 'row' : 'rows'}</a>
}
