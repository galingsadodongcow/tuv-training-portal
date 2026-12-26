import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { AuditList } from '@/features/audit/AuditList'
import { getAuditListSetup } from '@/features/audit/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canViewAudit } from '@/lib/permissions'

export const metadata = { title: 'Audit trail' }

export default async function AuditPage() {
  const profile = await getCurrentProfile()
  if (!profile?.is_active || !canViewAudit(profile.role)) redirect('/')
  const setup = await getAuditListSetup()

  return (
    <AppShell profile={profile} active="audit">
      <div className="page-heading"><div><p className="eyebrow">Oversight</p><h1>Immutable audit trail</h1><p>Review access changes, assignments, lifecycle transitions, schedule changes, reservations, and controlled cancellations.</p></div></div>
      <section className="workspace-section" aria-labelledby="audit-events-title">
        <div className="section-heading"><div><h2 id="audit-events-title">Audit events</h2><p>Page, sort and filters are kept in the address, so an oversight view can be shared and revisited.</p></div></div>
        <AuditList profiles={setup.profiles} entities={setup.entities} />
      </section>
    </AppShell>
  )
}
