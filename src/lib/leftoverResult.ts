/**
 * The result of a save travels in the address (?message= or ?error=). After a reload,
 * or a step back to that address, the same result would show again although nothing
 * was saved this time. These helpers tell such a leftover from a fresh result.
 */

const loadedAt = typeof window === 'undefined' ? null : window.location.href
let saved = false

/** Call when a form is sent: every result after that is fresh. */
export function markSaveSent() {
  saved = true
}

/** True in the browser when the address still carries the result of a save made before this page load. */
export function isLeftoverResult(): boolean {
  if (typeof window === 'undefined' || saved || window.location.href !== loadedAt) return false
  const [entry] = window.performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
  return entry?.type === 'reload' || entry?.type === 'back_forward'
}
