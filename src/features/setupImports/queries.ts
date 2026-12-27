import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import type { Role } from '@/types/auth'
import type { SetupImportKind, SetupRowStatus } from './definitions'

const RECHECK_MS = 60_000
let known: boolean | null = null
let checkedAt = 0

/** True once the database holds the setup imports. Until then the page offers the templates only. */
export async function hasSetupImports(): Promise<boolean> {
  if (process.env.SETUP_IMPORTS === 'off') return false
  if (known === true || (known === false && Date.now() - checkedAt < RECHECK_MS)) return known
  const supabase = await createClient()
  const { error } = await supabase.from('setup_import_batches').select('id').limit(1)
  checkedAt = Date.now()
  known = !error
  return known
}

/** Who may import a kind is who may change those records by hand. The database holds the same rule. */
export function canImportSetup(role: Role, kind: SetupImportKind): boolean {
  return kind === 'customer_sap_numbers' ? role === 'administrator' : role === 'administrator' || role === 'operations'
}

export interface SetupBatch {
  id: string
  batch_number: number
  kind: SetupImportKind
  file_name: string
  file_hash: string
  row_count: number
  status: 'preview' | 'applied' | 'rolled_back' | 'discarded'
  created_by: string
  created_at: string
  applied_by: string | null
  applied_at: string | null
  rolled_back_by: string | null
  rolled_back_at: string | null
}

export interface SetupBatchRow {
  id: number
  row_number: number
  status: SetupRowStatus
  source: Record<string, string>
  value: Record<string, string | number | null>
  message: string | null
  decision: 'pending' | 'applied' | 'stale' | 'rolled_back' | 'kept'
}

const BATCH_COLUMNS = 'id, batch_number, kind, file_name, file_hash, row_count, status, created_by, created_at, applied_by, applied_at, rolled_back_by, rolled_back_at'
export const displaySetupBatch = (value: number) => `SET-${String(value).padStart(5, '0')}`

export async function getSetupBatches(): Promise<{ batches: SetupBatch[]; failed: boolean }> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('setup_import_batches').select(BATCH_COLUMNS).order('created_at', { ascending: false }).limit(200)
  return { batches: (data ?? []) as SetupBatch[], failed: Boolean(error) }
}

export async function getSetupBatch(id: string): Promise<{ batch: SetupBatch; rows: SetupBatchRow[] } | null> {
  const supabase = await createClient()
  const { data: batch } = await supabase.from('setup_import_batches').select(BATCH_COLUMNS).eq('id', id).maybeSingle()
  if (!batch) return null
  const rows = await fetchAll<SetupBatchRow>((from, to) => supabase.from('setup_import_rows').select('id, row_number, status, source, value, message, decision').eq('batch_id', id).order('row_number').range(from, to))
  if (rows.error) throw new Error('The rows of this import could not be loaded.')
  return { batch: batch as SetupBatch, rows: rows.data }
}
