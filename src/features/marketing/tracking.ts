/** Campaign tracking addresses. Built here, never published by the portal. */
export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const
export type UtmKey = (typeof UTM_KEYS)[number]
export type UtmValues = Partial<Record<UtmKey, string>>

/** One naming rule for every value: lower case, words joined by hyphens, no accents or symbols. */
export function utmValue(raw: string | null | undefined): string {
  return (raw ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/[^a-z0-9_.-]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '').slice(0, 100)
}

export interface TrackingResult { url: string | null; errors: string[]; values: UtmValues }

/**
 * Adds the tracking values to a base address. Other query parameters and the fragment stay as they are.
 * A tracking parameter already in the address is replaced, so a key never appears twice.
 */
export function buildTrackingUrl(base: string, raw: UtmValues): TrackingResult {
  const errors: string[] = []
  const values: UtmValues = {}
  for (const key of UTM_KEYS) {
    const value = utmValue(raw[key])
    if (value) values[key] = value
  }
  let url: URL | null = null
  try { url = new URL(base.trim()) } catch { errors.push('Enter a full address that starts with https://.') }
  if (url && url.protocol !== 'https:') errors.push('The address must start with https://.')
  if (url && (url.username || url.password)) errors.push('The address must not hold a user name or a password.')
  if (!values.utm_source) errors.push('Source is needed.')
  if (!values.utm_medium) errors.push('Medium is needed.')
  if (!values.utm_campaign) errors.push('Campaign name is needed.')
  if (!url || errors.length) return { url: null, errors, values }
  for (const key of [...url.searchParams.keys()]) {
    if (UTM_KEYS.includes(key.toLowerCase() as UtmKey)) url.searchParams.delete(key)
  }
  for (const key of UTM_KEYS) {
    const value = values[key]
    if (value) url.searchParams.append(key, value)
  }
  return { url: url.toString(), errors: [], values }
}
