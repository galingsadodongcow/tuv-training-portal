import { TAX_LABELS, type StoredBilling, type TaxClassification } from './types'

/**
 * The text a rep sends to Finance for a new SAP customer number, with the labels of the form's own finance summary.
 * It holds customer details only. Finance gets no training details.
 */
export function financeText(facts: {
  company: string
  billing: Omit<StoredBilling, 'customer_id' | 'contact_id' | 'finance_copied_at' | 'finance_copied_by' | 'updated_at'>
  contact: { full_name: string; job_title: string | null; email: string | null; phone: string | null } | null
  salesOwner: string
}): string {
  const { billing, contact } = facts
  const lines: [string, string | null | undefined][] = [
    ['Company name', facts.company],
    ['Registered business name', billing.registered_name],
    ['TIN', billing.tin ? [billing.tin, billing.branch_code].filter(Boolean).join('-') : null],
    ['Address', billing.address],
    ['City', billing.city],
    ['Postal code', billing.postal_code],
    ['Country', billing.country],
    ['Tax classification', billing.tax_classification ? TAX_LABELS[billing.tax_classification as TaxClassification] : null],
    ['Registering agency', billing.tax_agency],
    ['Certificate number', billing.tax_certificate_number],
    ['Contact person', contact?.full_name],
    ['Designation', contact?.job_title],
    ['Email', contact?.email],
    ['Phone', contact?.phone],
    ['Sales representative', facts.salesOwner],
  ]
  return lines.filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`).join('\n')
}

/** What Finance still misses, in the words of the billing form. */
export function missingForFinance(billing: Pick<StoredBilling, 'tin' | 'branch_code' | 'address' | 'city' | 'tax_classification' | 'tax_agency' | 'tax_certificate_number'>): string[] {
  const exempt = billing.tax_classification === 'zero_rated' || billing.tax_classification === 'vat_exempt'
  return [
    !billing.tin && 'TIN', !billing.branch_code && 'branch code', !billing.address && 'address', !billing.city && 'city', !billing.tax_classification && 'tax classification',
    exempt && !billing.tax_agency && 'registering agency', exempt && !billing.tax_certificate_number && 'certificate number',
  ].filter((item): item is string => Boolean(item))
}
