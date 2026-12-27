import { SETUP_IMPORT_KINDS, setupSample, setupTemplate, type SetupImportKind } from '@/features/setupImports/definitions'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageTraining } from '@/lib/permissions'

/** The empty template of an import, or the same columns with invented sample rows. */
export async function GET(request: Request) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return new Response('Authentication required.', { status: 401 })
  if (!canManageTraining(profile.role)) return new Response('Not permitted.', { status: 403 })
  const params = new URL(request.url).searchParams
  const kind = params.get('kind') as SetupImportKind
  if (!SETUP_IMPORT_KINDS.includes(kind)) return new Response('Unknown template.', { status: 404 })
  const sample = params.get('sample') === '1'
  return new Response(sample ? setupSample(kind) : setupTemplate(kind), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${kind.replaceAll('_', '-')}-${sample ? 'sample' : 'template'}.csv"`, 'Cache-Control': 'private, no-store' },
  })
}
