import type { ParticipantStatus } from '../delivery/types'

export type FormRequestType = 'proposal' | 'registration'
/** The form knows no e-learning, and it does not tell classroom and onsite apart. */
export type FormLearningType = 'classroom' | 'onsite' | 'virtual'
export type TaxClassification = 'vat_liable' | 'zero_rated' | 'vat_exempt'

export const REQUEST_LABELS: Record<FormRequestType, string> = { proposal: 'Proposal request', registration: 'Registration' }
export const TAX_LABELS: Record<TaxClassification, string> = { vat_liable: 'VAT-registered (12% VAT)', zero_rated: 'Zero-rated', vat_exempt: 'VAT-exempt' }
export const TAX_AGENCIES = ['PEZA', 'BOI', 'CEZA', 'SBMA', 'BIR', 'Other'] as const

/** What Finance needs for the SAP customer number. An empty text means not given. */
export interface BillingDetails {
  registered_name: string
  tin: string
  branch_code: string
  tax_classification: TaxClassification | ''
  tax_agency: string
  tax_certificate_number: string
  address: string
  city: string
  postal_code: string
  country: string
}

export const BILLING_LABELS: Record<keyof BillingDetails, string> = {
  registered_name: 'Registered business name', tin: 'TIN', branch_code: 'Branch code', tax_classification: 'Tax classification',
  tax_agency: 'Registering agency', tax_certificate_number: 'Certificate number', address: 'Address', city: 'City', postal_code: 'Postal code', country: 'Country',
}

/** "TIN, branch code": billing fields inside a sentence. */
export const billingFieldNames = (fields: string[]) => fields.map((field) => (BILLING_LABELS[field as keyof BillingDetails] ?? field).replace(/^(?!TIN)./, (letter) => letter.toLowerCase())).join(', ')

export interface FormParticipant { name: string; email: string }

/** The fields of one alert, as the customer sent them. An empty text means not given. */
export interface SalesFormAlert {
  requestType: FormRequestType
  company: string
  contactName: string
  contactTitle: string
  contactEmail: string
  contactPhone: string
  trainingTitle: string
  /** As written: "Face-to-Face/Onsite" or "Virtual". */
  mode: string
  /** Suggested from the mode. A person confirms it. */
  learningType: FormLearningType | ''
  startsOn: string
  preferredSchedule: string
  participantCount: number | null
  participants: FormParticipant[]
  foodRestrictions: string
  otherRequests: string
  /** The code in the form link. Empty when the link had none. */
  repCode: string
  repName: string
  /** The campaign values of the link. */
  source: string
  billing: BillingDetails
  warnings: string[]
}

export interface SalesFormPreview {
  subject: string
  receivedAt: string | null
  alert: SalesFormAlert
  /** Who gets the lead. Null: the open queue. */
  owner: string | null
  customerId: string | null
  lookalikes: { id: string; name: string; archived: boolean }[]
  /** Open leads of the matched customer, or of the companies that look the same. */
  similar: { id: string; customerId: string; label: string }[]
  /** People on record with the email of this contact. */
  contacts: { customerId: string; name: string }[]
  /** The course with the same title or code, and the ones that come closest. */
  courseId: string | null
  closest: string[]
  sessions: { id: string; courseId: string; learningType: string; startsOn: string; label: string }[]
  /** Open orders of this person that take names. */
  orderLines: { id: string; customerId: string; courseId: string; startsOn: string; label: string }[]
  question?: SalesFormQuestion
}

/** What the last save asked. It belongs to the customer of that save. */
export interface SalesFormQuestion {
  customerId: string
  /** Billing details on record that this form contradicts. The value is there for a person who may read it. */
  billing?: { field: keyof BillingDetails; stored: string | null }[]
  /** The open order of a colleague, as "ORD-00001 of Name". It belongs to the course of that save. */
  order?: { courseId: string; label: string }
}

export interface StoredFormParticipant { position: number; full_name: string; email: string | null; participant_id: string | null }

export interface StoredFormRequest {
  id: string
  request_type: FormRequestType
  inquiry_id: string
  order_line_id: string | null
  received_at: string | null
  training_title: string
  course_id: string | null
  learning_type: FormLearningType | null
  session_id: string | null
  starts_on: string | null
  preferred_schedule: string | null
  participant_count: number | null
  rep_code: string | null
  rep_name: string | null
  source: string | null
  /** The contact as the form names it, where the record says something else. */
  contact_in_form: string | null
  /** Billing fields in which the form differs and the record stayed. */
  billing_left: (keyof BillingDetails)[] | null
  created_at: string
  /** Empty when the reader may not see the names. */
  participants: StoredFormParticipant[]
  notes: { food_restrictions: string | null; other_requests: string | null } | null
  /** Where the names belong, and the state of each one there by its position. Null for a reader without the names. */
  roster: { session_id: string | null; problem: string | null; states: Record<string, FormNameState> } | null
}

/** A name whose session was cancelled waits for the next session of the order. */
export type FormNameState = ParticipantStatus | 'session_cancelled'

export function waitingNames(request: Pick<StoredFormRequest, 'participants' | 'roster'>): number {
  return request.participants.filter((person) => !person.participant_id || request.roster?.states[person.position] === 'session_cancelled').length
}

export interface StoredBilling extends Record<keyof BillingDetails, string | null> {
  customer_id: string
  contact_id: string | null
  finance_copied_at: string | null
  finance_copied_by: string | null
  updated_at: string
}
