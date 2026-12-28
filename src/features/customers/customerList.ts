import type { Contact, Customer } from '../sales/types'

/** Columns the customer directory sorts by. */
export const CUSTOMER_COLUMNS = ['customer', 'sap', 'industry', 'contacts', 'leads', 'orders', 'status', 'created'] as const
export type CustomerColumn = (typeof CUSTOMER_COLUMNS)[number]

/** "Sort by" on the directory. Newest means added to the portal last. */
export const CUSTOMER_ORDERS = [['customer.asc', 'Name, A to Z'], ['created.desc', 'Newest first'], ['created.asc', 'Oldest first'], ['leads.desc', 'Most open leads first'], ['orders.desc', 'Most orders first']] as const

/** What the directory shows for a company. Prospect and customer follow from the orders. */
export type CustomerStage = 'prospect' | 'customer' | 'archived'

export const STAGE_LABELS: Record<CustomerStage, string> = { prospect: 'Prospect', customer: 'Customer', archived: 'Archived' }

export function customerStage(customer: Pick<Customer, 'status'>, orders: number): CustomerStage {
  if (customer.status === 'archived') return 'archived'
  return orders > 0 ? 'customer' : 'prospect'
}

/** No stage asked: every company that is not archived. "all" shows archived ones too. */
export function matchesStage(stage: CustomerStage, asked: string | undefined): boolean {
  if (!asked) return stage !== 'archived'
  return asked === 'all' || stage === asked
}

/** Finds a company by its name, SAP number, email domain, industry or one of its contact people. */
export function matchesCustomerSearch(customer: Customer, contacts: Pick<Contact, 'full_name' | 'email'>[], search: string): boolean {
  const needle = search.trim().toLowerCase()
  if (!needle) return true
  return [customer.name, customer.sap_customer_number, customer.email_domain, customer.industry, ...contacts.flatMap((item) => [item.full_name, item.email])]
    .some((value) => value?.toLowerCase().includes(needle))
}

const LEGAL_WORDS = new Set(['inc', 'incorporated', 'corp', 'corporation', 'co', 'company', 'ltd', 'limited', 'llc', 'plc', 'gmbh', 'ag', 'the', 'and', 'of', 'phils', 'philippines'])

/** A company name without case, accents, punctuation and legal words: "ABC Corp." and "ABC Corporation" give "abc". */
export function nameKey(name: string): string {
  const words = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)
  const kept = words.filter((word) => !LEGAL_WORDS.has(word))
  return (kept.length ? kept : words).join(' ')
}

/** A domain as typed by a person: no case, no "@", no "www.", no address path. */
export function domainKey(domain: string | null | undefined): string {
  return (domain ?? '').trim().toLowerCase().replace(/^.*@/, '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')
}

export interface Lookalike { id: string; name: string; reason: 'name' | 'domain' | 'sap' }

/**
 * Companies that may be the same as the one about to be created: the same name once legal
 * words are dropped, a name that holds the other, the same email domain or SAP number.
 */
export function findLookalikes(candidate: { name: string; email_domain?: string | null; sap_customer_number?: string | null }, customers: Pick<Customer, 'id' | 'name' | 'email_domain' | 'sap_customer_number'>[]): Lookalike[] {
  const key = nameKey(candidate.name)
  const domain = domainKey(candidate.email_domain)
  const sap = candidate.sap_customer_number?.trim() ?? ''
  const found: Lookalike[] = []
  for (const customer of customers) {
    const other = nameKey(customer.name)
    if (sap && customer.sap_customer_number === sap) found.push({ id: customer.id, name: customer.name, reason: 'sap' })
    else if (domain && domainKey(customer.email_domain) === domain) found.push({ id: customer.id, name: customer.name, reason: 'domain' })
    else if (key.length >= 3 && other.length >= 3 && (key === other || ` ${other} `.includes(` ${key} `) || ` ${key} `.includes(` ${other} `))) found.push({ id: customer.id, name: customer.name, reason: 'name' })
  }
  return found
}
