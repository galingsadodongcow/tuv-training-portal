/** What is wrong with a password change before the server is asked, or null. */
export function passwordProblem(current: string, next: string, again: string): string | null {
  if (!current || !next || !again) return 'Fill in all three password fields.'
  if (next.length < 8) return 'Use a password with at least 8 characters.'
  if (next !== again) return 'The two new passwords do not match.'
  if (next === current) return 'The new password is the same as the current one.'
  return null
}
