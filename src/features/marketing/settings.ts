/**
 * Marketing settings: promotion thresholds, service levels and the verification window. The values the project owner
 * approved on 27 December 2026 apply until a person with Marketing access stores another value, with a reason.
 * The database holds the same rules (migration 20261227070000) and refuses what this file would refuse.
 */
import { DEFAULT_THRESHOLDS, type PromotionThresholds } from './priority'
import { SERVICE_DAYS, type MarketingPriority } from './sla'

export type SettingKey = 'promotion_thresholds' | 'service_days' | 'verification'
export const SETTING_KEYS: SettingKey[] = ['promotion_thresholds', 'service_days', 'verification']
export const SETTING_LABELS: Record<SettingKey, string> = { promotion_thresholds: 'Promotion and capacity thresholds', service_days: 'Service levels', verification: 'Verification window' }

export interface MarketingSettings {
  thresholds: PromotionThresholds
  serviceDays: Record<MarketingPriority, number>
  soonDays: number
  /** Stored version per setting. Zero means the approved value applies and nothing is stored. */
  versions: Record<SettingKey, number>
}

export const DEFAULT_SOON_DAYS = 14
export const DEFAULT_SETTINGS: MarketingSettings = {
  thresholds: DEFAULT_THRESHOLDS,
  serviceDays: SERVICE_DAYS,
  soonDays: DEFAULT_SOON_DAYS,
  versions: { promotion_thresholds: 0, service_days: 0, verification: 0 },
}

export const SETTING_FIELDS: Record<SettingKey, { name: string; label: string; unit: string }[]> = {
  promotion_thresholds: [
    { name: 'promotionTo', label: 'Promotion required up to', unit: 'days before start' },
    { name: 'priorityTo', label: 'Priority promotion up to', unit: 'days before start' },
    { name: 'criticalTo', label: 'Critical enrollment up to', unit: 'days before start' },
    { name: 'reviewTo', label: 'Go/No-Go review up to', unit: 'days before start' },
    { name: 'nearlyFull', label: 'Nearly full from', unit: 'percent of seats' },
    { name: 'lastSeats', label: 'Last seats from', unit: 'percent of seats' },
  ],
  service_days: [
    { name: 'critical', label: 'Critical', unit: 'business days' },
    { name: 'high', label: 'High', unit: 'business days' },
    { name: 'normal', label: 'Normal', unit: 'business days' },
    { name: 'low', label: 'Low', unit: 'business days' },
  ],
  verification: [{ name: 'soonDays', label: 'Daily check for sessions that start within', unit: 'days' }],
}

export type SettingValue = Record<string, number>

export function defaultValue(key: SettingKey): SettingValue {
  return key === 'promotion_thresholds' ? { ...DEFAULT_THRESHOLDS } : key === 'service_days' ? { ...SERVICE_DAYS } : { soonDays: DEFAULT_SOON_DAYS }
}

/** Null when the rules are able to use the value, else what is wrong with it. */
export function settingFault(key: SettingKey, value: Record<string, unknown>): string | null {
  const fields = SETTING_FIELDS[key].map((field) => field.name)
  if (Object.keys(value).length !== fields.length || fields.some((name) => !(name in value))) return 'The setting is incomplete.'
  if (fields.some((name) => !Number.isInteger(value[name]) || (value[name] as number) < 0 || (value[name] as number) > 999)) return 'Every value is a whole number from 0 to 999.'
  const number = value as SettingValue
  if (key === 'promotion_thresholds') {
    if (!(number.promotionTo > number.priorityTo && number.priorityTo > number.criticalTo && number.criticalTo > number.reviewTo && number.reviewTo >= 1 && number.promotionTo <= 365)) return 'The day limits go down in steps, from at most 365 to at least 1.'
    if (!(number.nearlyFull >= 1 && number.nearlyFull < number.lastSeats && number.lastSeats <= 99)) return 'Nearly full is below Last seats, and both are between 1 and 99 percent.'
  } else if (key === 'service_days') {
    if (!(number.critical <= number.high && number.high <= number.normal && number.normal <= number.low && number.low <= 30)) return 'A higher priority is never due later than a lower one, and no level is above 30 business days.'
  } else if (!(number.soonDays >= 1 && number.soonDays <= 90)) return 'The window is between 1 and 90 days.'
  return null
}

/** Stored rows over the approved values. A stored value the rules cannot use is ignored, and the approved value applies. */
export function readSettings(rows: { key: string; value: unknown; version: number }[]): MarketingSettings {
  const out: MarketingSettings = { thresholds: { ...DEFAULT_THRESHOLDS }, serviceDays: { ...SERVICE_DAYS }, soonDays: DEFAULT_SOON_DAYS, versions: { ...DEFAULT_SETTINGS.versions } }
  for (const row of rows) {
    if (!SETTING_KEYS.includes(row.key as SettingKey) || !row.value || typeof row.value !== 'object') continue
    const key = row.key as SettingKey
    out.versions[key] = row.version
    if (settingFault(key, row.value as Record<string, unknown>)) continue
    const value = row.value as SettingValue
    if (key === 'promotion_thresholds') out.thresholds = value as unknown as PromotionThresholds
    else if (key === 'service_days') out.serviceDays = value as Record<MarketingPriority, number>
    else out.soonDays = value.soonDays
  }
  return out
}

export function currentValue(settings: MarketingSettings, key: SettingKey): SettingValue {
  return key === 'promotion_thresholds' ? { ...settings.thresholds } : key === 'service_days' ? { ...settings.serviceDays } : { soonDays: settings.soonDays }
}

export const sameValue = (a: SettingValue, b: SettingValue) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((name) => a[name] === b[name])

/** "same business day", "1 business day", "3 business days". */
export function serviceText(days: number): string {
  return days === 0 ? 'same business day' : `${days} business ${days === 1 ? 'day' : 'days'}`
}

/** One line per changed value, for the history: "Normal: 3 to 4 business days". */
export function changeLines(key: SettingKey, before: SettingValue | null, after: SettingValue): string[] {
  return SETTING_FIELDS[key].filter((field) => !before || before[field.name] !== after[field.name])
    .map((field) => `${field.label}: ${before ? `${before[field.name]} to ` : ''}${after[field.name]} ${field.unit}`)
}

export type MarketingList = 'campaign_type' | 'market' | 'business_stream'
export const MARKETING_LISTS: MarketingList[] = ['campaign_type', 'market', 'business_stream']
export const LIST_LABELS: Record<MarketingList, string> = { campaign_type: 'Campaign types', market: 'Countries and markets', business_stream: 'Business streams' }
export interface ListValue { id: string; list: MarketingList; label: string; is_active: boolean }

/** Active values per list, in alphabetical order, for the suggestions of the campaign form. */
export function activeLists(values: ListValue[]): Record<MarketingList, string[]> {
  const out: Record<MarketingList, string[]> = { campaign_type: [], market: [], business_stream: [] }
  for (const value of values) if (value.is_active && value.list in out) out[value.list].push(value.label)
  for (const list of MARKETING_LISTS) out[list].sort((a, b) => a.localeCompare(b))
  return out
}
