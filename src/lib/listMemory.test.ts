import { describe, expect, it } from 'vitest'
import { listAddress, rememberedHref } from './listMemory'

describe('listAddress', () => {
  it('keeps filters and page, and drops the result of a save', () => {
    expect(listAddress('/leads', 'status=new&page=2&message=Saved')).toBe('/leads?status=new&page=2')
    expect(listAddress('/leads', 'error=No')).toBe('/leads')
  })
})

describe('rememberedHref', () => {
  it('returns the list as it was left', () => {
    expect(rememberedHref('/leads', { '/leads': '/leads?status=new' })).toBe('/leads?status=new')
    expect(rememberedHref('/sales?tab=orders', { '/sales': '/sales?tab=orders&q=acme' })).toBe('/sales?tab=orders&q=acme')
  })
  it('does not lead to another tab or another page', () => {
    expect(rememberedHref('/sales?tab=orders', { '/sales': '/sales?tab=quotations&q=acme' })).toBe('/sales?tab=orders')
    expect(rememberedHref('/sales', { '/sales': '/sales?tab=orders' })).toBe('/sales')
    expect(rememberedHref('/leads', { '/leads': 'https://elsewhere.example/leads?x=1' })).toBe('/leads')
    expect(rememberedHref('/leads', {})).toBe('/leads')
  })
})
