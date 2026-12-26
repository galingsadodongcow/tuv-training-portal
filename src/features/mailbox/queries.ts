import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import type { MailboxImport } from './types'

export async function getMailboxImport(inquiryId: string): Promise<MailboxImport | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('mailbox_imports').select('id, inquiry_id, received_at, details').eq('inquiry_id', inquiryId).maybeSingle()
  if (error) throw new Error('The imported email could not be loaded.')
  if (!data) return null
  const { data: rows, error: participantError } = await supabase.from('mailbox_import_participants')
    .select('line_number, full_name, email, remark').eq('import_id', data.id).order('line_number').order('position')
  if (participantError) throw new Error('The imported participants could not be loaded.')
  const participants: MailboxImport['participants'] = {}
  for (const row of rows) (participants[row.line_number] ??= []).push({ name: row.full_name, email: row.email, remark: row.remark })
  return { ...data, participants } as MailboxImport
}

/** Inquiry id to import kind, for the lead lists. */
export async function getMailboxImportKinds(): Promise<Map<string, 'order' | 'enquiry'>> {
  const supabase = await createClient()
  const { data, error } = await fetchAll((from, to) => supabase.from('mailbox_imports').select('id, inquiry_id, kind').order('id').range(from, to))
  if (error) throw new Error('The imported emails could not be loaded.')
  return new Map(data.map((row) => [row.inquiry_id, row.kind]))
}
