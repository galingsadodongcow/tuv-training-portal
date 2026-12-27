import { describe, expect, it } from 'vitest'
import { parseParticipantCsv } from './participantCsv'

describe('participant CSV import', () => {
  it('supports quoted fields and the documented optional columns', () => {
    const result = parseParticipantCsv('full_name,email,phone,employee_reference\r\n"Santos, Alex",alex@example.com,09170000000,EMP-1')
    expect(result.fileErrors).toEqual([])
    expect(result.rows[0]).toMatchObject({ full_name: 'Santos, Alex', email: 'alex@example.com', employee_reference: 'EMP-1', errors: [] })
  })

  it('rejects missing required headers and detects duplicates', () => {
    expect(parseParticipantCsv('email\na@example.com').fileErrors[0]).toContain('full_name')
    const result = parseParticipantCsv('full_name,email\nAlex,a@example.com\nJamie,a@example.com')
    expect(result.rows[1].errors).toContain('Duplicate email in this CSV.')
  })

  it('does not interpret spreadsheet-like participant values', () => {
    const result = parseParticipantCsv('full_name,employee_reference\nAlex,=A1')
    expect(result.rows[0].employee_reference).toBe('=A1')
  })

  it('reads semicolons and cells copied from Excel', () => {
    for (const mark of [';', '\t']) {
      const result = parseParticipantCsv(['full_name', 'email'].join(mark) + '\r\n' + ['Dela Cruz, Juan', 'juan@example.com'].join(mark))
      expect(result.fileErrors).toEqual([])
      expect(result.rows[0]).toMatchObject({ full_name: 'Dela Cruz, Juan', email: 'juan@example.com', errors: [] })
    }
  })

  it('refuses a file whose letters were not readable, so no damaged name reaches a certificate', () => {
    const windows = new TextDecoder().decode(new Uint8Array([...new TextEncoder().encode('full_name\nPe'), 0xf1, ...new TextEncoder().encode('a, Ana')]))
    expect(parseParticipantCsv(windows).fileErrors[0]).toContain('CSV UTF-8')
    expect(parseParticipantCsv('full_name\n"Peña, Ana"').rows[0]).toMatchObject({ full_name: 'Peña, Ana', errors: [] })
  })

  it('flags a comma in a name without quotes instead of dropping the rest', () => {
    expect(parseParticipantCsv('full_name\nDela Cruz, Juan').rows[0].errors[0]).toContain('more values than columns')
    expect(parseParticipantCsv('full_name,email\nJuan,juan@example.com,,').rows[0].errors).toEqual([])
  })

  it('names the line in the file, also after blank lines and line breaks in quotes', () => {
    const result = parseParticipantCsv('full_name,email\n\n"Ana\nReyes",ana@example.com\nB,x')
    expect(result.rows.map((row) => row.line)).toEqual([3, 5])
    expect(result.rows[1].errors).toHaveLength(2)
  })

  it('refuses an open quote, a repeated column, a header without rows and a phone the database refuses', () => {
    expect(parseParticipantCsv('full_name\n"Ana').fileErrors[0]).toContain('not closed')
    expect(parseParticipantCsv('full_name,full_name\nAna,Ben').fileErrors[0]).toContain('twice')
    expect(parseParticipantCsv('full_name,email\n').fileErrors[0]).toContain('no participants')
    expect(parseParticipantCsv('full_name,phone\nAna,0917').rows[0].errors).toEqual(['Phone must be 5–40 characters.'])
  })
})
