export interface CustomerChoice { id: string; name: string; sap: string | null; domain: string | null; label: string }

/**
 * One line per customer for a search field: the name, then the SAP number and the email
 * domain when they are on record. Two companies never share a line.
 */
export function customerChoices<Customer extends Omit<CustomerChoice, 'label'>>(customers: Customer[]): (Customer & { label: string })[] {
  return mergeChoices([], customers)
}

const choiceLine = (customer: Omit<CustomerChoice, 'label'>) => [customer.name.trim(), customer.sap ? `SAP ${customer.sap}` : null, customer.domain].filter(Boolean).join(' · ')

/** Customers whose name, SAP number or email domain holds the typed text. Everything when nothing is typed. */
export function matchCustomerChoices<Choice extends CustomerChoice>(choices: Choice[], text: string): Choice[] {
  const needle = text.trim().toLowerCase()
  if (!needle) return choices
  const exact = choices.find((item) => item.label.toLowerCase() === needle)
  if (exact) return [exact]
  const bare = needle.replace(/^.*@/, '')
  return choices.filter((item) => item.name.toLowerCase().includes(needle) || item.sap?.includes(needle) || item.domain?.toLowerCase().includes(bare) || item.label.toLowerCase().includes(needle))
}

/**
 * Adds search results to the choices a field already knows. A known company keeps its line,
 * and a new company never takes a line that is in use.
 */
export function mergeChoices<Customer extends Omit<CustomerChoice, 'label'>>(known: (Customer & { label: string })[], found: Customer[]): (Customer & { label: string })[] {
  const ids = new Set(known.map((item) => item.id))
  const labels = new Set(known.map((item) => item.label))
  const added = found.filter((item) => !ids.has(item.id)).map((customer) => {
    const base = choiceLine(customer)
    let label = base
    for (let count = 2; labels.has(label); count += 1) label = `${base} (${count})`
    labels.add(label)
    return { ...customer, label }
  })
  return added.length ? [...known, ...added] : known
}

/**
 * The customer of a line. A line put back into a field can be older than the record: a colleague
 * added or changed the SAP number in the meantime. Name and email domain together still name the company.
 */
export function chosenCustomer<Choice extends CustomerChoice>(choices: Choice[], line: string): Choice | undefined {
  const text = line.trim()
  const exact = choices.find((item) => item.label === text)
  if (exact || !text) return exact
  const parts = text.split(' · ').filter((part) => !/^SAP \S+$/.test(part))
  if (parts.length < 2) return undefined
  const same = choices.filter((item) => item.domain && choiceLine({ ...item, sap: null }) === parts.join(' · '))
  return same.length === 1 ? same[0] : undefined
}
