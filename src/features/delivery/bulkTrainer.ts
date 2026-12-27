// Plain module: a 'use server' file may export async functions only.
export type BulkOutcome = 'ready' | 'assigned' | 'already' | 'conflict'
export interface BulkResult { sessionId: string; outcome: BulkOutcome; reason: string | null; note: string | null }
export type BulkAnswer = { ok: true; results: BulkResult[] } | { ok: false; message: string }

export const BULK_LIMIT = 100
export const BULK_LABEL: Record<BulkOutcome, string> = { ready: 'Ready', assigned: 'Assigned', already: 'Already assigned', conflict: 'Not possible' }

const count = (amount: number) => `${amount} session${amount === 1 ? '' : 's'}`

export function bulkSummary(results: BulkResult[], committed: boolean): string {
  const of = (outcome: BulkOutcome) => results.filter((row) => row.outcome === outcome).length
  const parts = [committed ? `${count(of('assigned'))} assigned` : `${count(of('ready'))} ready`]
  if (of('conflict')) parts.push(`${of('conflict')} ${committed ? 'not changed' : 'with a conflict'}`)
  if (of('already')) parts.push(`${of('already')} already assigned`)
  return `${parts.join(', ')}.${committed ? '' : ' Nothing is saved yet.'}`
}
