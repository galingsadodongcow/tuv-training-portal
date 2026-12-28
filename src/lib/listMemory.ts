const KEY = 'academy:lists'
/** Results of a save and the record in the panel. They belong to one visit, not to the list. */
const PASSING = ['message', 'error', 'refused', 'stale', 'form', 'tried', 'clash', 'add', 'edit', 'new', 'open']

/** The address of a list without the parts that belong to one save or one open form. */
export function listAddress(path: string, search: string): string {
  const params = new URLSearchParams(search)
  for (const key of PASSING) params.delete(key)
  const text = params.toString()
  return text ? `${path}?${text}` : path
}

/** The remembered address, when it shows the same list as the plain link: same page and same tab. */
export function rememberedHref(href: string, stored: Record<string, string>): string {
  const plain = new URL(href, 'http://portal')
  const saved = stored[plain.pathname]
  if (!saved?.startsWith(`${plain.pathname}?`)) return href
  const params = new URL(saved, 'http://portal').searchParams
  for (const [key, value] of plain.searchParams) if (params.get(key) !== value) return href
  // "/sales" alone means its first tab, so a remembered other tab is a different list.
  if (params.has('tab') && !plain.searchParams.has('tab')) return href
  return saved
}

export function readLists(): Record<string, string> {
  try {
    return JSON.parse(window.sessionStorage.getItem(KEY) ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
}

export function rememberList(path: string, search: string) {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ ...readLists(), [path]: listAddress(path, search) }))
  } catch {
    // Storage can be off. The way back then opens the plain list.
  }
}

/** Told to the page when a table on it has a new order without a new address. */
export const LIST_ORDER = 'academy:list-order'
