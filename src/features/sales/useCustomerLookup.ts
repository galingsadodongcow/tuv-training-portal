'use client'

import { useEffect, useMemo, useState } from 'react'
import { chosenCustomer, customerChoices, matchCustomerChoices, mergeChoices } from './customerChoice'
import type { CustomerLookup, LookupCustomer } from './customerLookup'

const SHOWN = 50
const PAUSE_MS = 200

/**
 * Finds a customer from typed text. A short customer list is in the page and answers at once.
 * With a longer list the server searches, after a short pause in the typing.
 */
export function useCustomerLookup(lookup: CustomerLookup, initialId?: string) {
  const [choices, setChoices] = useState(() => customerChoices(lookup.customers))
  const initial = choices.find((item) => item.id === initialId)
  const [text, setText] = useState(initial?.label ?? '')
  const [answered, setAnswered] = useState<{ text: string; failed: boolean } | null>(null)
  const partial = lookup.total > lookup.customers.length
  const typed = text.trim()
  const chosen = chosenCustomer(choices, typed)
  const needsSearch = partial && Boolean(typed) && !chosen

  useEffect(() => {
    if (!needsSearch) return
    const stop = new AbortController()
    const timer = setTimeout(async () => {
      try {
        // A label holds the name, the SAP number and the domain. The server searches one field at a time, so it gets the name.
        const answer = await fetch(`/api/customers/lookup?q=${encodeURIComponent(typed.split(' · ')[0].replace(/ \(\d+\)$/, ''))}`, { signal: stop.signal })
        if (!answer.ok) throw new Error('refused')
        const found = await answer.json() as LookupCustomer[]
        setChoices((known) => mergeChoices(known, found))
        setAnswered({ text: typed, failed: false })
      } catch {
        if (!stop.signal.aborted) setAnswered({ text: typed, failed: true })
      }
    }, PAUSE_MS)
    return () => { clearTimeout(timer); stop.abort() }
  }, [needsSearch, typed])

  const matches = useMemo(() => chosen ? [chosen] : matchCustomerChoices(choices, text), [chosen, choices, text])
  const searching = needsSearch && answered?.text !== typed
  const hint = !lookup.total ? 'No customers yet. Create the company first.'
    : !typed ? `Type to search ${lookup.total} ${lookup.total === 1 ? 'company' : 'companies'}`
    : searching ? 'Searching'
    : needsSearch && answered?.failed ? 'The search did not answer. Change the text to try again.'
    : matches.length === 0 ? 'No company matches. Open customers to create it.'
    : matches.length > SHOWN ? `More than ${SHOWN} matches. Keep typing to narrow the list.`
    : `${matches.length} ${matches.length === 1 ? 'match' : 'matches'}. Choose one from the list.`

  return { initialText: initial?.label ?? '', chosen, matches: matches.slice(0, SHOWN), hint, setText }
}
