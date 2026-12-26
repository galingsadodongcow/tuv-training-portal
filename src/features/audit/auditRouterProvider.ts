'use client'

import { useCallback } from 'react'
import { useSearchParams } from 'next/navigation'
import type { CrudFilter, CrudSort, GoConfig, ParseResponse, RouterProvider } from '@refinedev/core'
import { auditListQueryString, parseAuditListQuery, type AuditListQuery, type AuditSortField } from './listQuery'

const LIST_PATH = '/audit'

function fromTableState(query: GoConfig['query']): AuditListQuery {
  const sorter = (query?.sorters as CrudSort[] | undefined)?.[0]
  const filters = (query?.filters as CrudFilter[] | undefined) ?? []
  const value = (field: string) => {
    const found = filters.find((item) => 'field' in item && item.field === field)
    return typeof found?.value === 'string' ? found.value : ''
  }
  // parseAuditListQuery applies the same limits to state as to a typed address.
  return parseAuditListQuery(new URLSearchParams({
    page: String(query?.currentPage ?? ''), pageSize: String(query?.pageSize ?? ''),
    sort: (sorter?.field as AuditSortField | undefined) ?? '', order: sorter?.order ?? '',
    action: value('action'), entity: value('entity_type'),
  }))
}

function toTableState(query: AuditListQuery) {
  const filters: CrudFilter[] = []
  if (query.action) filters.push({ field: 'action', operator: 'contains', value: query.action })
  if (query.entity) filters.push({ field: 'entity_type', operator: 'eq', value: query.entity })
  return {
    currentPage: query.page,
    pageSize: query.pageSize,
    sorters: [{ field: query.sort, order: query.ascending ? 'asc' : 'desc' }] satisfies CrudSort[],
    filters,
  }
}

function useGo() {
  return useCallback(({ to, type, query }: GoConfig) => {
    const path = `${to ?? LIST_PATH}?${auditListQueryString(fromTableState(query))}`
    if (type === 'path') return path
    // The list changes its own address only, and only while it is the open page.
    if (to || window.location.pathname !== LIST_PATH) return undefined
    if (`${window.location.pathname}${window.location.search}` !== path) window.history.replaceState(null, '', path)
    return undefined
  }, [])
}

function useParse() {
  const fromServer = useSearchParams().toString()
  return useCallback((): ParseResponse => {
    const onList = typeof window !== 'undefined' && window.location.pathname === LIST_PATH
    const search = onList ? window.location.search : fromServer
    return { pathname: LIST_PATH, params: toTableState(parseAuditListQuery(new URLSearchParams(search))) }
  }, [fromServer])
}

/**
 * Keeps Refine's page, sort and filters in the address of the audit list as
 * `?page=2&pageSize=25&sort=action&order=asc&action=…&entity=…`.
 *
 * Refine's own router for Next.js is not used. On the Vinext server it wrote the list
 * state onto the address of the next page when a person left the list, and Back did not
 * return. This one writes only while the list is open, and reads the address of the
 * window, which is right at the moment the list mounts after Back.
 */
export const auditRouterProvider: RouterProvider = { go: useGo, parse: useParse }
