'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { getCurrentProfile } from '@/lib/auth/profile'
import { createClient } from '@/lib/supabase/server'
import { ROLES, type Role } from '@/types/auth'

function finish(kind: 'message' | 'error', message: string): never {
  redirect(`/administration?tab=users&${kind}=${encodeURIComponent(message)}`)
}

function isRole(value: string): value is Role {
  return ROLES.includes(value as Role)
}

export async function updateProfileAccessAction(formData: FormData) {
  const current = await getCurrentProfile()
  if (!current?.is_active || current.role !== 'administrator') {
    finish('error', 'Only an administrator can change user access.')
  }

  const id = String(formData.get('id') ?? '')
  const role = String(formData.get('role') ?? '')
  const isActive = String(formData.get('status') ?? '') === 'active'
  const isSalesSupervisor = role === 'sales' && String(formData.get('sales_scope') ?? '') === 'supervisor'
  if (!id || !isRole(role)) finish('error', 'The requested access change is invalid.')
  // The database holds the same two rules. These messages reach the person sooner.
  if (id === current.id && (!isActive || role !== 'administrator')) {
    finish('error', 'You cannot change your own role or switch your own account off. Ask another Administrator.')
  }

  // The form holds this field only when the database has the Marketing capability. An auditor never holds it.
  const marketing = formData.has('marketing_scope') ? { is_marketing: role !== 'auditor' && String(formData.get('marketing_scope')) === 'yes' } : {}
  // The code in a sales member's form link. The form holds this field only when the database does.
  const formCode = String(formData.get('sales_form_code') ?? '').trim().toUpperCase()
  if (formCode && (!/^[A-Z0-9_-]{2,20}$/.test(formCode) || formCode === 'UNASSIGNED')) finish('error', 'Enter the sales form code as 2 to 20 letters or digits, as in the form link after "rep=".')
  const salesForm = formData.has('sales_form_code') ? { sales_form_code: formCode || null } : {}
  const supabase = await createClient()
  const { error } = await supabase
    .from('profiles')
    .update({ role, is_active: isActive, is_sales_supervisor: isSalesSupervisor, ...marketing, ...salesForm })
    .eq('id', id)
  if (error?.code === '42501' && /own role/.test(error.message)) finish('error', 'You cannot change your own role or switch your own account off. Ask another Administrator.')
  if (error?.code === '23514' && /one active Administrator/.test(error.message)) finish('error', 'The portal needs one active Administrator. Appoint a second Administrator first.')
  if (error?.code === '23505' && /sales_form_code/.test(error.message)) finish('error', `Another user already holds the sales form code ${formCode}.`)
  if (error) finish('error', 'The access change could not be saved.')

  revalidatePath('/administration')
  finish('message', 'User access updated and audited.')
}
