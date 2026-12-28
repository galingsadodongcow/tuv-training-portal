'use server'

import { revalidatePath } from 'next/cache'
import { redirect, RedirectType } from 'next/navigation'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canApproveDiscount, canAssignLeads, canTakeLeads, canWriteSales } from '@/lib/permissions'
import { customerReturnPath } from '@/features/customers/customer360'
import { findLookalikes, domainKey } from '@/features/customers/customerList'
import { fetchAll } from '@/lib/supabase/fetchAll'
import { createClient } from '@/lib/supabase/server'
import { tidyName } from '@/lib/text'
import { parseAmount } from '@/features/pnl/rules'
import { getSimilarLeads } from './listQueries'
import { constraintMessage, isLeadChannel, isSapCustomerNumber, isStalePrice, PRICE_CHANGED } from './rules'
import { isDateKey } from '@/features/delivery/calendar'
import { listReturnPath, withoutOpen } from '@/features/records/open'

type NoticeKind = 'message' | 'error'

function finish(path: string, kind: NoticeKind, message: string): never {
  const separator = path.includes('?') ? '&' : '?'
  // The panel stays on its record, so its save adds no step for the Back button.
  redirect(`${path}${separator}${kind}=${encodeURIComponent(message)}`, /[?&]open=/.test(path) ? RedirectType.replace : undefined)
}

function value(formData: FormData, key: string): string {
  return String(formData.get(key) ?? '').trim()
}

function optional(formData: FormData, key: string): string | null {
  return value(formData, key) || null
}

function positiveInteger(raw: string): number | null {
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

async function requireCommercialWriter(returnPath: string) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canWriteSales(profile)) finish(returnPath, 'error', 'Sales access is required for this action.')
  return profile
}

function databaseMessage(code?: string, message?: string): string {
  // The database refuses a value by naming its table. Name the field instead.
  if (message?.includes('violates check constraint')) return constraintMessage(message)
  if (message?.includes('duplicate key') && message.includes('quotation_lines')) return 'This quotation already holds this course line. Remove the line first, or change the other one.'
  if (message?.includes('duplicate key') && message.includes('customers')) return 'A company with this name exists already. Search for it, also with the status Archived.'
  if (['23514', '23P01', 'P0002'].includes(code ?? '') && message) return message.split('\n')[0]
  if (code === '23505') return 'A matching record already exists. Search before creating another.'
  if (code === '23503') return 'A selected customer, contact, course, or owner is no longer available.'
  if (code === '23514') return 'The requested change does not meet the workflow requirements.'
  if (code === '42501') return 'Database authorization rejected this action.'
  return 'The requested change could not be saved.'
}

export async function createCustomerAction(formData: FormData) {
  // Problems return to the open form, with the typed name as the search.
  const name = tidyName(value(formData, 'name'))
  const back = `/customers?new=1${name ? `&q=${encodeURIComponent(name)}` : ''}`
  const profile = await requireCommercialWriter(back)
  if (name.length < 2 || name.length > 160) finish(back, 'error', 'Enter a customer name between 2 and 160 characters.')

  const sapNumber = optional(formData, 'sap_customer_number')
  if (sapNumber && !isSapCustomerNumber(sapNumber)) finish(back, 'error', 'Enter an SAP customer number of 5 to 10 digits.')
  const emailDomain = domainKey(optional(formData, 'email_domain')) || null

  const supabase = await createClient()
  const existing = await fetchAll((from, to) => supabase.from('customers').select('id, name, email_domain, sap_customer_number').order('id').range(from, to))
  if (existing.error) finish(back, 'error', 'The customer directory could not be checked. Try again.')
  const lookalikes = findLookalikes({ name, email_domain: emailDomain, sap_customer_number: sapNumber }, existing.data)
  const sameSap = lookalikes.find((item) => item.reason === 'sap')
  if (sameSap) finish(back, 'error', `${sameSap.name} already uses this SAP customer number.`)
  const sameDomain = lookalikes.find((item) => item.reason === 'domain')
  if (sameDomain) finish(back, 'error', `${sameDomain.name} already uses this email domain.`)
  // A similar name is a warning: the person confirms that this is another company.
  if (lookalikes.length && value(formData, 'confirm_different') !== 'yes') {
    finish(`${back}&check=1`, 'error', `${lookalikes.length === 1 ? 'One company looks' : `${lookalikes.length} companies look`} like this one. Open the existing record, or confirm that this is a different company and save again.`)
  }

  const { data, error } = await supabase.from('customers').insert({
    name,
    sap_customer_number: sapNumber,
    email_domain: emailDomain,
    industry: optional(formData, 'industry'),
    address: optional(formData, 'address'),
    created_by: profile.id,
  }).select('id').single()
  if (error || !data) finish(back, 'error', databaseMessage(error?.code))
  revalidatePath('/customers')
  finish(`/customers/${data.id}`, 'message', 'Customer created. Add the primary contact next.')
}

export async function updateSapNumberAction(formData: FormData) {
  const customerId = value(formData, 'customer_id')
  const list = listReturnPath(value(formData, 'return_to'))
  const returnPath = list ?? customerReturnPath(customerId, value(formData, 'tab'))
  // A refused save returns with the form still open. The panel beside a list keeps its form anyway.
  const formPath = list ?? `${returnPath}${returnPath.includes('?') ? '&' : '?'}edit=sap`
  await requireCommercialWriter(returnPath)
  const sapNumber = value(formData, 'sap_customer_number')
  if (!isSapCustomerNumber(sapNumber)) finish(formPath, 'error', 'Enter an SAP customer number of 5 to 10 digits.')

  const supabase = await createClient()
  const { data, error } = await supabase.from('customers').update({ sap_customer_number: sapNumber }).eq('id', customerId).select('id')
  if (error?.code === '23505') finish(formPath, 'error', 'Another customer already uses this SAP customer number.')
  if (error || !data?.length) finish(returnPath, 'error', databaseMessage(error?.code))
  revalidatePath('/customers')
  revalidatePath(returnPath)
  finish(returnPath, 'message', 'SAP customer number saved.')
}

/** The fields a person changed on the form. A field left alone is not sent, so the change of a colleague stays. */
function changedFields(formData: FormData, fields: Record<string, (typed: string) => string | null>): Record<string, string | null> {
  return Object.fromEntries(Object.entries(fields)
    .map(([key, clean]) => [key, clean(value(formData, key)), clean(value(formData, `seen_${key}`))] as const)
    .filter(([, now, before]) => now !== before)
    .map(([key, now]) => [key, now]))
}

const orNull = (typed: string) => typed || null

export async function updateCustomerAction(formData: FormData) {
  const customerId = value(formData, 'customer_id')
  const returnPath = customerReturnPath(customerId, 'overview')
  const formPath = `${returnPath}?edit=details`
  await requireCommercialWriter(returnPath)
  const changes = changedFields(formData, { name: (typed) => tidyName(typed), email_domain: (typed) => domainKey(typed) || null, industry: orNull, address: orNull })
  if (!Object.keys(changes).length) finish(returnPath, 'message', 'Nothing was changed.')
  if ('name' in changes && (changes.name!.length < 2 || changes.name!.length > 160)) finish(formPath, 'error', 'Enter a customer name between 2 and 160 characters.')

  const supabase = await createClient()
  if (changes.name || changes.email_domain) {
    const existing = await fetchAll((from, to) => supabase.from('customers').select('id, name, email_domain, sap_customer_number').neq('id', customerId).order('id').range(from, to))
    if (existing.error) finish(formPath, 'error', 'The customer directory could not be checked. Try again.')
    const lookalikes = findLookalikes({ name: changes.name ?? '', email_domain: changes.email_domain }, existing.data)
    const sameDomain = lookalikes.find((item) => item.reason === 'domain')
    if (sameDomain) finish(formPath, 'error', `${sameDomain.name} already uses this email domain.`)
    if (lookalikes.length && value(formData, 'confirm_different') !== 'yes') finish(`${formPath}&check=1`, 'error', `${lookalikes.slice(0, 3).map((item) => item.name).join(', ')} ${lookalikes.length === 1 ? 'looks' : 'look'} like this company. Confirm that this is a different company and save again.`)
  }
  const { data, error } = await supabase.from('customers').update(changes).eq('id', customerId).select('id')
  if (error || !data?.length) finish(formPath, 'error', databaseMessage(error?.code, error?.message))
  revalidatePath('/customers')
  revalidatePath(returnPath)
  finish(returnPath, 'message', 'Company details saved.')
}

export async function updateContactAction(formData: FormData) {
  const customerId = value(formData, 'customer_id')
  const contactId = value(formData, 'contact_id')
  const returnPath = customerReturnPath(customerId, 'contacts')
  const formPath = `${returnPath}&edit=${contactId}`
  await requireCommercialWriter(returnPath)
  const changes = changedFields(formData, { full_name: (typed) => tidyName(typed), job_title: orNull, email: (typed) => typed.toLowerCase() || null, phone: orNull })
  if (!Object.keys(changes).length) finish(returnPath, 'message', 'Nothing was changed.')
  if (value(formData, 'full_name').length < 2 || (!value(formData, 'email') && !value(formData, 'phone'))) finish(formPath, 'error', 'A contact name and either email or phone are required.')
  const supabase = await createClient()
  const { data, error } = await supabase.from('contacts').update(changes).eq('id', contactId).eq('customer_id', customerId).select('id')
  if (error?.code === '23505') finish(formPath, 'error', 'Another contact of this company has this email address.')
  if (error?.message.includes('"contacts_check"')) finish(formPath, 'error', 'A contact name and either email or phone are required.')
  if (error || !data?.length) finish(formPath, 'error', databaseMessage(error?.code, error?.message))
  revalidatePath(`/customers/${customerId}`)
  finish(returnPath, 'message', 'Contact saved.')
}

/** Archives or restores a company, or one of its contacts. The database checks the person and what is still open. */
export async function archiveCustomerAction(formData: FormData) {
  const customerId = value(formData, 'customer_id')
  const contactId = optional(formData, 'contact_id')
  const restore = value(formData, 'step') === 'restore'
  const returnPath = customerReturnPath(customerId, contactId ? 'contacts' : 'overview')
  const profile = await requireCommercialWriter(returnPath)
  if (!canAssignLeads(profile)) finish(returnPath, 'error', 'A Sales Supervisor or an Administrator archives and restores customers and contacts.')
  const supabase = await createClient()
  const { data, error } = contactId
    ? await supabase.from('contacts').update({ is_active: restore }).eq('id', contactId).eq('customer_id', customerId).select('id')
    : await supabase.from('customers').update({ status: restore ? 'active' : 'archived' }).eq('id', customerId).select('id')
  if (error || !data?.length) finish(returnPath, 'error', databaseMessage(error?.code, error?.message))
  revalidatePath('/customers')
  revalidatePath(`/customers/${customerId}`)
  finish(returnPath, 'message', `${contactId ? 'Contact' : 'Company'} ${restore ? 'restored' : 'archived'}.`)
}

export async function closeLeadAction(formData: FormData) {
  const inquiryId = value(formData, 'inquiry_id')
  const returnPath = leadReturnPath(formData)
  await requireCommercialWriter(returnPath)
  const reason = value(formData, 'reason')
  if (reason.length < 5 || reason.length > 1000) finish(returnPath, 'error', 'Give a reason of 5 to 1,000 characters.')
  const supabase = await createClient()
  const { error } = await supabase.rpc('close_inquiry_lost', { p_inquiry_id: inquiryId, p_reason: reason })
  if (error) finish(returnPath, 'error', databaseMessage(error.code, error.message))
  for (const path of ['/leads', '/sales', '/my-work', '/overview', `/leads/${inquiryId}`]) revalidatePath(path)
  finish(returnPath, 'message', 'Lead closed as lost. An open quotation of this lead is recorded as declined.')
}

export async function createContactAction(formData: FormData) {
  const customerId = value(formData, 'customer_id')
  const returnPath = customerReturnPath(customerId, 'contacts')
  const formPath = `${returnPath}&add=contact`
  const profile = await requireCommercialWriter(returnPath)
  const fullName = tidyName(value(formData, 'full_name'))
  const email = optional(formData, 'email')?.toLowerCase() ?? null
  const phone = optional(formData, 'phone')
  if (!customerId || fullName.length < 2 || (!email && !phone)) {
    finish(formPath, 'error', 'A contact name and either email or phone are required.')
  }

  const supabase = await createClient()
  const { error } = await supabase.from('contacts').insert({
    customer_id: customerId,
    full_name: fullName,
    job_title: optional(formData, 'job_title'),
    email,
    phone,
    created_by: profile.id,
  })
  if (error) finish(formPath, 'error', databaseMessage(error.code, error.message))
  revalidatePath(`/customers/${customerId}`)
  finish(returnPath, 'message', 'Contact added.')
}

export async function createInquiryAction(formData: FormData) {
  const profile = await requireCommercialWriter('/sales?new=1')
  let customerId = value(formData, 'customer_id')
  const summary = value(formData, 'requirement_summary')
  const participantEstimate = optional(formData, 'participant_estimate')
  // A form sent before the page finished loading carries the typed line only. Accept it when one active company has that name.
  const typedName = value(formData, 'customer_lookup').split(' · ')[0].replace(/ \(\d+\)$/, '')
  if (!customerId && typedName) {
    const lookup = await (await createClient()).from('customers').select('id').eq('name', typedName).eq('status', 'active').limit(2)
    if (lookup.data?.length === 1) customerId = lookup.data[0].id
  }
  if (!customerId || summary.length < 5) finish('/sales?new=1', 'error', 'Choose a customer and describe the training requirement.')

  const channel = value(formData, 'channel')
  if (!isLeadChannel(channel)) finish('/sales?new=1', 'error', 'Choose the channel this lead came from.')

  // Supervisors and administrators may leave a lead unassigned; everyone else owns what they record.
  const ownerId = canAssignLeads(profile) ? optional(formData, 'owner_id') : profile.id
  const supabase = await createClient()
  // The form offers the contacts of the chosen customer only. Check again here, for a stale or altered form.
  const contactId = optional(formData, 'contact_id')
  const back = `/sales?new=1&customer=${encodeURIComponent(customerId)}`
  const { data: customer } = await supabase.from('customers').select('id, status').eq('id', customerId).maybeSingle()
  if (!customer || customer.status !== 'active') finish('/sales?new=1', 'error', 'Choose an active customer from the list.')
  if (contactId) {
    const { data: contact } = await supabase.from('contacts').select('customer_id, is_active').eq('id', contactId).maybeSingle()
    if (!contact || contact.customer_id !== customerId) finish(back, 'error', 'That contact belongs to another customer. Choose a contact of this customer.')
    if (!contact.is_active) finish(back, 'error', 'That contact is no longer active. Choose another contact.')
  }
  // Two people often record the same call or email. Show the open lead first, then let the person decide.
  const courseId = optional(formData, 'course_id')
  if (value(formData, 'confirm_duplicate') !== 'yes') {
    const found = await getSimilarLeads(customerId, courseId).catch(() => null)
    if (!found) finish(back, 'error', 'The open leads of this customer could not be checked. Try again.')
    if (found.length) {
      finish(`${back}&check=1${courseId ? `&course=${encodeURIComponent(courseId)}` : ''}`, 'error', `Not recorded yet. This customer has ${found.length === 1 ? 'an open lead' : `${found.length} open leads`} from the last 30 days that ${found.length === 1 ? 'looks' : 'look'} the same. Open the lead, or confirm that this is a new requirement and save again.`)
    }
  }
  const { error } = await supabase.from('inquiries').insert({
    customer_id: customerId,
    contact_id: contactId,
    course_id: courseId,
    owner_id: ownerId,
    channel,
    requirement_summary: summary,
    participant_estimate: participantEstimate ? positiveInteger(participantEstimate) : null,
    next_action: optional(formData, 'next_action'),
    follow_up_on: optional(formData, 'follow_up_on'),
  })
  if (error) finish(back, 'error', databaseMessage(error.code, error.message))
  revalidatePath('/sales')
  revalidatePath('/leads')
  revalidatePath('/my-work')
  finish('/sales', 'message', ownerId ? 'Inquiry recorded in the pipeline.' : 'Lead recorded. Assign a Sales owner next.')
}

// Leads open from several pages, so the form says where to return.
/** Where a lead save returns to: a lead page, or a lead list with its filters, tab and page. */
function leadReturnPath(formData: FormData): string {
  const path = value(formData, 'return_to')
  if (/^\/leads\/[0-9a-f-]{36}$/.test(path)) return path
  return listReturnPath(path) ?? '/sales'
}

/** Where a save on a quotation, an order or a customer returns to: the list it was opened beside, or its own page. */
function recordReturnPath(formData: FormData, page: string): string {
  return listReturnPath(value(formData, 'return_to')) ?? page
}

/**
 * One form serves a whole lead list. The pressed button says what to do and for which lead,
 * as "take:<id>", "assign:<id>", "qualify:<id>" or "quote:<id>". Each goes to its own action,
 * so every check stays where it was.
 */
export async function leadRowAction(formData: FormData) {
  const [step, inquiryId = ''] = value(formData, 'do').split(':')
  const returnPath = leadReturnPath(formData)
  if (!/^[0-9a-f-]{36}$/.test(inquiryId)) finish(returnPath, 'error', 'Choose a lead.')
  const next = new FormData()
  next.set('inquiry_id', inquiryId)
  next.set('return_to', value(formData, 'return_to'))
  if (step === 'take') return claimInquiryAction(next)
  if (step === 'assign') {
    next.set('owner_id', value(formData, `owner_${inquiryId}`))
    return assignInquiryAction(next)
  }
  if (step === 'qualify') return qualifyInquiryAction(next)
  if (step === 'quote') return createQuotationAction(next)
  finish(returnPath, 'error', 'This step is not available.')
}

export async function claimInquiryAction(formData: FormData) {
  const returnPath = leadReturnPath(formData)
  const profile = await requireCommercialWriter(returnPath)
  if (!canTakeLeads(profile)) finish(returnPath, 'error', 'Only a sales member can take a lead.')
  const supabase = await createClient()
  const { error } = await supabase.rpc('claim_inquiry', { p_inquiry_id: value(formData, 'inquiry_id') })
  if (error) finish(returnPath, 'error', databaseMessage(error.code, error.message))
  revalidatePath('/leads')
  revalidatePath('/sales')
  revalidatePath('/my-work')
  finish(returnPath, 'message', 'The lead is yours.')
}

export async function assignInquiryAction(formData: FormData) {
  const returnPath = leadReturnPath(formData)
  const profile = await requireCommercialWriter(returnPath)
  if (!canAssignLeads(profile)) finish(returnPath, 'error', 'Sales Supervisor access is required to assign leads.')
  const inquiryId = value(formData, 'inquiry_id')
  const ownerId = value(formData, 'owner_id')
  if (!inquiryId || !ownerId) finish(returnPath, 'error', 'Choose a Sales owner.')

  const supabase = await createClient()
  const { error } = await supabase.rpc('assign_inquiry', { p_inquiry_id: inquiryId, p_owner_id: ownerId })
  if (error) finish(returnPath, 'error', databaseMessage(error.code, error.message))
  revalidatePath('/leads')
  revalidatePath('/sales')
  revalidatePath('/my-work')
  finish(returnPath, 'message', 'Lead assigned.')
}

export async function qualifyInquiryAction(formData: FormData) {
  const returnPath = leadReturnPath(formData)
  await requireCommercialWriter(returnPath)
  const inquiryId = value(formData, 'inquiry_id')
  const supabase = await createClient()
  const { data, error } = await supabase.from('inquiries').update({ status: 'qualified' }).eq('id', inquiryId).eq('status', 'new').select('id')
  if (error || !data?.length) finish(returnPath, 'error', databaseMessage(error?.code))
  revalidatePath('/sales')
  revalidatePath('/leads')
  finish(returnPath, 'message', 'Inquiry qualified and ready for quotation.')
}

export async function createQuotationAction(formData: FormData) {
  const returnPath = leadReturnPath(formData)
  await requireCommercialWriter(returnPath)
  const inquiryId = value(formData, 'inquiry_id')
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('create_quotation_from_inquiry', { p_inquiry_id: inquiryId })
  if (error || !data) finish(returnPath, 'error', databaseMessage(error?.code, error?.message))
  revalidatePath('/sales')
  revalidatePath('/leads')
  finish(`/sales/quotes/${String(data)}`, 'message', 'Quotation created. Check the commercial lines.')
}

export async function addQuotationLineAction(formData: FormData) {
  const quotationId = value(formData, 'quotation_id')
  const returnPath = `/sales/quotes/${quotationId}`
  await requireCommercialWriter(returnPath)
  const participantCount = positiveInteger(value(formData, 'participant_count'))
  const unitPrice = parseAmount(value(formData, 'unit_price'))
  const sessionId = optional(formData, 'session_id')
  if (!participantCount) finish(returnPath, 'error', 'Enter the participants as a whole number above zero.')
  if (unitPrice === null) finish(returnPath, 'error', 'Enter the unit price as an amount, for example 45000 or 45,000.00. The unit price cannot be negative.')
  // E-learning has no session, so Operations only sends the access data.
  const learningType = value(formData, 'learning_type')
  const deliveryIntent = learningType === 'e_learning' ? 'operations_to_assign' : value(formData, 'delivery_intent')
  if (!['existing_session', 'private_session', 'operations_to_assign'].includes(deliveryIntent)
    || (deliveryIntent === 'existing_session' && !sessionId)) {
    finish(returnPath, 'error', 'Choose how this line will be delivered and select a public session when required.')
  }
  const supabase = await createClient()
  const { error } = await supabase.from('quotation_lines').insert({
    quotation_id: quotationId,
    course_id: value(formData, 'course_id'),
    learning_type: learningType,
    participant_count: participantCount,
    unit_price: unitPrice,
    currency: value(formData, 'currency').toUpperCase() || 'PHP',
    delivery_intent: deliveryIntent,
    session_id: deliveryIntent === 'existing_session' ? sessionId : null,
  })
  if (error) finish(returnPath, 'error', databaseMessage(error.code, error.message))
  revalidatePath(returnPath)
  const { data: after } = await supabase.from('quotations').select('approval_status').eq('id', quotationId).maybeSingle()
  finish(returnPath, 'message', after?.approval_status === 'pending' ? 'Quotation line added. The price needs a Manager. See the effective discount under the lines.' : 'Quotation line added.')
}

export async function removeQuotationLineAction(formData: FormData) {
  const quotationId = value(formData, 'quotation_id')
  const returnPath = `/sales/quotes/${quotationId}`
  await requireCommercialWriter(returnPath)
  const supabase = await createClient()
  const { error } = await supabase.from('quotation_lines').delete().eq('id', value(formData, 'line_id'))
  if (error) finish(returnPath, 'error', databaseMessage(error.code))
  revalidatePath(returnPath)
  finish(returnPath, 'message', 'Draft line removed.')
}

export async function updateQuotationDiscountAction(formData: FormData) {
  const quotationId = value(formData, 'quotation_id')
  const returnPath = `/sales/quotes/${quotationId}`
  await requireCommercialWriter(returnPath)
  const discount = Number(value(formData, 'discount_percent'))
  if (!Number.isFinite(discount) || discount < 0 || discount > 100) finish(returnPath, 'error', 'Discount must be between 0 and 100 percent.')
  const supabase = await createClient()
  const { error } = await supabase.from('quotations').update({ discount_percent: discount }).eq('id', quotationId)
  if (error) finish(returnPath, 'error', databaseMessage(error.code))
  revalidatePath(returnPath)
  const { data: after } = await supabase.from('quotations').select('approval_status').eq('id', quotationId).maybeSingle()
  finish(returnPath, 'message', after?.approval_status === 'pending' ? 'Discount saved. A Manager decides this price. The net price counts against the approved list price.' : 'Discount saved.')
}

export async function updateComplimentaryReasonAction(formData: FormData) {
  const quotationId = value(formData, 'quotation_id')
  const returnPath = `/sales/quotes/${quotationId}`
  await requireCommercialWriter(returnPath)
  const reason = value(formData, 'complimentary_reason').trim()
  if (reason && (reason.length < 10 || reason.length > 500)) finish(returnPath, 'error', 'Write the reason in 10 to 500 characters.')
  const supabase = await createClient()
  const { error } = await supabase.from('quotations').update({ complimentary_reason: reason || null }).eq('id', quotationId)
  if (error) finish(returnPath, 'error', databaseMessage(error.code, error.message))
  revalidatePath(returnPath)
  finish(returnPath, 'message', reason ? 'Reason saved. The Manager sees it with the request.' : 'Reason removed.')
}

export async function transitionQuotationAction(formData: FormData) {
  const quotationId = value(formData, 'quotation_id')
  const recordPath = `/sales/quotes/${quotationId}`
  const returnPath = recordReturnPath(formData, recordPath)
  const action = value(formData, 'transition')
  // A Manager decides a net price more than 10% below the list price; every other step belongs to Sales.
  if (['approve', 'reject'].includes(action)) {
    const approver = await getCurrentProfile()
    if (!approver?.is_active || !canApproveDiscount(approver)) finish(returnPath, 'error', 'Manager approval is required.')
  } else {
    await requireCommercialWriter(returnPath)
  }
  const supabase = await createClient()
  const { data: before } = await supabase.from('quotations').select('updated_at, approval_basis').eq('id', quotationId).maybeSingle()
  const reason = optional(formData, 'reason')
  let step: { data: unknown; error: { code: string; message: string } | null }
  if (['approve', 'reject'].includes(action)) {
    // A decision counts for the price that was on the screen, never for a later one.
    const seen = value(formData, 'seen_at')
    if (isStalePrice(seen, before?.updated_at)) finish(returnPath, 'error', PRICE_CHANGED)
    step = await supabase.rpc('decide_quotation', { p_quotation_id: quotationId, p_action: action, p_seen: seen, p_reason: reason })
    // Until the database update is in place the check above stands alone.
    if (step.error?.code === 'PGRST202') step = await supabase.rpc('transition_quotation', { p_quotation_id: quotationId, p_action: action, p_reason: reason })
    if (step.data === 'review_again') finish(returnPath, 'error', 'The approved list price changed while this request waited. The page shows the new price. Review it again.')
  } else {
    step = await supabase.rpc('transition_quotation', { p_quotation_id: quotationId, p_action: action, p_reason: reason })
  }
  if (step.error) finish(returnPath, 'error', databaseMessage(step.error.code, step.error.message))
  revalidatePath('/sales')
  revalidatePath('/my-work')
  revalidatePath('/overview')
  revalidatePath(recordPath)
  if (action === 'decline') revalidatePath('/leads')
  const message = action === 'decline' ? 'Quotation recorded as declined. Its lead is closed as lost with your reason.'
    : action === 'submit' ? (step.data === 'sent' ? 'Quotation submitted. Its status is Sent.' : 'Quotation submitted. A Manager decides the price first.')
    : action === 'approve' ? (before?.approval_basis === 'complimentary' ? 'Complimentary training approved and quotation issued.' : 'Price approved and quotation issued.')
    : action === 'reject' ? 'Price rejected. Sales sees your reason.' : 'Quotation marked accepted.'
  finish(returnPath, 'message', message)
}

export async function convertQuotationAction(formData: FormData) {
  const quotationId = value(formData, 'quotation_id')
  const returnPath = recordReturnPath(formData, `/sales/quotes/${quotationId}`)
  await requireCommercialWriter(returnPath)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('convert_quotation_to_order', { p_quotation_id: quotationId })
  if (error || !data) finish(returnPath, 'error', databaseMessage(error?.code, error?.message))
  revalidatePath('/sales')
  finish(`/sales/orders/${String(data)}`, 'message', 'Order created with customer, course, quantity, price, and owner prefilled.')
}

export async function prepareOrderAction(formData: FormData) {
  const orderId = value(formData, 'order_id')
  const returnPath = `/sales/orders/${orderId}`
  await requireCommercialWriter(returnPath)
  const supabase = await createClient()
  const sends = value(formData, 'step') === 'send'
  const startDate = value(formData, 'requested_start_date')
  const notes = value(formData, 'delivery_notes')
  // No named person: the order goes to the shared Operations queue.
  const operationsTargetId = optional(formData, 'operations_target_id')
  const { data: stored } = await supabase.from('orders').select('requested_start_date, delivery_notes, operations_target_id').eq('id', orderId).maybeSingle()
  // A text field sends its line breaks as two characters.
  const changed = !stored || stored.requested_start_date !== startDate || stored.operations_target_id !== operationsTargetId
    || (stored.delivery_notes ?? '').replaceAll('\r\n', '\n').trim() !== notes.replaceAll('\r\n', '\n')
  // "Send to Operations" sends what is on the screen, so it saves the fields first.
  if (!sends || changed) {
    const { error } = await supabase.rpc('prepare_order_v2', {
      p_order_id: orderId,
      p_requested_start_date: startDate,
      p_delivery_notes: notes,
      p_operations_target_id: operationsTargetId,
    })
    if (error) finish(returnPath, 'error', databaseMessage(error.code, error.message))
    revalidatePath(returnPath)
  }
  if (!sends) finish(returnPath, 'message', 'Order preparation details saved.')
  const { error } = await supabase.rpc('transition_order', { p_order_id: orderId, p_action: 'send', p_reason: null })
  if (error) finish(returnPath, 'error', `${changed ? 'Your entries are saved. The order is not sent yet. ' : ''}${databaseMessage(error.code, error.message)}`)
  revalidatePath('/sales')
  revalidatePath('/my-work')
  finish(returnPath, 'message', 'Order sent to Operations.')
}

/** The pages that show the customer contact of a lead chain. */
function contactReturnPath(formData: FormData): string {
  const path = value(formData, 'return_to')
  return /^\/(leads|sales\/quotes|sales\/orders)\/[0-9a-f-]{36}$/.test(path) ? path : '/sales'
}

export async function setSalesContactAction(formData: FormData) {
  const returnPath = contactReturnPath(formData)
  await requireCommercialWriter(returnPath)
  const inquiryId = value(formData, 'inquiry_id')
  const contactId = value(formData, 'contact_id')
  if (!inquiryId || !contactId) finish(returnPath, 'error', 'Choose a contact.')
  const supabase = await createClient()
  let { error } = await supabase.rpc('set_sales_contact', { p_inquiry_id: inquiryId, p_contact_id: contactId })
  if (error?.code === 'PGRST202') {
    // Until the database update is in place only a lead without a quotation takes a contact.
    const { data: quoted } = await supabase.from('quotations').select('id').eq('inquiry_id', inquiryId).limit(1)
    if (quoted?.length) finish(returnPath, 'error', 'The contact of a quoted lead cannot be changed yet. Ask the administrator.')
    const { data, error: failed } = await supabase.from('inquiries').update({ contact_id: contactId }).eq('id', inquiryId).select('id')
    if (!failed && !data?.length) finish(returnPath, 'error', 'Only the Sales owner or a supervisor changes this lead.')
    error = failed
  }
  if (error) finish(returnPath, 'error', databaseMessage(error.code, error.message))
  for (const path of ['/leads', '/sales', '/my-work', returnPath]) revalidatePath(path)
  finish(returnPath, 'message', 'Contact saved.')
}

/** The next action and the follow-up date move on with every call, so both stay open to change. */
export async function updateFollowUpAction(formData: FormData) {
  const returnPath = leadReturnPath(formData)
  await requireCommercialWriter(returnPath)
  const nextAction = optional(formData, 'next_action')
  const followUpOn = optional(formData, 'follow_up_on')
  if (nextAction && (nextAction.length < 3 || nextAction.length > 300)) finish(returnPath, 'error', 'Write the next action in 3 to 300 characters.')
  if (followUpOn && !isDateKey(followUpOn)) finish(returnPath, 'error', 'Enter the follow-up date.')
  const supabase = await createClient()
  const { data, error } = await supabase.from('inquiries').update({ next_action: nextAction, follow_up_on: followUpOn })
    .eq('id', value(formData, 'inquiry_id')).not('status', 'in', '(won,lost)').select('id')
  if (error) finish(returnPath, 'error', databaseMessage(error.code, error.message))
  if (!data?.length) finish(returnPath, 'error', 'This lead is closed, or it belongs to a colleague. Nothing changed.')
  for (const path of ['/leads', '/sales', '/my-work', returnPath]) revalidatePath(path)
  finish(returnPath, 'message', 'Follow-up saved.')
}

export async function setOrderOperationsOwnerAction(formData: FormData) {
  const orderId = value(formData, 'order_id')
  const returnPath = `/sales/orders/${orderId}`
  const profile = await getCurrentProfile()
  if (!profile?.is_active) finish('/', 'error', 'Sign in is required.')
  if (!(canWriteSales(profile) || ['administrator', 'operations'].includes(profile.role))) finish(returnPath, 'error', 'Sales or Operations access is required.')
  const reason = value(formData, 'reason')
  if (reason.length < 5) finish(returnPath, 'error', 'State the reason for the change of responsibility.')
  const supabase = await createClient()
  const { error } = await supabase.rpc('set_order_operations_owner', {
    p_order_id: orderId,
    p_owner_id: optional(formData, 'owner_id'),
    p_reason: reason,
  })
  if (error) finish(returnPath, 'error', databaseMessage(error.code, error.message))
  revalidatePath('/sales')
  revalidatePath('/my-work')
  revalidatePath('/order-queue')
  revalidatePath(returnPath)
  finish(returnPath, 'message', 'Responsibility changed and recorded in the audit trail.')
}

/** Books the line of a cancelled public session on another published session. */
export async function rebookOrderLineAction(formData: FormData) {
  const recordPath = `/sales/orders/${value(formData, 'order_id')}`
  const profile = await getCurrentProfile()
  if (!profile?.is_active) finish('/', 'error', 'Sign in is required.')
  if (!['administrator', 'operations'].includes(profile.role)) finish(recordPath, 'error', 'Operations access is required.')
  const sessionId = value(formData, 'session_id')
  if (!sessionId) finish(recordPath, 'error', 'Choose a session.')

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('rebook_order_line', { p_order_line_id: value(formData, 'order_line_id'), p_session_id: sessionId })
  if (error) finish(recordPath, 'error', databaseMessage(error.code, error.message))
  for (const path of ['/sales', '/my-work', '/order-queue', '/training', recordPath, `/training/sessions/${sessionId}`]) revalidatePath(path)
  finish(recordPath, 'message', data === 'confirmed' ? 'Seats booked on the new session. Register the people there again.' : 'Line booked on the new session. The session is full, so some or all seats wait.')
}

export async function transitionOrderAction(formData: FormData) {
  const orderId = value(formData, 'order_id')
  const recordPath = `/sales/orders/${orderId}`
  const returnPath = recordReturnPath(formData, recordPath)
  const profile = await getCurrentProfile()
  if (!profile?.is_active) finish('/', 'error', 'Sign in is required.')
  const action = value(formData, 'transition')
  const salesAction = action === 'send'
  const operationsAction = ['accept', 'return', 'start', 'complete'].includes(action)
  if (salesAction && !canWriteSales(profile)) finish(returnPath, 'error', 'Sales access is required.')
  if (operationsAction && !['administrator', 'operations'].includes(profile.role)) finish(returnPath, 'error', 'Operations access is required.')
  if (action === 'cancel' && !(canWriteSales(profile) || ['administrator', 'operations'].includes(profile.role))) {
    finish(returnPath, 'error', 'Sales or Operations access is required to cancel this order.')
  }

  const supabase = await createClient()
  const { error } = await supabase.rpc('transition_order', {
    p_order_id: orderId,
    p_action: action,
    p_reason: optional(formData, 'reason'),
  })
  if (error) finish(returnPath, 'error', databaseMessage(error.code, error.message))
  revalidatePath('/sales')
  revalidatePath('/my-work')
  revalidatePath('/order-queue')
  revalidatePath(recordPath)
  const messages: Record<string, string> = {
    send: 'Order sent to Operations.',
    accept: 'Handoff accepted. Operations now owns delivery.',
    return: 'Order returned to Sales for correction.',
    start: 'Fulfillment started.',
    complete: 'Order marked completed.',
    cancel: 'Order cancelled and its public-session reservations released.',
  }
  // When the person no longer reads the order after the step, the result shows on the list, or on My Work.
  const { data: stillReadable } = await supabase.from('orders').select('id').eq('id', orderId).maybeSingle()
  finish(stillReadable ? returnPath : returnPath === recordPath ? '/my-work' : withoutOpen(returnPath), 'message', messages[action] ?? 'Order updated.')
}
