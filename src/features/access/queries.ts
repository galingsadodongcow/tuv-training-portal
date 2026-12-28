import { createClient } from '@/lib/supabase/server'
import type { Profile } from '@/types/auth'

export interface AuditEvent {
  id: number
  actor_id: string | null
  action: string
  entity_type: string
  entity_id: string
  reason: string | null
  occurred_at: string
}

export async function getManagedProfiles(): Promise<Profile[]> {
  const supabase = await createClient()
  // The sales form code and the Marketing capability are newer columns. A database without them lists the users as before.
  const latest = await supabase.from('profiles').select('id, full_name, role, is_active, is_sales_supervisor, is_marketing, sales_form_code, created_at').order('full_name')
  if (!latest.error) return (latest.data ?? []) as Profile[]
  const full = await supabase.from('profiles').select('id, full_name, role, is_active, is_sales_supervisor, is_marketing, created_at').order('full_name')
  if (!full.error) return (full.data ?? []) as Profile[]
  const { data, error } = await supabase
    .from('profiles')
    .select('id, full_name, role, is_active, is_sales_supervisor, created_at')
    .order('full_name')

  if (error) throw new Error('User access records could not be loaded.')
  return (data ?? []) as Profile[]
}

export async function getRecentAuditEvents(): Promise<AuditEvent[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('audit_events')
    .select('id, actor_id, action, entity_type, entity_id, reason, occurred_at')
    .order('occurred_at', { ascending: false })
    .limit(20)

  if (error) throw new Error('Audit activity could not be loaded.')
  return (data ?? []) as AuditEvent[]
}
