import type { DeliveryWorkspace, Participant } from '../delivery/types'
import { displaySessionNumber } from '../delivery/rules'

export const TRAINER_NOT_AVAILABLE = 'Name not available'

/**
 * The facts of one certificate. `trainerName` is the name read for a trainer who is no longer active,
 * because the workspace lists active trainers only. Without a name the certificate still opens.
 */
export function certificateRecord(workspace: DeliveryWorkspace, participant: Participant, trainerName?: string | null) {
  const session = workspace.sessions.find((item) => item.id === participant.session_id)
  if (!session) return null
  const course = workspace.courses.find((item) => item.id === session.course_id)
  const order = workspace.orders.find((item) => item.id === session.order_id)
  // A public session belongs to no order. The person on the roster names the customer there.
  const customer = workspace.customers.find((item) => item.id === (order?.customer_id ?? participant.customer_id))
  const trainer = { name: workspace.trainers.find((item) => item.id === session.trainer_id)?.name ?? trainerName ?? TRAINER_NOT_AVAILABLE }
  if (!course || !customer) return null
  const date = (value: string) => new Intl.DateTimeFormat('en-PH', { dateStyle: 'long', timeZone: 'Asia/Manila' }).format(new Date(value))
  return {
    participant,
    session,
    course,
    customer,
    trainer,
    sessionNumber: displaySessionNumber(session.session_number),
    completedAt: date(session.ends_at),
    issuedAt: participant.certificate_issued_at ? date(participant.certificate_issued_at) : 'Not yet issued',
  }
}
