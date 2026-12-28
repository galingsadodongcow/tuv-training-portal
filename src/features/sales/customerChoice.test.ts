import { describe, expect, it } from 'vitest'
import { containsFilter } from '../../lib/supabase/containsFilter'
import { chosenCustomer, customerChoices, matchCustomerChoices, mergeChoices } from './customerChoice'

const customers = [
  { id: '1', name: 'Harbor Foods', sap: '1234567', domain: 'harbor.example' },
  { id: '2', name: 'Harbor Foods', sap: null, domain: null },
  { id: '3', name: 'Harbor Foods', sap: null, domain: null },
  { id: '4', name: 'Bayan Bank', sap: null, domain: 'bayan.example' },
]

describe('customer choices for a new inquiry', () => {
  it('gives every company its own line, also when names repeat', () => {
    const labels = customerChoices(customers).map((item) => item.label)
    expect(labels).toEqual(['Harbor Foods · SAP 1234567 · harbor.example', 'Harbor Foods', 'Harbor Foods (2)', 'Bayan Bank · bayan.example'])
    expect(new Set(labels).size).toBe(labels.length)
  })

  it('finds a company by name, SAP number, email domain or a full email address', () => {
    const choices = customerChoices(customers)
    const ids = (text: string) => matchCustomerChoices(choices, text).map((item) => item.id)
    expect(ids('harbor')).toEqual(['1', '2', '3'])
    expect(ids('12345')).toEqual(['1'])
    expect(ids('bayan.example')).toEqual(['4'])
    expect(ids('someone@bayan.example')).toEqual(['4'])
    expect(ids('')).toEqual(['1', '2', '3', '4'])
    expect(ids('nothing like this')).toEqual([])
  })

  it('narrows to one company once its full line is chosen', () => {
    const choices = customerChoices(customers)
    expect(matchCustomerChoices(choices, 'Harbor Foods').map((item) => item.id)).toEqual(['2'])
    expect(matchCustomerChoices(choices, 'Harbor Foods (2)').map((item) => item.id)).toEqual(['3'])
  })

  it('adds search results without a second line for one company or one line for two', () => {
    const known = customerChoices(customers)
    const merged = mergeChoices(known, [customers[3], { id: '5', name: 'Harbor Foods', sap: null, domain: null }, { id: '6', name: 'Cedar Mills', sap: null, domain: null }])
    expect(merged.slice(0, 4)).toEqual(known)
    expect(merged.slice(4).map((item) => [item.id, item.label])).toEqual([['5', 'Harbor Foods (3)'], ['6', 'Cedar Mills']])
    expect(mergeChoices(known, [customers[0]])).toBe(known)
  })

  it('reads wildcards and quotes in a search as plain characters', () => {
    expect(containsFilter('100% "A,B"')).toBe(String.raw`"%100\\% \"A,B\"%"`)
    expect(containsFilter('a_b')).toBe(String.raw`"%a\\_b%"`)
  })

  it('keeps the company of a line when a colleague records or changes its SAP number', () => {
    const now = customerChoices([
      { id: 'a', name: 'Harbor Foods', sap: '7700103', domain: 'harbor.test' },
      { id: 'b', name: 'Harbor Foods', sap: null, domain: null },
      { id: 'c', name: 'Twin', sap: '1', domain: 'twin.test' },
      { id: 'd', name: 'Twin', sap: '2', domain: 'twin.test' },
    ])
    expect(chosenCustomer(now, 'Harbor Foods · harbor.test')?.id).toBe('a')
    expect(chosenCustomer(now, 'Harbor Foods · SAP 55 · harbor.test')?.id).toBe('a')
    expect(chosenCustomer(now, ' Harbor Foods ')?.id).toBe('b')
    expect(chosenCustomer(now, 'Twin · twin.test')).toBeUndefined()
    expect(chosenCustomer(now, 'Harbor')).toBeUndefined()
    expect(chosenCustomer(now, '')).toBeUndefined()
  })
})
