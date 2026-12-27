/** The four workspaces of Setup and the lists inside each one. The address holds the choice. */
export const SETUP_TABS = [
  { key: 'catalogue', label: 'Training catalogue', views: [{ key: 'courses', label: 'Courses' }, { key: 'prices', label: 'Standard prices' }, { key: 'categories', label: 'Categories' }] },
  { key: 'trainers', label: 'Trainers', views: [{ key: 'trainers', label: 'Trainers' }, { key: 'qualifications', label: 'Qualifications' }, { key: 'timeoff', label: 'Time off' }] },
  { key: 'venues', label: 'Venues', views: [{ key: 'venues', label: 'Venues' }, { key: 'rooms', label: 'Rooms' }] },
  { key: 'users', label: 'Users and access', views: [{ key: 'users', label: 'Users' }] },
] as const

export type SetupTab = (typeof SETUP_TABS)[number]['key']
export type SetupView = (typeof SETUP_TABS)[number]['views'][number]['key']

/** The workspace and list in force. Users and access is for administrators only. */
export function setupPlace(tab: string | undefined, view: string | undefined, isAdministrator: boolean): { tab: SetupTab; view: SetupView } {
  const allowed = SETUP_TABS.filter((item) => item.key !== 'users' || isAdministrator)
  const found = allowed.find((item) => item.key === tab) ?? allowed[0]
  const list = found.views.find((item) => item.key === view) ?? found.views[0]
  return { tab: found.key, view: list.key }
}

const KEPT = ['tab', 'view', 'q', 'status', 'sort', 'dir', 'page', 'course', 'trainer', 'venue', 'add', 'edit']

/** Where a Setup save returns to: the Setup page only, with the list values it was sent from. */
export function setupReturnPath(raw: string | null | undefined, drop: string[] = []): string {
  const text = String(raw ?? '')
  if (!text.startsWith('/administration?')) return '/administration'
  const asked = new URLSearchParams(text.slice('/administration?'.length))
  const params = new URLSearchParams()
  for (const key of KEPT) {
    const value = asked.get(key)
    if (value && !drop.includes(key) && value.length <= 200) params.set(key, value)
  }
  const query = params.toString()
  return query ? `/administration?${query}` : '/administration'
}

/** A qualification counts while it is switched on, not ended, and its trainer is active. The matrix and the schedule use the same rule. */
export function isValidQualification(item: { trainer_id: string; qualified_until: string | null; is_active: boolean }, activeTrainers: ReadonlySet<string>, today: string): boolean {
  return item.is_active && activeTrainers.has(item.trainer_id) && (!item.qualified_until || item.qualified_until >= today)
}

/** Text search over the words of a row. */
export function matchesText(words: (string | number | null | undefined)[], search: string): boolean {
  const needle = search.trim().toLowerCase()
  return !needle || words.some((word) => word !== null && word !== undefined && String(word).toLowerCase().includes(needle))
}

/** No status asked: active records. "inactive" and "all" show the rest. */
export function matchesActive(isActive: boolean, asked: string | undefined): boolean {
  if (asked === 'all') return true
  return asked === 'inactive' ? !isActive : isActive
}
