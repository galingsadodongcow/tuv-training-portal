'use client'

import { useState } from 'react'
import { TAX_AGENCIES, TAX_LABELS, type BillingDetails } from './types'

/** The billing fields, on the check screen and on the customer page. The agency and the certificate belong to a zero-rated or VAT-exempt company. */
export function BillingFields({ values }: { values: Partial<Record<keyof BillingDetails, string | null>> }) {
  const [classification, setClassification] = useState(values.tax_classification ?? '')
  const agency = values.tax_agency ?? ''
  const agencies = agency && !(TAX_AGENCIES as readonly string[]).includes(agency) ? [...TAX_AGENCIES, agency] : TAX_AGENCIES
  return <div className="field-grid field-grid-three">
    <label className="field"><span>Registered business name <small>if different</small></span><input name="billing_registered_name" defaultValue={values.registered_name ?? ''} maxLength={200} /></label>
    <label className="field"><span>TIN <small>nine digits</small></span><input name="billing_tin" defaultValue={values.tin ?? ''} maxLength={20} placeholder="123-456-789" autoComplete="off" /></label>
    <label className="field"><span>Branch code <small>five digits, head office 00000</small></span><input name="billing_branch_code" defaultValue={values.branch_code ?? ''} maxLength={5} placeholder="00000" inputMode="numeric" autoComplete="off" /></label>
    <label className="field field-wide"><span>Address</span><input name="billing_address" defaultValue={values.address ?? ''} maxLength={500} /></label>
    <label className="field"><span>City</span><input name="billing_city" defaultValue={values.city ?? ''} maxLength={120} /></label>
    <label className="field"><span>Postal code</span><input name="billing_postal_code" defaultValue={values.postal_code ?? ''} maxLength={20} /></label>
    <label className="field"><span>Country</span><input name="billing_country" defaultValue={values.country ?? ''} maxLength={80} /></label>
    <label className="field"><span>Tax classification</span><select name="billing_tax_classification" defaultValue={values.tax_classification ?? ''} onChange={(event) => setClassification(event.currentTarget.value)}>
      <option value="">Not known yet</option>{Object.entries(TAX_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
    {classification === 'zero_rated' || classification === 'vat_exempt' ? <>
      <label className="field"><span>Registering agency</span><select name="billing_tax_agency" defaultValue={agency}><option value="">Not known yet</option>{agencies.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
      <label className="field"><span>Certificate number</span><input name="billing_tax_certificate_number" defaultValue={values.tax_certificate_number ?? ''} maxLength={100} autoComplete="off" /></label>
    </> : null}
  </div>
}
