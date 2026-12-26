export interface CustomerChoice { id: string; name: string; sap: string | null; domain: string | null; label: string }

/**
 * One line per customer for a search field: the name, then the SAP number and the email
 * domain when they are on record. Two companies never share a line.
 */
export function customerChoices(customers: Omit<CustomerChoice, 'label'>[]): CustomerChoice[] {
  const seen = new Map<string, number>()
  return customers.map((customer) => {
    const base = [customer.name.trim(), customer.sap ? `SAP ${customer.sap}` : null, customer.domain].filter(Boolean).join(' · ')
    const count = (seen.get(base) ?? 0) + 1
    seen.set(base, count)
    return { ...customer, label: count === 1 ? base : `${base} (${count})` }
  })
}

/** Customers whose name, SAP number or email domain holds the typed text. Everything when nothing is typed. */
export function matchCustomerChoices(choices: CustomerChoice[], text: string): CustomerChoice[] {
  const needle = text.trim().toLowerCase()
  if (!needle) return choices
  const exact = choices.find((item) => item.label.toLowerCase() === needle)
  if (exact) return [exact]
  const bare = needle.replace(/^.*@/, '')
  return choices.filter((item) => item.name.toLowerCase().includes(needle) || item.sap?.includes(needle) || item.domain?.toLowerCase().includes(bare) || item.label.toLowerCase().includes(needle))
}
