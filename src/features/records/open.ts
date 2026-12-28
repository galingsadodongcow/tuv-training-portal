import { isUuid } from '../../lib/uuid'

/** The records that open in the panel beside a list. */
export const RECORD_KINDS = ['lead', 'quote', 'order', 'customer'] as const
export type RecordKind = (typeof RECORD_KINDS)[number]

export interface OpenRecord { kind: RecordKind; id: string }

/** The full page of a record. */
export function recordHref({ kind, id }: OpenRecord): string {
  if (kind === 'lead') return `/leads/${id}`
  if (kind === 'quote') return `/sales/quotes/${id}`
  if (kind === 'order') return `/sales/orders/${id}`
  return `/customers/${id}`
}

/** Reads "lead:<id>", the way the address and the rows name a record. Anything else is no record. */
export function parseOpen(text: string | null | undefined): OpenRecord | null {
  const [kind, id, rest] = (text ?? '').split(':')
  if (rest !== undefined || !RECORD_KINDS.includes(kind as RecordKind) || !isUuid(id)) return null
  return { kind: kind as RecordKind, id: id.toLowerCase() }
}

/** The record behind the address of a full page, when that record also opens in the panel. */
export function openFromHref(href: string): string | null {
  // A tab or a form of the full page is not in the panel.
  if (/[?#]/.test(href)) return null
  const [, first, second, third] = href.split('/')
  const found = first === 'leads' ? parseOpen(`lead:${second}`)
    : first === 'customers' ? parseOpen(`customer:${second}`)
      : first === 'sales' && second === 'quotes' ? parseOpen(`quote:${third}`)
        : first === 'sales' && second === 'orders' ? parseOpen(`order:${third}`) : null
  return found ? `${found.kind}:${found.id}` : null
}

/** The lists that show the panel, with the values each keeps in its address. */
const LISTS: Record<string, readonly string[]> = {
  '/my-work': ['view', 'queue', 'when', 'q', 'sort', 'dir', 'page'],
  '/leads': ['q', 'owner', 'status', 'sort', 'dir', 'page'],
  '/sales': ['tab', 'q', 'owner', 'status', 'sort', 'dir', 'page'],
  '/customers': ['q', 'stage', 'industry', 'sap', 'sort', 'dir', 'page'],
  '/order-queue': ['view'],
  '/approvals': ['kind'],
  '/search': ['find'],
}

/**
 * Where a save returns to when it was made in the panel: the same list with its filters and the same open record.
 * The form sends this address, so only known lists and known values pass. Null for anything else.
 */
export function listReturnPath(raw: string): string | null {
  const [path, query = ''] = raw.split('?')
  if (!Object.hasOwn(LISTS, path)) return null
  const params = new URLSearchParams(query)
  const kept = new URLSearchParams()
  for (const key of LISTS[path]) {
    const value = params.get(key)
    if (value && value.length <= 120) kept.set(key, value)
  }
  const open = parseOpen(params.get('open'))
  if (open) kept.set('open', `${open.kind}:${open.id}`)
  const text = kept.toString()
  return text ? `${path}?${text}` : path
}

/** The same address with the panel closed. */
export function withoutOpen(address: string): string {
  const [path, query = ''] = address.split('?')
  const params = new URLSearchParams(query)
  params.delete('open')
  const text = params.toString()
  return text ? `${path}?${text}` : path
}
