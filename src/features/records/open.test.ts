import { describe, expect, it } from 'vitest'
import { listReturnPath, openFromHref, parseOpen, recordHref, withoutOpen } from './open'

const ID = '5a3b1e00-8d99-43a2-84db-817c640547b9'

describe('the record named in the address', () => {
  it('reads the four kinds and nothing else', () => {
    expect(parseOpen(`lead:${ID}`)).toEqual({ kind: 'lead', id: ID })
    expect(parseOpen(`customer:${ID.toUpperCase()}`)).toEqual({ kind: 'customer', id: ID })
    for (const wrong of [null, '', 'lead', `session:${ID}`, 'lead:7', `lead:${ID}:x`, `lead:${ID}/../x`, `toString:${ID}`]) expect(parseOpen(wrong)).toBeNull()
  })

  it('goes from the full page to the panel and back', () => {
    for (const kind of ['lead', 'quote', 'order', 'customer'] as const) expect(openFromHref(recordHref({ kind, id: ID }))).toBe(`${kind}:${ID}`)
    // A tab, a form or another page is not in the panel.
    for (const href of [`/customers/${ID}?tab=contacts`, '/customers?new=1', '/leads/import', `/rfq/${ID}`, `/training/sessions/${ID}`]) expect(openFromHref(href)).toBeNull()
  })
})

describe('where a save in the panel returns to', () => {
  it('keeps the list, its filters and the open record', () => {
    expect(listReturnPath(`/leads?q=acme&page=2&open=lead:${ID}`)).toBe(`/leads?q=acme&page=2&open=lead%3A${ID}`)
    expect(listReturnPath('/my-work')).toBe('/my-work')
  })

  it('drops messages, unknown values and records that are none', () => {
    expect(listReturnPath('/leads?message=Saved&error=No&next=//evil.example&open=lead:1')).toBe('/leads')
    expect(listReturnPath(`/leads?q=${'x'.repeat(121)}`)).toBe('/leads')
  })

  it('accepts the known lists only', () => {
    for (const raw of ['https://evil.example/leads', '//evil.example', '/administration', '/leads/../administration', 'leads', '', 'toString', '__proto__']) expect(listReturnPath(raw)).toBeNull()
  })

  it('closes the panel and keeps the rest', () => {
    expect(withoutOpen(`/sales?tab=orders&open=order:${ID}`)).toBe('/sales?tab=orders')
    expect(withoutOpen(`/leads?open=lead:${ID}`)).toBe('/leads')
  })
})
