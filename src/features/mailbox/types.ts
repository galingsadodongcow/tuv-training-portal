import type { SalesFormPreview } from '@/features/salesForm/types'
import type { WebshopEnquiry, WebshopOrder, WebshopOrderLine, WebshopParticipant } from './parseWebshopEmail'

export type StoredOrderLine = Omit<WebshopOrderLine, 'participants'> & { courseId: string | null }
export type StoredOrder = Omit<WebshopOrder, 'lines'> & { lines: StoredOrderLine[] }

export interface MailboxImport {
  id: string
  inquiry_id: string
  received_at: string | null
  details: StoredOrder | WebshopEnquiry
  /** Participants by course line. Empty when the reader may not see their contact details. */
  participants: Record<number, WebshopParticipant[]>
}

export interface MailboxPreview {
  subject: string
  receivedAt: string | null
  email: WebshopOrder | WebshopEnquiry
  customerId: string | null
  customerName: string
  /** Companies with a similar name or the same email domain. Empty when the customer is matched. */
  lookalikes: { id: string; name: string; archived: boolean }[]
  address: string
  contactName: string
  contactEmail: string
  contactPhone: string
  /** One entry per course named in the email. */
  courses: { title: string; courseId: string | null; session: string | null }[]
  /** Open leads of the matched customer from the last 30 days that this email possibly repeats. */
  similar: { id: string; label: string }[]
}

export interface MailboxImportState {
  message: string
  preview: MailboxPreview | null
  /** Set when the file is an alert of the sales form. */
  form?: SalesFormPreview | null
  /** The save did not reach the portal because the sign-in has ended. */
  signedOut?: boolean
  /** The mark of the read or save this answers, sent by the page. */
  reading: string
}
