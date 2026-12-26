import { createClient } from '@/lib/supabase/server'
import type { AuditListSetup } from './types'

/** What the audit list needs besides its rows: names for the Actor column and choices for the Entity filter. */
export async function getAuditListSetup(): Promise<AuditListSetup> {
  const supabase = await createClient()
  const [recent, profiles] = await Promise.all([
    // The Entity filter offers the entity types seen in the latest 1,000 events.
    supabase.from('audit_events').select('entity_type').order('id', { ascending: false }).limit(1000),
    supabase.from('profiles').select('id, full_name').eq('is_active', true).order('full_name'),
  ])
  if (recent.error || profiles.error) throw new Error('Audit history could not be loaded.')
  return {
    entities: Array.from(new Set((recent.data ?? []).map((item) => item.entity_type as string))).sort(),
    profiles: (profiles.data ?? []) as AuditListSetup['profiles'],
  }
}
