/**
 * Entries of a form that a person left without saving. Kept in this browser tab only, for the
 * signed-in person only, and for eight hours. They come back when the same form opens again.
 */
export interface Draft { values: Record<string, string>; at: number; user: string }

const KEY = 'academy:drafts'
export const DRAFT_KEEP_MS = 8 * 60 * 60_000
const MOST = 20

export function draftKey(path: string, form: string, record: string): string {
  return [path, form, record].join('|')
}

/** Drafts that are still valid for this person. Another person's drafts are dropped. */
export function validDrafts(raw: string | null, user: string, now: number): Record<string, Draft> {
  try {
    const all = JSON.parse(raw ?? '{}') as Record<string, Draft>
    return Object.fromEntries(Object.entries(all).filter(([, draft]) => draft?.user === user && now - draft.at < DRAFT_KEEP_MS && typeof draft.values === 'object'))
  } catch {
    return {}
  }
}

const currentUser = () => document.querySelector<HTMLElement>('[data-user]')?.dataset.user ?? ''

function read(): Record<string, Draft> {
  try {
    return validDrafts(window.sessionStorage.getItem(KEY), currentUser(), Date.now())
  } catch {
    return {}
  }
}

function write(drafts: Record<string, Draft>) {
  try {
    const newest = Object.entries(drafts).sort(([, a], [, b]) => b.at - a.at).slice(0, MOST)
    window.sessionStorage.setItem(KEY, JSON.stringify(Object.fromEntries(newest)))
  } catch {
    // Storage can be off or full. The form still works, without a draft.
  }
}

export const readDraft = (key: string): Draft | null => read()[key] ?? null

export function saveDraft(key: string, values: Record<string, string>, user = currentUser()) {
  if (user) write({ ...read(), [key]: { values, at: Date.now(), user } })
}

export function dropDraft(key: string) {
  const drafts = read()
  if (!(key in drafts)) return
  delete drafts[key]
  write(drafts)
}
