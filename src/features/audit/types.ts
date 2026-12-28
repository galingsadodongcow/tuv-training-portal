export interface AuditEvent {
  id: number
  actor_id: string | null
  action: string
  entity_type: string
  entity_id: string
  reason: string | null
  details: Record<string, unknown>
  occurred_at: string
}

export interface AuditProfile {
  id: string
  full_name: string
  role: string
}

export interface AuditFilters {
  q?: string
  from?: string
  to?: string
  actor?: string
  module?: string
  action?: string
  entity?: string
  /** "asc" shows the oldest entry first. */
  dir?: string
}

export interface AuditPage {
  events: AuditEvent[]
  total: number
  page: number
  pages: number
  from: number
  to: number
  profiles: AuditProfile[]
  /** Readable number or name per record id, for the records on this page. */
  references: Record<string, string>
}
