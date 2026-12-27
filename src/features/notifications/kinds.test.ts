import { describe, expect, it } from 'vitest'
import { countLabel, kindsForRole, preferenceFor, safeTarget } from './kinds'

describe('notifications', () => {
  it('shows a kind in the portal and sends no email until a person chooses', () => {
    expect(preferenceFor('approval', [])).toEqual({ kind: 'approval', in_app: true, email: 'off' })
    expect(preferenceFor('approval', [{ kind: 'approval', in_app: false, email: 'digest' }]).in_app).toBe(false)
  })

  it('offers each role the kinds it receives', () => {
    expect(kindsForRole('manager')).toContain('approval')
    expect(kindsForRole('sales')).not.toContain('approval')
    expect(kindsForRole('sales')).toContain('returned_order')
    expect(kindsForRole('operations')).not.toContain('returned_order')
    expect(kindsForRole('auditor')).toEqual([])
    expect(kindsForRole('manager', true)).toContain('marketing')
  })

  it('follows links inside the portal only', () => {
    expect(safeTarget('/leads/1?x=2')).toBe('/leads/1?x=2')
    for (const bad of ['https://elsewhere.example', '//elsewhere.example', '/\\elsewhere', 'javascript:alert(1)', '', null]) expect(safeTarget(bad)).toBe('/notifications')
  })

  it('keeps the count short', () => {
    expect(countLabel(7)).toBe('7')
    expect(countLabel(100)).toBe('99+')
  })
})
