import { describe, expect, it } from 'vitest'
import { readBilling, readNames } from './readForm'

const form = (values: Record<string, string | string[]>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) for (const item of [value].flat()) data.append(key, item)
  return data
}

describe('billing fields', () => {
  it('splits a whole TIN, and drops agency and certificate for a VAT-registered company', () => {
    expect(readBilling(form({ billing_tin: '123-456-789-00001', billing_tax_classification: 'vat_liable', billing_tax_agency: 'PEZA', billing_tax_certificate_number: 'X' }))).toMatchObject({
      problem: '', billing: { tin: '123-456-789', branch_code: '00001', tax_classification: 'vat_liable', tax_agency: '', tax_certificate_number: '' } })
    expect(readBilling(form({ billing_tin: '123456789', billing_branch_code: '00000', billing_tax_classification: 'zero_rated', billing_tax_agency: 'PEZA' }))).toMatchObject({ problem: '', billing: { tin: '123-456-789', branch_code: '00000', tax_agency: 'PEZA' } })
  })
  it('refuses numbers that are not complete, and lets empty fields through', () => {
    expect(readBilling(form({ billing_tin: '123-456' })).problem).toContain('TIN')
    expect(readBilling(form({ billing_tin: '123-456-789-001' })).problem).toContain('TIN')
    expect(readBilling(form({ billing_tin: '123-456-789', billing_branch_code: '001' })).problem).toContain('branch code')
    expect(readBilling(form({ billing_tin: '987-654-321-00012', billing_branch_code: '00000' })).problem).toBe('The TIN ends with the branch code 00012, and the branch code field says 00000. Correct one of them.')
    expect(readBilling(form({ billing_tin: '987-654-321-00012', billing_branch_code: '00012' })).problem).toBe('')
    expect(readBilling(form({ billing_tax_classification: 'other' }))).toMatchObject({ problem: '', billing: { tax_classification: '', tin: '', branch_code: '' } })
  })
})

describe('participant rows', () => {
  it('keeps names with their emails and leaves empty rows out', () => {
    expect(readNames(form({ participant_name: ['Juan  Dela Cruz', '', 'Pedro Reyes'], participant_email: ['JUAN@sample.example', '', ''] }))).toEqual({
      problem: '', people: [{ name: 'Juan Dela Cruz', email: 'juan@sample.example' }, { name: 'Pedro Reyes', email: '' }] })
  })
  it('names the row to correct', () => {
    expect(readNames(form({ participant_name: ['Juan Dela Cruz', ''], participant_email: ['', 'x@sample.example'] })).problem).toBe('Enter the full name of participant 2.')
    expect(readNames(form({ participant_name: ['Juan Dela Cruz', '', 'Pedro Reyes'], participant_email: ['', '', 'pedro'] })).problem).toBe('Check the email of participant 3.')
    expect(readNames(form({ participant_name: ['Juan Dela Cruz'], participant_email: ['juan'] })).problem).toBe('Check the email of participant 1.')
    expect(readNames(form({ participant_name: ['Ana Cruz', 'ana cruz'], participant_email: ['', ''] })).problem).toContain('twice')
  })
})
