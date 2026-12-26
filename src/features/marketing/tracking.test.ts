import { describe, expect, it } from 'vitest'
import { buildTrackingUrl, utmValue } from './tracking'

describe('tracking address', () => {
  it('keeps existing parameters and the fragment', () => {
    const result = buildTrackingUrl('https://academy.example.com/course?lang=en&ref=7#dates', { utm_source: 'LinkedIn', utm_medium: 'Paid Social', utm_campaign: 'ISO 9001 Q1' })
    expect(result.url).toBe('https://academy.example.com/course?lang=en&ref=7&utm_source=linkedin&utm_medium=paid-social&utm_campaign=iso-9001-q1#dates')
  })

  it('replaces tracking parameters that are already there, so none appears twice', () => {
    const result = buildTrackingUrl('https://academy.example.com/?utm_source=old&UTM_Medium=x&a=1', { utm_source: 'email', utm_medium: 'newsletter', utm_campaign: 'jan', utm_content: 'Button A', utm_term: '' })
    expect(result.url).toBe('https://academy.example.com/?a=1&utm_source=email&utm_medium=newsletter&utm_campaign=jan&utm_content=button-a')
    expect(result.url?.match(/utm_source/g)).toHaveLength(1)
  })

  it('refuses a bad address and missing values', () => {
    expect(buildTrackingUrl('academy.example.com', { utm_source: 'a', utm_medium: 'b', utm_campaign: 'c' }).errors).toEqual(['Enter a full address that starts with https://.'])
    expect(buildTrackingUrl('http://academy.example.com', { utm_source: 'a', utm_medium: 'b', utm_campaign: 'c' }).errors).toEqual(['The address must start with https://.'])
    expect(buildTrackingUrl('https://academy.example.com', { utm_source: ' ' }).errors).toEqual(['Source is needed.', 'Medium is needed.', 'Campaign name is needed.'])
    expect(buildTrackingUrl('https://user:secret@academy.example.com', { utm_source: 'a', utm_medium: 'b', utm_campaign: 'c' }).url).toBeNull()
  })

  it('names values one way', () => {
    expect(utmValue('  Año Nuevo / Promo!! ')).toBe('ano-nuevo-promo')
  })
})
