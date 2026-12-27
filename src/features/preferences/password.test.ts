import { describe, expect, it } from 'vitest'
import { passwordProblem } from './password'

describe('password change', () => {
  it('names the first problem, and accepts a complete change', () => {
    expect(passwordProblem('', 'new-password', 'new-password')).toMatch(/all three/)
    expect(passwordProblem('old-password', 'short', 'short')).toMatch(/8 characters/)
    expect(passwordProblem('old-password', 'new-password', 'other-password')).toMatch(/do not match/)
    expect(passwordProblem('old-password', 'old-password', 'old-password')).toMatch(/same/)
    expect(passwordProblem('old-password', 'new-password', 'new-password')).toBeNull()
  })
})
