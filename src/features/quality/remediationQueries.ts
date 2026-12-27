import { currentManilaDate } from '@/features/delivery/calendar'
import { canViewCampaigns } from '@/lib/permissions'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import type { Profile, Role } from '@/types/auth'
import { getQualityData } from './queries'
import { currentFindings, type CurrentFindings, type RemediationEvent, type RemediationItem } from './remediation'
import { assess, sortFindings, visibleAreas, withRoleLimits, type Check, type Finding, type QualityArea } from './rules'

const RECHECK_MS = 60_000
let known: boolean | null = null
let checkedAt = 0

/** True once the database holds the remediation register. Until then the pages say that an update is waiting. */
export async function hasRemediation(): Promise<boolean> {
  if (process.env.REMEDIATION === 'off') return false
  if (known === true || (known === false && Date.now() - checkedAt < RECHECK_MS)) return known
  const supabase = await createClient()
  const { error } = await supabase.from('remediation_items').select('id').limit(1)
  checkedAt = Date.now()
  known = !error
  return known
}

const ITEM_COLUMNS = 'id, item_number, finding_key, record_id, record_ref, record_label, record_href, area, rule_title, department, severity, impact, action, owner_id, target_date, status, remarks, evidence, exception_reason, exception_approved_by, resolved_by, resolved_at, last_validated_at, last_validation, reopen_count, version, created_at, updated_at'

export interface RegisterRead { items: RemediationItem[]; failed: boolean }

/** Every item of the register. A failed read is reported, never shown as an empty register. */
export async function getRemediationItems(): Promise<RegisterRead> {
  const supabase = await createClient()
  const result = await fetchAll<RemediationItem>((from, to) => supabase.from('remediation_items').select(ITEM_COLUMNS).order('item_number').range(from, to))
  return { items: result.data, failed: Boolean(result.error) }
}

export async function getRemediationEvents(itemId: string): Promise<RemediationEvent[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('remediation_events').select('id, item_id, occurred_at, actor_id, kind, from_status, to_status, note').eq('item_id', itemId).order('occurred_at', { ascending: false }).order('id', { ascending: false }).limit(200)
  if (error) throw new Error('The history of this item could not be loaded.')
  return (data ?? []) as RemediationEvent[]
}

export interface Person { id: string; full_name: string; role: Role; is_active: boolean; is_marketing: boolean }

export async function getPeople(): Promise<Person[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('profiles').select('id, full_name, role, is_active, is_marketing').order('full_name')
  if (error) throw new Error('People could not be loaded.')
  return (data ?? []) as Person[]
}

export interface QualityNow { today: string; areas: QualityArea[]; findings: Finding[]; checks: Check[]; current: CurrentFindings }

/** The findings as the signed-in role reads them now, in the shape the register compares against. */
export async function getQualityNow(profile: Profile): Promise<QualityNow> {
  const read = await getQualityData()
  const today = currentManilaDate()
  const areas = visibleAreas(profile.role)
  const assessed = assess(read.data, today, withRoleLimits(read.sources, profile.role, canViewCampaigns(profile)))
  const findings = sortFindings(assessed.findings.filter((item) => areas.includes(item.area)))
  const checks = assessed.checks.filter((item) => areas.includes(item.area))
  return { today, areas, findings, checks, current: currentFindings(findings, checks, profile.role) }
}
