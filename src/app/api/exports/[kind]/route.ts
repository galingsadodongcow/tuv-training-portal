import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { displayParticipantNumber, displaySessionNumber, manilaStamp, sessionSeatSummary } from '@/features/delivery/rules'
import { toCsv } from '@/features/exports/csv'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canViewCustomers, canViewDelivery, canViewSales } from '@/lib/permissions'
import { exportCustomers, exportLeads, exportOrders, exportQuotations } from '@/features/sales/listQueries'
import { displayNumber, LEAD_CHANNELS } from '@/features/sales/rules'
import type { Profile } from '@/types/auth'

function download(csv: string, name: string) {
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'private, no-store' } })
}

/** Sales lists, with the search, filters and order of the address. Null: the kind is not a Sales list. */
async function salesExport(kind: string, query: Record<string, string>, profile: Profile): Promise<Response | null> {
  const refused = () => new Response('Not permitted.', { status: 403 })
  if (kind === 'leads') {
    if (!canViewSales(profile.role)) return refused()
    return download(toCsv(await exportLeads(query, profile), [
      { header: 'Lead', value: (row) => displayNumber('INQ', row.inquiry_number) }, { header: 'Customer', value: (row) => row.customer_name },
      { header: 'Contact', value: (row) => row.contact_name }, { header: 'Course', value: (row) => row.course_label },
      { header: 'Requirement', value: (row) => row.requirement_summary }, { header: 'Participant estimate', value: (row) => row.participant_estimate },
      { header: 'Channel', value: (row) => row.channel ? LEAD_CHANNELS[row.channel] : null }, { header: 'Sales owner', value: (row) => row.owner_name },
      { header: 'Status', value: (row) => row.status }, { header: 'Next action', value: (row) => row.next_action }, { header: 'Follow-up', value: (row) => row.follow_up_on },
      { header: 'Quotation', value: (row) => row.quotation_number === null ? null : displayNumber('Q', row.quotation_number) },
    ]), 'leads.csv')
  }
  if (kind === 'quotations') {
    if (!canViewSales(profile.role)) return refused()
    return download(toCsv(await exportQuotations(query), [
      { header: 'Quotation', value: (row) => displayNumber('Q', row.quotation_number) }, { header: 'Customer', value: (row) => row.customer_name },
      { header: 'Owner', value: (row) => row.owner_name }, { header: 'Discount percent', value: (row) => Number(row.discount_percent) },
      { header: 'Percent below list price', value: (row) => Number(row.effective_discount_percent ?? row.discount_percent) },
      { header: 'Approval', value: (row) => row.approval_status }, { header: 'Status', value: (row) => row.status },
    ]), 'quotations.csv')
  }
  if (kind === 'orders') {
    if (!canViewSales(profile.role)) return refused()
    return download(toCsv(await exportOrders(query), [
      { header: 'Order', value: (row) => displayNumber('ORD', row.order_number) }, { header: 'Customer', value: (row) => row.customer_name },
      { header: 'Sales owner', value: (row) => row.owner_name }, { header: 'Requested start', value: (row) => row.requested_start_date }, { header: 'Status', value: (row) => row.status },
    ]), 'orders.csv')
  }
  if (kind === 'customers') {
    if (!canViewCustomers(profile.role)) return refused()
    return download(toCsv(await exportCustomers(query), [
      { header: 'Customer', value: (row) => row.name }, { header: 'SAP number', value: (row) => row.sap_customer_number }, { header: 'Email domain', value: (row) => row.email_domain },
      { header: 'Industry', value: (row) => row.industry }, { header: 'Address', value: (row) => row.address }, { header: 'Active contacts', value: (row) => row.active_contacts },
      { header: 'Open leads', value: (row) => row.open_leads }, { header: 'Orders', value: (row) => row.orders }, { header: 'Stage', value: (row) => row.stage },
    ]), 'customers.csv')
  }
  return null
}

export async function GET(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return new Response('Authentication required.', { status: 401 })
  const { kind } = await params
  const sales = await salesExport(kind, Object.fromEntries(new URL(request.url).searchParams), profile)
  if (sales) return sales
  if (!canViewDelivery(profile.role)) return new Response('Not permitted.', { status: 403 })
  const workspace = await getDeliveryWorkspace()
  const requestedSession = new URL(request.url).searchParams.get('session')
  const sessions = new Map(workspace.sessions.map((item) => [item.id, item]))
  const courses = new Map(workspace.courses.map((item) => [item.id, item]))
  const customers = new Map(workspace.customers.map((item) => [item.id, item]))
  const orders = new Map(workspace.orders.map((item) => [item.id, item]))
  const trainers = new Map(workspace.trainers.map((item) => [item.id, item]))
  if (kind === 'participants') {
    const rows = requestedSession ? workspace.participants.filter((item) => item.session_id === requestedSession && sessions.has(requestedSession)) : workspace.participants
    return download(toCsv(rows, [
      { header: 'Participant number', value: (row) => displayParticipantNumber(row.participant_number) },
      { header: 'Full name', value: (row) => row.full_name }, { header: 'Email', value: (row) => row.email },
      { header: 'Phone', value: (row) => row.phone }, { header: 'Employee reference', value: (row) => row.employee_reference },
      { header: 'Session number', value: (row) => displaySessionNumber(sessions.get(row.session_id)?.session_number ?? 0) },
      { header: 'Registration status', value: (row) => row.status }, { header: 'Attendance', value: (row) => row.attendance_status },
      { header: 'Assessment', value: (row) => row.assessment_status }, { header: 'Score', value: (row) => row.assessment_score },
      { header: 'Certificate status', value: (row) => row.certificate_status }, { header: 'Certificate number', value: (row) => row.certificate_number },
    ]), requestedSession ? `session-${displaySessionNumber(sessions.get(requestedSession)?.session_number ?? 0)}-roster.csv` : 'participant-register.csv')
  }
  if (kind === 'sessions') {
    return download(toCsv(workspace.sessions, [
      { header: 'Session number', value: (row) => displaySessionNumber(row.session_number) },
      { header: 'Course', value: (row) => `${courses.get(row.course_id)?.code ?? ''} ${courses.get(row.course_id)?.title ?? ''}`.trim() },
      { header: 'Customer', value: (row) => row.order_id ? customers.get(orders.get(row.order_id)?.customer_id ?? '')?.name : row.offering_type === 'public' ? 'Public inventory' : 'Internal delivery' },
      { header: 'Trainer', value: (row) => row.trainer_id ? trainers.get(row.trainer_id)?.name : 'To be assigned' }, { header: 'Offering', value: (row) => row.offering_type },
      { header: 'Publication', value: (row) => row.publication_status }, { header: 'Go / No-Go', value: (row) => row.go_status },
      { header: 'Status', value: (row) => row.status },
      { header: 'Starts at (Manila time)', value: (row) => manilaStamp(row.starts_at) }, { header: 'Ends at (Manila time)', value: (row) => manilaStamp(row.ends_at) },
      { header: 'Minimum participants', value: (row) => row.minimum_participants }, { header: 'Capacity', value: (row) => row.capacity },
      { header: 'Confirmed seats', value: (row) => sessionSeatSummary(row, workspace.participants, workspace.reservations).occupied },
      { header: 'Waitlisted seats', value: (row) => sessionSeatSummary(row, workspace.participants, workspace.reservations).waitlisted },
      { header: 'Named participants', value: (row) => workspace.participants.filter((item) => item.session_id === row.id && !['cancelled', 'transferred'].includes(item.status)).length },
    ]), 'training-sessions.csv')
  }
  if (kind === 'certificates') {
    const rows = workspace.participants.filter((item) => ['eligible', 'issued', 'revoked'].includes(item.certificate_status)
      && !(item.certificate_status === 'eligible' && sessions.get(item.session_id)?.status === 'cancelled'))
    return download(toCsv(rows, [
      { header: 'Certificate number', value: (row) => row.certificate_number }, { header: 'Participant', value: (row) => row.full_name },
      { header: 'Session number', value: (row) => displaySessionNumber(sessions.get(row.session_id)?.session_number ?? 0) },
      { header: 'Course', value: (row) => { const course = courses.get(sessions.get(row.session_id)?.course_id ?? ''); return `${course?.code ?? ''} ${course?.title ?? ''}`.trim() } },
      { header: 'Status', value: (row) => row.certificate_status }, { header: 'Issued at (Manila time)', value: (row) => manilaStamp(row.certificate_issued_at) },
      { header: 'Compliance note', value: (row) => row.certificate_note },
    ]), 'certificate-register.csv')
  }
  return new Response('Export not found.', { status: 404 })
}
