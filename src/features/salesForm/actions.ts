'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { getCurrentProfile } from '@/lib/auth/profile'
import { createClient } from '@/lib/supabase/server'
import { isUuid } from '@/lib/uuid'
import { readBilling } from './readForm'

export async function saveBillingAction(formData: FormData) {
  const customerId = String(formData.get('customer_id') ?? '')
  if (!isUuid(customerId)) redirect('/customers')
  const page = `/customers/${customerId}`
  const { billing, problem } = readBilling(formData)
  if (problem) redirect(`${page}?edit=billing&error=${encodeURIComponent(problem)}#billing-title`)
  const supabase = await createClient()
  const { error } = await supabase.rpc('save_customer_billing', { p_customer_id: customerId, p_billing: billing })
  if (error) redirect(`${page}?edit=billing&error=${encodeURIComponent(error.code === '42501' ? 'Only the sales owner of this customer, the Sales Supervisor or an Administrator changes billing details.' : 'The billing details could not be saved.')}#billing-title`)
  revalidatePath(page)
  redirect(`${page}?message=${encodeURIComponent('Billing details saved.')}#billing-title`)
}

/** Records who copied the details for Finance and when. */
export async function markBillingCopiedAction(customerId: string): Promise<{ ok: boolean }> {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !isUuid(customerId)) return { ok: false }
  const supabase = await createClient()
  const { error } = await supabase.rpc('mark_billing_copied', { p_customer_id: customerId })
  return { ok: !error }
}

export async function registerFormNamesAction(formData: FormData) {
  const requestId = String(formData.get('request_id') ?? '')
  const orderId = String(formData.get('order_id') ?? '')
  if (!isUuid(requestId) || !isUuid(orderId)) redirect('/order-queue')
  const page = `/sales/orders/${orderId}`
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('register_sales_form_names', { p_request_id: requestId })
  if (error || !data) {
    const known = error && ['23514', '42501'].includes(error.code) && error.message.length <= 200
    redirect(`${page}?error=${encodeURIComponent(known ? `${error.message}.` : 'The names could not be added to the roster.')}`)
  }
  const result = data as { session_id: string; registered: number; waitlisted: number; already: number; shared_email: number; other_email: number }
  for (const path of [page, `/training/sessions/${result.session_id}`, '/participants', '/my-work', '/training']) revalidatePath(path)
  const names = (count: number) => `${count} ${count === 1 ? 'name' : 'names'}`
  const parts = [
    result.registered || !(result.waitlisted || result.already) ? `${names(result.registered)} added to the roster` : '',
    result.waitlisted ? `${names(result.waitlisted)} added to the waiting list, because the order has no free seat` : '',
    result.already ? `${names(result.already)} already on the roster` : '',
  ].filter(Boolean)
  const shared = result.shared_email ? ` ${result.shared_email} ${result.shared_email === 1 ? 'person shares' : 'people share'} an email with another participant. The roster holds each email once.` : ''
  const other = result.other_email ? ` ${result.other_email} ${result.other_email === 1 ? 'person is' : 'people are'} on the roster with another email than in the form. Compare them on the session page.` : ''
  redirect(`${page}?message=${encodeURIComponent(`${parts.join(', ')}.${shared}${other}`)}`)
}
