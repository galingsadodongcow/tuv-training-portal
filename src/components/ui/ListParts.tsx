import Link from 'next/link'
import type { ReactNode } from 'react'
import { listHref, type ListState, type Page } from '@/lib/listState'

type Query = Record<string, string | undefined>

/** A column heading that sorts the list. A second use of the same heading turns the order around. */
export function SortHeader<Key extends string>({ path, query, state, column, className, children }: { path: string; query: Query; state: ListState<Key>; column: Key; className?: string; children: ReactNode }) {
  const active = state.sort === column
  const next = active && state.dir === 'asc' ? 'desc' : 'asc'
  return (
    <th scope="col" className={className} aria-sort={active ? (state.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <Link className="sort-link" href={listHref(path, query, { sort: column, dir: next, page: '1' })} scroll={false}>
        {children}<span className="sort-mark" aria-hidden="true">{active ? (state.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
      </Link>
    </th>
  )
}

/** Row count and page links under a list. */
export function Pager<Row>({ path, query, page, noun }: { path: string; query: Query; page: Page<Row>; noun: string }) {
  return (
    <nav className="pager" aria-label="Pages">
      <span className="pager-count" role="status">{page.total === 0 ? `No ${noun}` : `${page.from} to ${page.to} of ${page.total} ${noun}`}</span>
      {page.pages > 1 ? (
        <span className="pager-links">
          {page.page > 1 ? <Link className="button button-secondary button-small" href={listHref(path, query, { page: String(page.page - 1) })}>Previous</Link> : <span className="button button-secondary button-small is-disabled" aria-disabled="true">Previous</span>}
          <span className="pager-page">Page {page.page} of {page.pages}</span>
          {page.page < page.pages ? <Link className="button button-secondary button-small" href={listHref(path, query, { page: String(page.page + 1) })}>Next</Link> : <span className="button button-secondary button-small is-disabled" aria-disabled="true">Next</span>}
        </span>
      ) : null}
    </nav>
  )
}
