import { containsFilter } from '@/lib/supabase/containsFilter'
import { createClient } from '@/lib/supabase/server'
import { isUuid } from '@/lib/uuid'
import type { CustomerChoice } from './customerChoice'

export type LookupCustomer = Omit<CustomerChoice, 'label'> & { contacts: { id: string; name: string }[] }
export interface CustomerLookup { customers: LookupCustomer[]; /** Active companies on record, also the ones that are not in this list. */ total: number }

/** Up to this many companies travel with the form. With more on record, the field asks the server while the person types. */
export const LOOKUP_IN_PAGE = 200
/** Most matches of one search. */
export const LOOKUP_MATCHES = 51

const COLUMNS = 'id, name, email_domain, sap_customer_number, contacts(id, full_name, is_active)'
interface Row { id: string; name: string; email_domain: string | null; sap_customer_number: string | null; contacts: { id: string; full_name: string; is_active: boolean }[] | null }

const toChoice = (row: Row): LookupCustomer => ({
  id: row.id, name: row.name, sap: row.sap_customer_number, domain: row.email_domain,
  contacts: (row.contacts ?? []).filter((item) => item.is_active).map((item) => ({ id: item.id, name: item.full_name })).sort((a, b) => a.name.localeCompare(b.name)),
})

/** The first companies by name, with the chosen one always among them. */
export async function getCustomerLookup(chosenId?: string): Promise<CustomerLookup> {
  const supabase = await createClient()
  const [first, chosen] = await Promise.all([
    supabase.from('customers').select(COLUMNS, { count: 'exact' }).eq('status', 'active').order('name').order('id').limit(LOOKUP_IN_PAGE),
    isUuid(chosenId) ? supabase.from('customers').select(COLUMNS).eq('status', 'active').eq('id', chosenId).maybeSingle() : null,
  ])
  if (first.error || chosen?.error) throw new Error('The customers could not be loaded.')
  const customers = (first.data as unknown as Row[]).map(toChoice)
  const picked = chosen?.data ? toChoice(chosen.data as unknown as Row) : null
  if (picked && !customers.some((item) => item.id === picked.id)) customers.push(picked)
  return { customers, total: first.count ?? customers.length }
}

/** Active companies whose name, SAP number or email domain holds the text. */
export async function searchCustomers(text: string): Promise<LookupCustomer[]> {
  const needle = text.trim().slice(0, 200)
  if (!needle) return []
  const supabase = await createClient()
  const { data, error } = await supabase.from('customers').select(COLUMNS).eq('status', 'active')
    .or(`name.ilike.${containsFilter(needle)},sap_customer_number.ilike.${containsFilter(needle)},email_domain.ilike.${containsFilter(needle.replace(/^.*@/, ''))}`)
    .order('name').order('id').limit(LOOKUP_MATCHES)
  if (error) throw new Error('The customers could not be searched.')
  return (data as unknown as Row[]).map(toChoice)
}
