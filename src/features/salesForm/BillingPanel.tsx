import Link from 'next/link'
import { ActionForm } from '@/components/ui/ActionForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { formatMoment } from '@/features/delivery/rules'
import type { Contact, Customer } from '@/features/sales/types'
import { saveBillingAction } from './actions'
import { BillingFields } from './BillingFields'
import { CopyForFinance } from './CopyForFinance'
import { financeText, missingForFinance } from './financeText'
import { TAX_LABELS, type StoredBilling, type TaxClassification } from './types'

/**
 * The customer details for Finance and SAP. The page shows it only to people who may use them, and the
 * database returns the row to nobody else.
 */
export function BillingPanel({ customer, billing, contacts, people, salesOwner, editing = false }: {
  customer: Pick<Customer, 'id' | 'name' | 'sap_customer_number'>
  billing: StoredBilling | null
  contacts: Contact[]
  people: { id: string; full_name: string }[]
  salesOwner: string
  editing?: boolean
}) {
  const contact = contacts.find((item) => item.id === billing?.contact_id) ?? contacts.find((item) => item.customer_id === customer.id && item.is_active) ?? null
  const missing = billing ? missingForFinance(billing) : []
  const exempt = billing?.tax_classification === 'zero_rated' || billing?.tax_classification === 'vat_exempt'
  const copiedBy = people.find((person) => person.id === billing?.finance_copied_by)?.full_name
  // Finance then still holds the earlier details.
  const outdated = Boolean(billing?.finance_copied_at && new Date(billing.updated_at) > new Date(billing.finance_copied_at))
  const needed = !customer.sap_customer_number || outdated
  const editHref = `/customers/${customer.id}?edit=billing#billing-title`
  return <section className="workspace-section" aria-labelledby="billing-title">
    <div className="section-heading"><div><h2 id="billing-title">Billing details</h2><p>For Finance and the SAP customer number. Only the sales owner of this customer, the Sales Supervisor and an Administrator see this section.</p></div>
      {editing ? null : <div className="heading-actions"><Link className="button button-secondary button-small" href={editHref}>{billing ? 'Edit billing details' : 'Add billing details'}</Link></div>}</div>
    {editing ? <ActionForm name="customer-billing" action={saveBillingAction} className="workflow-form"><input type="hidden" name="customer_id" value={customer.id} />
      <BillingFields values={billing ?? {}} />
      <div className="row-actions"><SubmitButton>Save billing details</SubmitButton><Link className="button button-quiet" href={`/customers/${customer.id}`}>Cancel</Link></div>
    </ActionForm> : billing ? <>
      <dl className="detail-grid">
        <div><dt>Registered business name</dt><dd>{billing.registered_name ?? `Same as ${customer.name}`}</dd></div>
        <div><dt>TIN and branch code</dt><dd>{billing.tin ? [billing.tin, billing.branch_code].filter(Boolean).join('-') : 'Not recorded'}</dd></div>
        <div><dt>Tax classification</dt><dd>{billing.tax_classification ? TAX_LABELS[billing.tax_classification as TaxClassification] : 'Not recorded'}</dd></div>
        {exempt ? <div><dt>Agency and certificate</dt><dd>{[billing.tax_agency, billing.tax_certificate_number].filter(Boolean).join(' · ') || 'Not recorded'}</dd></div> : null}
        <div className="detail-wide"><dt>Address</dt><dd>{[billing.address, billing.city, billing.postal_code, billing.country].filter(Boolean).join(', ') || 'Not recorded'}</dd></div>
        <div><dt>Contact for Finance</dt><dd>{contact ? contact.full_name : 'Not recorded'}</dd></div>
        <div><dt>Copied for Finance</dt><dd>{billing.finance_copied_at ? `${formatMoment(billing.finance_copied_at)}${copiedBy ? ` by ${copiedBy}` : ''}` : 'Not yet'}</dd></div>
      </dl>
      {outdated ? <p className="td-warn form-spaced" role="note">The details changed after the last copy, on {formatMoment(billing.updated_at)}. Copy them again and tell Finance what changed.</p> : null}
      {needed ? <>
        {missing.length ? <p className="td-warn form-spaced" role="note">Finance still needs: {missing.join(', ')}.</p> : null}
        {exempt ? <p className="form-help form-spaced">Attach the customer’s tax certificate to your email.</p> : null}
      </> : null}
      <CopyForFinance customerId={customer.id} text={financeText({ company: customer.name, billing, contact, salesOwner })} needed={needed} />
    </> : <p className="form-help">No billing details yet. They arrive with a sales form request, or you add them here.</p>}
  </section>
}
