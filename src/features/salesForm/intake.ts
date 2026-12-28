import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { currentManilaDate, formatCalendarDay, isDateKey, manilaDateKey } from '@/features/delivery/calendar'
import { findLookalikes } from '@/features/customers/customerList'
import type { OutlookEmail } from '@/features/mailbox/readOutlookFile'
import { getSimilarLeads } from '@/features/sales/listQueries'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { displayNumber } from '@/features/sales/rules'
import { LEARNING_TYPE_LABELS } from '@/features/training/types'
import { canManageLead } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'
import { tidyName } from '@/lib/text'
import type { Profile } from '@/types/auth'
import { formContent, formSummary, matchFormCourse } from './match'
import { readBilling, readNames } from './readForm'
import { billingFieldNames, type BillingDetails, type SalesFormAlert, type SalesFormPreview, type SalesFormQuestion } from './types'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PRIVATE_MAIL = /^(gmail|googlemail|yahoo|outlook|hotmail|live|icloud|aol|proton|protonmail)\./
const LONG_DATE = { day: 'numeric', month: 'short', year: 'numeric' } as const
/** Orders that still take names. */
const OPEN_ORDER = new Set(['draft', 'returned', 'pending_operations', 'with_operations', 'fulfillment'])

export const NEEDS_UPDATE = 'This is an alert of the sales form. The portal needs a database update before it reads these. Ask the Administrator.'

/** The screen that a person checks before anything is saved. */
export async function previewSalesForm(alert: SalesFormAlert, message: OutlookEmail, profile: Profile): Promise<{ message: string; form: SalesFormPreview | null }> {
  const supabase = await createClient()
  const { error: missing } = await supabase.from('sales_form_requests').select('id').limit(1)
  if (missing) return { message: ['42P01', 'PGRST205'].includes(missing.code) ? NEEDS_UPDATE : 'The sales form requests could not be read. Try again.', form: null }

  const isRegistration = alert.requestType === 'registration'
  const [workspace, owner, contacts] = await Promise.all([
    getCommercialWorkspace('courses', 'customers', 'sessions', 'orders', 'orderLines'),
    alert.repCode ? supabase.from('profiles').select('full_name').eq('sales_form_code', alert.repCode).eq('role', 'sales').eq('is_active', true).maybeSingle() : null,
    alert.contactEmail ? supabase.from('contacts').select('customer_id, full_name').eq('email', alert.contactEmail).limit(50) : null,
  ])
  const sameName = (name: string) => name.trim().toLowerCase() === alert.company.trim().toLowerCase()
  const customer = workspace.customers.find((item) => item.status === 'active' && sameName(item.name))
  const { courseId, closest } = matchFormCourse(workspace.courses, alert.trainingTitle)
  const domain = alert.contactEmail.split('@')[1] ?? ''
  const lookalikes = customer ? [] : findLookalikes({ name: alert.company, email_domain: domain && !PRIVATE_MAIL.test(domain) ? domain : null }, workspace.customers).slice(0, 5)
    .map((item) => ({ id: item.id, name: item.name, archived: workspace.customers.find((known) => known.id === item.id)?.status === 'archived' }))
  // The person possibly picks one of the companies that look the same, so their open leads come along.
  const similar = (await Promise.all((customer ? [customer] : lookalikes.filter((item) => !item.archived)).map(async ({ id }) =>
    (await getSimilarLeads(id, courseId)).slice(0, 5).map((lead) => ({ id: lead.id, customerId: id, label: `${displayNumber('INQ', lead.inquiry_number)} · ${lead.requirement_summary.slice(0, 120)}` }))))).flat()
  const courseName = new Map(workspace.courses.map((course) => [course.id, `${course.code} · ${course.title}`]))
  const today = currentManilaDate()
  const sessionDay = new Map(workspace.sessions.map((session) => [session.id, manilaDateKey(session.starts_at)]))
  const orderOf = new Map(workspace.orders.filter((order) => OPEN_ORDER.has(order.status) && canManageLead(profile, order.sales_owner_id)).map((order) => [order.id, order]))

  return {
    message: '',
    form: {
      subject: message.subject,
      receivedAt: message.sentAt,
      alert,
      owner: owner?.data?.full_name ?? null,
      customerId: customer?.id ?? null,
      lookalikes,
      similar,
      contacts: (contacts?.data ?? []).map((contact) => ({ customerId: contact.customer_id as string, name: contact.full_name as string })),
      courseId,
      closest,
      sessions: isRegistration ? workspace.sessions
        .filter((session) => session.offering_type === 'public' && session.publication_status === 'published' && ['scheduled', 'open'].includes(session.status) && manilaDateKey(session.starts_at) >= today)
        .map((session) => ({
          id: session.id, courseId: session.course_id, learningType: session.learning_type, startsOn: manilaDateKey(session.starts_at),
          label: `${formatCalendarDay(manilaDateKey(session.starts_at), LONG_DATE)} · ${displayNumber('SES', session.session_number)}`,
        })) : [],
      orderLines: isRegistration ? workspace.orderLines.flatMap((line) => {
        const order = orderOf.get(line.order_id)
        const startsOn = (line.session_id && sessionDay.get(line.session_id)) || order?.requested_start_date || ''
        return order && line.learning_type !== 'e_learning' ? [{
          id: line.id, customerId: order.customer_id, courseId: line.course_id, startsOn,
          label: `${displayNumber('ORD', order.order_number)} · ${courseName.get(line.course_id) ?? 'Course'} · ${LEARNING_TYPE_LABELS[line.learning_type]} · ${line.participant_count} ${line.participant_count === 1 ? 'seat' : 'seats'} · ${startsOn ? `starts ${formatCalendarDay(startsOn, LONG_DATE)}` : 'no date yet'}`,
        }] : []
      }) : [],
    },
  }
}

async function sha256(content: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Saves what the person checked. The file is read again, so the facts of the alert never come from the page. */
export async function saveSalesForm(alert: SalesFormAlert, message: OutlookEmail, formData: FormData): Promise<{ message: string; question?: SalesFormQuestion }> {
  const text = (key: string) => String(formData.get(key) ?? '').trim()
  const isRegistration = alert.requestType === 'registration'
  const forOrder = isRegistration && text('target') === 'order'
  const orderLineId = forOrder ? text('order_line_id') : ''
  if (isRegistration && !['new', 'order'].includes(text('target'))) return { message: 'Choose first: a new request, or names for an existing order.' }
  if (forOrder && !orderLineId) return { message: 'Choose the order that these names belong to.' }

  const customerId = text('customer_id')
  const customerName = tidyName(text('customer_name'))
  const contactName = tidyName(text('contact_name'))
  const contactTitle = tidyName(text('contact_title'))
  const contactEmail = text('contact_email').toLowerCase()
  const contactPhone = text('contact_phone')
  if (!customerId && (customerName.length < 2 || customerName.length > 160)) return { message: 'Enter a customer name between 2 and 160 characters.' }
  if (contactName.length < 2 || contactName.length > 120) return { message: 'Enter a contact name between 2 and 120 characters.' }
  if (contactTitle && (contactTitle.length < 2 || contactTitle.length > 100)) return { message: 'Enter the designation in 2 to 100 characters.' }
  if (!contactEmail && !contactPhone) return { message: 'Enter a contact email or phone number.' }
  if (contactEmail && !EMAIL.test(contactEmail)) return { message: 'Enter a valid contact email.' }
  if (contactPhone && (contactPhone.length < 7 || contactPhone.length > 40)) return { message: 'Enter a phone number between 7 and 40 characters.' }

  const course = text('course_id')
  const learningType = text('learning_type')
  const startsOn = text('starts_on')
  const preferredSchedule = text('preferred_schedule')
  const count = Number(text('participant_count'))
  if (!forOrder) {
    if (!course) return { message: 'Choose the portal course, or "Not in the catalogue".' }
    if (!['classroom', 'onsite', 'virtual'].includes(learningType)) return { message: 'Choose classroom, onsite or virtual.' }
    if (startsOn && !isDateKey(startsOn)) return { message: 'Enter the start date again.' }
    if (!isRegistration && text('participant_count') && (!Number.isInteger(count) || count < 1 || count > 999)) return { message: 'Enter the participants as a number from 1 to 999.' }
  }
  const names = isRegistration ? readNames(formData) : { people: [], problem: '' }
  if (names.problem) return { message: names.problem }
  if (forOrder && !names.people.length) return { message: 'Enter at least one participant name for the order.' }
  const { billing, problem } = readBilling(formData)
  if (problem) return { message: problem }
  const food = text('food_restrictions')
  const other = text('other_requests')
  if (food.length > 2000 || other.length > 2000) return { message: 'Shorten the food restrictions or other requests to 2,000 characters.' }

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('import_sales_form_request', {
    p_request: {
      request_type: alert.requestType, message_id: message.messageId, fingerprint: await sha256(formContent(alert)), received_at: message.sentAt,
      training_title: alert.trainingTitle || 'Not named in the form', rep_code: alert.repCode, rep_name: alert.repName.slice(0, 120), source: alert.source,
      order_line_id: orderLineId,
      customer_id: customerId, customer_name: customerName, customer_address: [billing.address, billing.city, billing.postal_code, billing.country].filter(Boolean).join(', ').slice(0, 500),
      contact_name: contactName, contact_title: contactTitle, contact_email: contactEmail, contact_phone: contactPhone,
      course_id: course === 'none' ? '' : course, learning_type: learningType, session_id: course === 'none' || !isRegistration ? '' : text('session_id'),
      // With an order the date of the form stays on record too, so Operations sees when it is another one.
      starts_on: forOrder ? alert.startsOn : startsOn, confirmed_new: text('confirmed_new') === 'yes', preferred_schedule: preferredSchedule.slice(0, 300), participant_count: isRegistration ? '' : text('participant_count'),
      summary: formSummary(alert, startsOn, preferredSchedule), food_restrictions: food, other_requests: other, billing_choice: ['keep', 'replace'].includes(text('billing_choice')) ? text('billing_choice') : '',
    },
    p_participants: names.people.map((person, index) => ({ position: index + 1, full_name: person.name, email: person.email })),
    p_billing: billing,
  })
  const saved = data as { inquiry_id: string; order_id: string | null; owner_id: string | null; billing_left: string[] } | null
  if (error || !saved) {
    if (error?.code === '23514' && error.message.startsWith('This customer already has other billing')) {
      const fields = (error.details ?? '').split(',').filter(Boolean) as (keyof BillingDetails)[]
      const stored = customerId ? (await supabase.from('customer_billing').select(fields.join(', ')).eq('customer_id', customerId).maybeSingle()).data as Partial<BillingDetails> | null : null
      return { message: 'Not saved yet. This customer has other billing details on record. Choose which ones to keep, then save again.', question: { customerId, billing: fields.map((field) => ({ field, stored: stored?.[field] ?? null })) } }
    }
    const colleague = error?.code === '23514' ? /^A colleague has an open order (for this training|of this customer): (.+)$/.exec(error.message) : null
    if (colleague) return {
      message: `Not saved yet. A colleague has an open order of this customer${colleague[1] === 'for this training' ? ' for the same training' : ''}. Answer the question above, then save again.`,
      question: { customerId, order: { courseId: course, label: colleague[2] } },
    }
    if (error?.code === '23514' && /^(This form request|This order|This company|The session|Only a registration|An e-learning|One billing field)/.test(error.message)) return { message: `${error.message}.` }
    if (error?.code === '42501') return { message: `${error.message}.` }
    if (error?.code === '23505') return { message: 'This form request is already in the portal.' }
    return { message: 'The form request could not be saved.' }
  }
  for (const path of ['/leads', '/sales', '/my-work', '/customers', '/order-queue']) revalidatePath(path)
  const left = saved.billing_left.length ? ` The form has other billing details than the record: ${billingFieldNames(saved.billing_left)}. The record stays, and the lead tells the sales owner.` : ''
  if (saved.order_id) redirect(`/sales/orders/${saved.order_id}?message=${encodeURIComponent(`${names.people.length} participant ${names.people.length === 1 ? 'name' : 'names'} saved with this order.${left}`)}`)
  redirect(`/leads/${saved.inquiry_id}?message=${encodeURIComponent(`${isRegistration ? 'Registration' : 'Proposal request'} saved. ${saved.owner_id ? 'The sales owner is set.' : 'It waits in the open queue for a sales owner.'}${left}`)}`)
}
