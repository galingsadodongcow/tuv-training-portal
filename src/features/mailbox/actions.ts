'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { getSimilarLeads } from '@/features/sales/listQueries'
import { findLookalikes } from '@/features/customers/customerList'
import { displayNumber } from '@/features/sales/rules'
import { getCurrentProfile } from '@/lib/auth/profile'
import { previewSalesForm, saveSalesForm } from '@/features/salesForm/intake'
import { parseSalesFormAlert } from '@/features/salesForm/parseAlert'
import { canWriteSales } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'
import { tidyName } from '@/lib/text'
import { matchCourse, matchSession, requirementSummary } from './match'
import { parseWebshopEmail } from './parseWebshopEmail'
import { readOutlookFile } from './readOutlookFile'
import type { MailboxImportState, MailboxPreview } from './types'

/** Private mailboxes say nothing about the company. */
const PRIVATE_MAIL = /^(gmail|googlemail|yahoo|outlook|hotmail|live|icloud|aol|proton|protonmail)\./

function companyDomain(address: string): string | null {
  const domain = address.split('@')[1]?.toLowerCase() ?? ''
  return domain && !PRIVATE_MAIL.test(domain) ? domain : null
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function mailboxImportAction(state: MailboxImportState, formData: FormData): Promise<MailboxImportState> {
  return { ...await readOrSave(state, formData), reading: String(formData.get('reading') ?? '') }
}

async function readOrSave(state: MailboxImportState, formData: FormData): Promise<Omit<MailboxImportState, 'reading'>> {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canWriteSales(profile)) return { message: 'Sales access is required to import emails.', preview: null }

  const file = formData.get('file')
  if (!(file instanceof File) || !file.size) return { message: 'Choose an Outlook message file (.msg).', preview: null }

  let message
  let email
  let alert
  try {
    message = readOutlookFile(await file.arrayBuffer())
    alert = parseSalesFormAlert(message)
    if (!alert) email = parseWebshopEmail(message)
  } catch (error) {
    // The readers throw plain errors with a text for the person. Anything else is a fault inside a reader.
    return { message: error instanceof Error && error.name === 'Error' ? error.message : 'The Outlook file could not be read.', preview: null }
  }
  if (alert) {
    if (formData.get('intent') !== 'commit') return { ...await previewSalesForm(alert, message, profile), preview: null }
    const { message: reason, question } = await saveSalesForm(alert, message, formData)
    // A question stays while the person answers the next one, as long as both concern the same customer. The check screen
    // shows the one about an order only with the course that it was asked for.
    const asked = state.form?.question?.customerId === String(formData.get('customer_id') ?? '') ? state.form.question : undefined
    return { message: reason, preview: null, form: state.form ? { ...state.form, question: question ? { ...asked, ...question } : asked } : null }
  }
  if (!email) return { message: 'The Outlook file could not be read.', preview: null }
  if (email.kind === 'order' && (!email.bookingNumber || !email.lines.length)) {
    return { message: 'This booking email has no booking number or no courses.', preview: null }
  }

  if (formData.get('intent') !== 'commit') {
    const workspace = await getCommercialWorkspace('courses', 'customers', 'sessions')
    const customerName = email.kind === 'order' ? email.addressLines[0] ?? '' : email.company
    const customer = workspace.customers.find((item) => item.status === 'active' && item.name.trim().toLowerCase() === customerName.trim().toLowerCase())
    const session = (courseId: string | undefined, line: Parameters<typeof matchSession>[2]) => {
      const match = courseId ? matchSession(workspace.sessions, courseId, line) : undefined
      return match ? displayNumber('SES', match.session_number) : null
    }
    const courses = email.kind === 'order'
      ? email.lines.map((line) => {
        const course = matchCourse(workspace.courses, line.courseCode, line.title)
        return { title: line.title, courseId: course?.id ?? null, session: session(course?.id, line) }
      })
      : [{ title: email.courseTitle, courseId: matchCourse(workspace.courses, '', email.courseTitle)?.id ?? null, session: null }]
    // One course narrows the search. An order with several courses compares with every open lead.
    const similar = customer ? await getSimilarLeads(customer.id, courses.length === 1 ? courses[0].courseId : null) : []
    const preview: MailboxPreview = {
      subject: message.subject,
      receivedAt: message.sentAt,
      email,
      customerId: customer?.id ?? null,
      customerName,
      lookalikes: customer ? [] : findLookalikes({ name: customerName, email_domain: companyDomain(email.kind === 'order' ? email.contactEmail : email.email) }, workspace.customers).slice(0, 5)
        .map((item) => ({ id: item.id, name: item.name, archived: workspace.customers.find((known) => known.id === item.id)?.status === 'archived' })),
      address: email.kind === 'order'
        ? email.addressLines.slice(1).join(', ')
        : [email.street, email.zipCode, email.city, email.country].filter(Boolean).join(', '),
      contactName: email.kind === 'order' ? email.contactName : `${email.firstName} ${email.lastName}`.trim(),
      contactEmail: email.kind === 'order' ? email.contactEmail : email.email,
      contactPhone: email.kind === 'order' ? email.contactPhone : email.phone,
      courses,
      similar: similar.slice(0, 5).map((lead) => ({ id: lead.id, label: `${displayNumber('INQ', lead.inquiry_number)} · ${lead.requirement_summary.slice(0, 120)}` })),
    }
    return { message: '', preview }
  }

  const text = (key: string) => String(formData.get(key) ?? '').trim()
  const problem = (reason: string): Omit<MailboxImportState, 'reading'> => ({ message: reason, preview: state.preview })
  const customerId = text('customer_id') || null
  const customerName = tidyName(text('customer_name'))
  const address = text('customer_address')
  const contactName = tidyName(text('contact_name'))
  const contactEmail = text('contact_email').toLowerCase()
  const contactPhone = text('contact_phone')
  if (!customerId && (customerName.length < 2 || customerName.length > 160)) return problem('Enter a customer name between 2 and 160 characters.')
  if (!customerId && address && (address.length < 3 || address.length > 500)) return problem('Enter an address between 3 and 500 characters.')
  if (contactName.length < 2 || contactName.length > 120) return problem('Enter a contact name between 2 and 120 characters.')
  if (!contactEmail && !contactPhone) return problem('Enter a contact email or phone number.')
  if (contactEmail && !EMAIL.test(contactEmail)) return problem('Enter a valid contact email.')
  if (contactPhone && (contactPhone.length < 7 || contactPhone.length > 40)) return problem('Enter a phone number between 7 and 40 characters.')

  const courseIds = formData.getAll('course_id').map((id) => String(id) || null)
  const details = email.kind === 'order'
    ? { ...email, lines: email.lines.map(({ participants, ...line }, index) => ({ ...line, participantCount: line.participantCount ?? participants.length, courseId: courseIds[index] ?? null })) }
    : email
  const participants = email.kind === 'order'
    ? email.lines.flatMap((line, lineIndex) => line.participants.map((item, index) => ({ line_number: lineIndex + 1, position: index + 1, full_name: item.name, email: item.email, remark: item.remark })))
    : []

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('import_mailbox_email', {
    p_kind: email.kind,
    p_message_id: message.messageId ?? '',
    p_booking_number: email.kind === 'order' ? email.bookingNumber : '',
    p_received_at: message.sentAt,
    p_customer_id: customerId,
    p_customer_name: customerName,
    p_customer_address: address,
    p_contact_name: contactName,
    p_contact_email: contactEmail,
    p_contact_phone: contactPhone,
    p_course_id: courseIds.length === 1 ? courseIds[0] : null,
    p_requirement_summary: requirementSummary(email),
    p_participant_estimate: email.kind === 'enquiry' ? email.participantCount : details.kind === 'order' && details.lines.length === 1 ? details.lines[0].participantCount || null : null,
    p_details: details,
    p_participants: participants,
  })
  if (error || !data) {
    if (error?.code === '23514' && error.message.startsWith('This email')) return problem(`${error.message}.`)
    if (error?.code === '23505') return problem('This email is already in the portal.')
    return problem('The email could not be saved.')
  }
  revalidatePath('/leads')
  revalidatePath('/sales')
  revalidatePath('/my-work')
  revalidatePath('/customers')
  redirect(`/leads/${String(data)}?message=${encodeURIComponent(email.kind === 'order' ? 'Webshop order saved.' : 'Online enquiry saved.')}`)
}
