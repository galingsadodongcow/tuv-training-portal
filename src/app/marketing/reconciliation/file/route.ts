import { IMPORT_FIELDS, importTemplate, rejectedReport, type ImportKind } from '@/features/marketing/importing'
import { getImportBatch, getRejectedRows, hasMarketingOps } from '@/features/marketing/opsQueries'
import { displayBatchNumber } from '@/features/marketing/opsTypes'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageMarketingAs } from '@/lib/permissions'

function download(csv: string, name: string) {
  // The byte order mark makes Excel read the file as UTF-8.
  return new Response(`\uFEFF${csv}`, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'private, no-store' } })
}

/** An empty import template (?template=<kind>), or the rows of one import that were not recorded (?rejected=<batch id>). */
export async function GET(request: Request) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return new Response('Authentication required.', { status: 401 })
  if (!canManageMarketingAs(profile)) return new Response('Not permitted.', { status: 403 })
  const params = new URL(request.url).searchParams
  const template = params.get('template') as ImportKind | null
  if (template && template in IMPORT_FIELDS) return download(importTemplate(template), `${template.replace('_', '-')}-template.csv`)
  const batchId = params.get('rejected')
  if (batchId && await hasMarketingOps()) {
    const found = await getImportBatch(batchId, undefined, 1, 1)
    if (found) return download(rejectedReport(await getRejectedRows(batchId)), `${displayBatchNumber(found.batch.batch_number)}-not-recorded.csv`)
  }
  return new Response('Not found.', { status: 404 })
}
