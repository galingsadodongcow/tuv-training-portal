import { TAX_LABELS, type BillingDetails, type FormParticipant, type TaxClassification } from './types'
import { readTin } from './parseAlert'

const text = (formData: FormData, key: string) => String(formData.get(key) ?? '').trim()

/** The billing fields of a form. A problem names the field and its rule. */
export function readBilling(formData: FormData): { billing: BillingDetails; problem: string } {
  const field = (key: string) => text(formData, `billing_${key}`)
  const classification = field('tax_classification')
  const known = Object.hasOwn(TAX_LABELS, classification) ? classification as TaxClassification : ''
  const { tin } = readTin(field('tin'))
  // The TIN field also takes the whole number with its branch code at the end. Then both fields have to agree.
  const branch = readTin(field('tin'), field('branch_code')).branch_code
  const pasted = readTin(field('tin')).branch_code
  const billing: BillingDetails = {
    registered_name: field('registered_name').replace(/\s+/g, ' '), tin, branch_code: branch, tax_classification: known,
    tax_agency: known === 'vat_liable' ? '' : field('tax_agency'), tax_certificate_number: known === 'vat_liable' ? '' : field('tax_certificate_number'),
    address: field('address'), city: field('city'), postal_code: field('postal_code'), country: field('country'),
  }
  const digits = field('tin').replace(/\D/g, '').length
  const problem = field('tin') && !tin || (digits > 9 && digits !== 14) ? 'Enter the TIN as nine digits, for example 123-456-789.'
    : field('branch_code') && !branch ? 'Enter the branch code as five digits, for example 00000.'
      : pasted && branch !== pasted ? `The TIN ends with the branch code ${pasted}, and the branch code field says ${branch}. Correct one of them.`
        : billing.registered_name && (billing.registered_name.length < 2 || billing.registered_name.length > 200) ? 'Enter the registered business name in 2 to 200 characters.'
          : billing.address.length > 500 || billing.city.length > 120 || billing.postal_code.length > 20 || billing.country.length > 80 || billing.tax_agency.length > 60 || billing.tax_certificate_number.length > 100 ? 'One billing field is too long.'
            : ''
  return { billing, problem }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The participant rows of the check screen. An empty row is left out. */
export function readNames(formData: FormData): { people: FormParticipant[]; problem: string } {
  const emails = formData.getAll('participant_email').map((item) => String(item).trim().toLowerCase())
  // A message names the row as the table numbers it, and an empty row counts there.
  const filled = formData.getAll('participant_name').map((item, index) => ({ row: index + 1, name: String(item).replace(/\s+/g, ' ').trim(), email: emails[index] ?? '' })).filter((person) => person.name || person.email)
  const people = filled.map(({ name, email }) => ({ name, email }))
  const wrongName = filled.find((person) => person.name.length < 2 || person.name.length > 160)
  const wrongEmail = filled.find((person) => person.email && !EMAIL.test(person.email))
  const seen = new Set<string>()
  const twice = people.find((person) => { const key = `${person.name.toLowerCase()}|${person.email}`; const known = seen.has(key); seen.add(key); return known })
  return {
    people,
    problem: wrongName ? `Enter the full name of participant ${wrongName.row}.` : wrongEmail ? `Check the email of participant ${wrongEmail.row}.`
      : twice ? `${twice.name} is on the list twice. Remove one row.` : people.length > 999 ? 'The list holds more than 999 names.' : '',
  }
}
