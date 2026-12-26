import { describe, expect, it } from 'vitest'
import { courseKind } from './sessionView'

const kind = (title: string, code = 'X', category = '') => courseKind({ code, title }, category)

describe('courseKind', () => {
  it('classes CQI IRCA courses as PersCert, by title, code or category', () => {
    expect(kind('CQI IRCA Certified ISO 9001:2026 Quality Management Systems Lead Auditor Training Course (PR381)')).toBe('perscert')
    expect(kind('PR357: ISO 45001:2018 OHSMS Lead Auditor Training Course (1899)', 'PH-C01-IRCAISO45001-ALA-VC')).toBe('perscert')
    expect(kind('PR373: ISO/IEC 27001:2022 ISMS Lead Auditor Training Course (2579)', 'PH-C07-ISO27001-LA', 'IRCA Lead Auditor')).toBe('perscert')
  })

  it('classes data protection certification courses as PersCert', () => {
    expect(kind('Data Protection Officer Personal Certification')).toBe('perscert')
    expect(kind('8-Hour Refresher Course for DPO Recertification')).toBe('perscert')
    expect(kind('DPO Certification Exam')).toBe('perscert')
    expect(kind('Data Privacy Protection Auditor (DPPA) Training and Certification')).toBe('perscert')
  })

  it('classes any course with TÜV or TUV in its name as PersCert', () => {
    expect(kind('Certified Sustainability Manager (TÜV)')).toBe('perscert')
    expect(kind('Data Protection Associate (DPA) (TUV)')).toBe('perscert')
  })

  it('classes all other courses as Professional', () => {
    expect(kind('ISO 9001:2026 Transition')).toBe('professional')
    expect(kind('Data Privacy Awareness with Privacy Impact Assessment')).toBe('professional')
    expect(kind('Certified Energy Manager (CEM)')).toBe('professional')
    expect(kind('Root Cause Analysis')).toBe('professional')
    expect(courseKind(undefined)).toBe('professional')
  })
})

describe('seminarNumber and webshopLink', () => {
  it('shows the course code as the seminar number, but no placeholder code', async () => {
    const { seminarNumber } = await import('./sessionView')
    expect(seminarNumber({ code: 'PH-C05-ISO9001-IRCALA-VC' })).toBe('PH-C05-ISO9001-IRCALA-VC')
    expect(seminarNumber({ code: 'PH-TBC-PURCHASING' })).toBeNull()
    expect(seminarNumber(undefined)).toBeNull()
  })

  it('accepts only https webshop links', async () => {
    const { webshopLink } = await import('./sessionView')
    expect(webshopLink({ webshop_url: 'https://academy.tuv.com/en_ph/product/x-1' })).toBe('https://academy.tuv.com/en_ph/product/x-1')
    expect(webshopLink({ webshop_url: 'javascript:alert(1)' })).toBeNull()
    expect(webshopLink({ webshop_url: 'http://academy.tuv.com/x' })).toBeNull()
    expect(webshopLink({ webshop_url: null })).toBeNull()
    expect(webshopLink({})).toBeNull()
  })
})
