'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { currentManilaDate } from '@/features/delivery/calendar'
import { MAX_IMPORT_ROWS, parseCsv } from '@/features/marketing/importing'
import { getCurrentProfile } from '@/lib/auth/profile'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import type { Profile } from '@/types/auth'
import { mapSetupColumns, matchPrices, matchQualifications, matchSapNumbers, SETUP_IMPORT_KINDS, type PortalCourseRef, type PortalCustomer, type PortalPrice, type PortalQualification, type PortalTrainer, type SetupImportKind, type SetupRow } from './definitions'
import { canImportSetup, hasSetupImports } from './queries'

const HOME = '/administration/imports'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_FILE_BYTES = 5 * 1024 * 1024

function finish(kind: 'message' | 'error', message: string, query: Record<string, string | undefined> = {}): never {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value)
  params.set(kind, message)
  redirect(`${HOME}?${params}`)
}

const text = (formData: FormData, key: string) => String(formData.get(key) ?? '').trim()

function databaseMessage(error: { code?: string; message: string }): string {
  if (['23514', 'P0002', '42501'].includes(error.code ?? '') && !error.message.includes('violates')) return error.message.split('\n')[0]
  if (error.code === '23505') return 'A value of the file is already in use in the portal. Nothing was recorded.'
  if (['PGRST202', 'PGRST205', '42883', '42P01'].includes(error.code ?? '')) return 'This needs a database update that is waiting.'
  return 'The import could not be saved. Nothing was recorded.'
}

async function importer(kind: SetupImportKind, query: Record<string, string | undefined>): Promise<Profile> {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canImportSetup(profile.role, kind)) finish('error', 'Your access does not allow this import.', query)
  if (!(await hasSetupImports())) finish('error', 'Imports need a database update that is waiting.', query)
  return profile as Profile
}

/** Reads a file and stores a preview. Nothing in the portal changes. */
export async function uploadSetupImportAction(formData: FormData) {
  const kind = text(formData, 'kind') as SetupImportKind
  if (!SETUP_IMPORT_KINDS.includes(kind)) finish('error', 'Choose what the file holds.')
  const here = { kind }
  await importer(kind, here)
  const file = formData.get('file')
  if (!(file instanceof File) || file.size === 0) finish('error', 'Choose a CSV file.', here)
  const upload = file as File
  if (upload.size > MAX_FILE_BYTES) finish('error', 'The file is larger than 5 MB.', here)
  if (/\.(xlsx|xls|xlsm)$/i.test(upload.name)) finish('error', 'Save the sheet as CSV in Excel, then load the CSV file.', here)
  const bytes = new Uint8Array(await upload.arrayBuffer())
  if (bytes.includes(0)) finish('error', 'This is not a text file. Save the sheet as CSV, then load the CSV file.', here)
  let content = ''
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { finish('error', 'The file is not saved as UTF-8. In Excel choose Save as, CSV UTF-8, then load the file again.', here) }
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('')
  const parsed = parseCsv(content)
  if (parsed.errors.length) finish('error', parsed.errors[0], here)
  if (parsed.rows.length === 0) finish('error', 'The file has a header and no rows.', here)
  if (parsed.rows.length > MAX_IMPORT_ROWS) finish('error', `The file holds more than ${MAX_IMPORT_ROWS} rows.`, here)
  const mapping = mapSetupColumns(kind, parsed.headers)
  if (mapping.missing.length) finish('error', `Column not found: ${mapping.missing.map((field) => field.label).join(', ')}. The file has: ${parsed.headers.join(', ').slice(0, 300)}. Use the template.`, here)

  const supabase = await createClient()
  let rows: SetupRow[] = []
  if (kind === 'customer_sap_numbers') {
    const customers = await fetchAll<PortalCustomer>((from, to) => supabase.from('customers').select('id, name, sap_customer_number').order('id').range(from, to))
    if (customers.error) finish('error', 'The customers could not be read. Try again.', here)
    rows = matchSapNumbers(parsed.rows, mapping.columns, customers.data)
  } else {
    const courses = await fetchAll<PortalCourseRef>((from, to) => supabase.from('courses').select('id, code, title').order('id').range(from, to))
    if (courses.error) finish('error', 'The courses could not be read. Try again.', here)
    if (kind === 'course_prices') {
      const prices = await fetchAll<PortalPrice>((from, to) => supabase.from('course_prices').select('course_id, learning_type, currency, amount, effective_from').eq('is_active', true).order('id').range(from, to))
      if (prices.error) finish('error', 'The prices could not be read. Try again.', here)
      rows = matchPrices(parsed.rows, mapping.columns, courses.data, prices.data)
    } else {
      const [trainers, held] = await Promise.all([
        fetchAll<PortalTrainer>((from, to) => supabase.from('trainers').select('id, name, is_active').order('id').range(from, to)),
        fetchAll<PortalQualification>((from, to) => supabase.from('trainer_courses').select('trainer_id, course_id, qualified_until, is_active').order('id').range(from, to)),
      ])
      if (trainers.error || held.error) finish('error', 'The trainers could not be read. Try again.', here)
      rows = matchQualifications(parsed.rows, mapping.columns, trainers.data, courses.data, held.data, currentManilaDate())
    }
  }
  const { data, error } = await supabase.rpc('create_setup_import', { p_kind: kind, p_file_name: upload.name.slice(0, 200), p_file_hash: hash, p_rows: rows })
  if (error) finish('error', databaseMessage(error), here)
  revalidatePath(HOME)
  finish('message', 'File read. Nothing is recorded yet. Check the rows, then choose what to record.', { kind, batch: String(data) })
}

export async function applySetupImportAction(formData: FormData) {
  const kind = text(formData, 'kind') as SetupImportKind
  const batch = text(formData, 'batch')
  if (!SETUP_IMPORT_KINDS.includes(kind) || !UUID.test(batch)) finish('error', 'Import not found.')
  const here = { kind, batch }
  await importer(kind, here)
  const ticked = formData.getAll('row').map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0)
  if (ticked.length === 0) finish('error', 'Tick at least one row.', here)
  if (text(formData, 'confirm') !== 'yes') finish('error', 'Confirm that you checked the rows against the source.', here)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('apply_setup_import', { p_batch: batch, p_rows: ticked })
  if (error) finish('error', databaseMessage(error), here)
  const result = (data ?? {}) as { applied?: number; stale?: number }
  revalidatePath('/administration', 'layout')
  revalidatePath('/customers')
  const applied = Number(result.applied ?? 0)
  const stale = Number(result.stale ?? 0)
  finish(applied ? 'message' : 'error', `${applied} ${applied === 1 ? 'row' : 'rows'} recorded.${stale ? ` ${stale} refused, because the portal record changed after the preview.` : ''}`, here)
}

export async function rollbackSetupImportAction(formData: FormData) {
  const kind = text(formData, 'kind') as SetupImportKind
  const batch = text(formData, 'batch')
  if (!SETUP_IMPORT_KINDS.includes(kind) || !UUID.test(batch)) finish('error', 'Import not found.')
  const here = { kind, batch }
  await importer(kind, here)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('rollback_setup_import', { p_batch: batch })
  if (error) finish('error', databaseMessage(error), here)
  const result = (data ?? {}) as { restored?: number; kept?: number }
  revalidatePath('/administration', 'layout')
  revalidatePath('/customers')
  finish('message', `Import rolled back: ${Number(result.restored ?? 0)} restored${result.kept ? `, ${result.kept} kept because the record changed after the import` : ''}.`, here)
}
