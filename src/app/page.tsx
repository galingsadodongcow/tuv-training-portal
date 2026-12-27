import { redirect } from 'next/navigation'
import { getCurrentProfile } from '@/lib/auth/profile'
import { getStartPath } from '@/lib/auth/startPage'
import { logoutAction } from './login/actions'
import { Button } from '@/components/ui/Button'

export default async function HomePage({ searchParams }: { searchParams: Promise<{ refused?: string }> }) {
  const [profile, query] = await Promise.all([getCurrentProfile(), searchParams])
  if (!profile) redirect('/login')

  if (!profile.is_active) {
    return (
      <main className="center-page">
        <section className="message-card">
          <p className="eyebrow">Access pending</p>
          <h1>Your account is not active yet</h1>
          <p className="muted">Ask a portal administrator to review your role and activate access.</p>
          <form action={logoutAction}><Button type="submit">Sign out</Button></form>
        </section>
      </main>
    )
  }

  // A page the role does not open leads here. The start page then says so.
  const start = await getStartPath(profile)
  redirect(query.refused ? `${start}?refused=1` : start)
}
