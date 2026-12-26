import { describe, expect, it } from 'vitest'
import { customerStage, domainKey, findLookalikes, matchesCustomerSearch, matchesStage, nameKey } from './customerList'

const acme = { id: '1', name: 'Acme Manufacturing Corp.', email_domain: 'acme.example', industry: 'Manufacturing', address: null, sap_customer_number: '2004518', status: 'active' as const }
const harbor = { id: '2', name: 'Harbor Foods', email_domain: null, industry: null, address: null, sap_customer_number: null, status: 'active' as const }

describe('customer stage', () => {
  it('follows the orders and the archive', () => {
    expect(customerStage({ status: 'active' }, 0)).toBe('prospect')
    expect(customerStage({ status: 'active' }, 2)).toBe('customer')
    expect(customerStage({ status: 'archived' }, 2)).toBe('archived')
  })
  it('hides archived companies until asked', () => {
    expect(matchesStage('archived', undefined)).toBe(false)
    expect(matchesStage('prospect', undefined)).toBe(true)
    expect(matchesStage('archived', 'all')).toBe(true)
    expect(matchesStage('customer', 'prospect')).toBe(false)
  })
})

describe('customer search', () => {
  const contacts = [{ full_name: 'Maria Santos', email: 'maria@acme.example' }]
  it('finds by name, SAP number, domain, industry and contact person', () => {
    for (const text of ['acme', '2004518', 'ACME.EXAMPLE', 'manufact', 'santos', 'maria@']) expect(matchesCustomerSearch(acme, contacts, text)).toBe(true)
    expect(matchesCustomerSearch(harbor, [], 'santos')).toBe(false)
    expect(matchesCustomerSearch(harbor, [], '  ')).toBe(true)
  })
})

describe('look-alike companies', () => {
  it('drops case, punctuation and legal words from a name', () => {
    expect(nameKey('ABC Corp.')).toBe(nameKey('abc corporation'))
    expect(nameKey('Smith & Sons, Inc.')).toBe('smith sons')
    expect(nameKey('The Company')).toBe('the company')
  })
  it('reads a domain as a person types it', () => {
    expect(domainKey(' @Acme.Example ')).toBe('acme.example')
    expect(domainKey('https://www.acme.example/contact')).toBe('acme.example')
  })
  it('finds the same name, a name inside another, the same domain and the same SAP number', () => {
    expect(findLookalikes({ name: 'ACME Manufacturing Corporation' }, [acme, harbor])).toEqual([{ id: '1', name: acme.name, reason: 'name' }])
    expect(findLookalikes({ name: 'Harbor Foods Philippines Inc' }, [acme, harbor]).map((item) => item.id)).toEqual(['2'])
    expect(findLookalikes({ name: 'Harbor' }, [acme, harbor]).map((item) => item.id)).toEqual(['2'])
    expect(findLookalikes({ name: 'Other', email_domain: 'www.acme.example' }, [acme, harbor])).toEqual([{ id: '1', name: acme.name, reason: 'domain' }])
    expect(findLookalikes({ name: 'Other', sap_customer_number: '2004518' }, [acme, harbor])[0].reason).toBe('sap')
  })
  it('leaves different companies alone', () => {
    expect(findLookalikes({ name: 'Harborview Logistics' }, [acme, harbor])).toEqual([])
    expect(findLookalikes({ name: 'AB' }, [{ ...harbor, name: 'AB Inc' }])).toEqual([])
  })
})
