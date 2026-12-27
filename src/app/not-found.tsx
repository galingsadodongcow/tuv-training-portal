import Link from 'next/link'
import { AppShell } from '@/components/AppShell'
import { getCurrentProfile } from '@/lib/auth/profile'

export const metadata = { title: 'Not available' }

/** For an address or a record that does not exist, and for a record this person is not allowed to read. */
export default async function NotFound() {
  const profile = await getCurrentProfile().catch(() => null)
  const text = <section className="workspace-section" aria-labelledby="not-found-title">
    <h1 id="not-found-title">This page is not available to you</h1>
    <p>The record does not exist, the address is wrong, or the record belongs to a colleague and your role does not read it. Go back with your browser, use the menu, or search for the record number.</p>
    <Link className="button" href="/">Open your start page</Link>
  </section>
  if (!profile?.is_active) return <main className="main-content" id="main-content">{text}</main>
  return <AppShell profile={profile}>{text}</AppShell>
}
