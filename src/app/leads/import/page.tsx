import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { MailboxImportForm } from '@/features/mailbox/MailboxImportForm'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canWriteSales } from '@/lib/permissions'

export const metadata = { title: 'Import from Outlook' }

export default async function MailboxImportPage() {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  if (!canWriteSales(profile)) redirect('/leads')
  const workspace = await getCommercialWorkspace('courses', 'customers')
  return <AppShell profile={profile} active="leads">
    <div className="breadcrumb"><Link href="/leads">Leads</Link><span>/</span><span>Import Outlook email</span></div>
    <div className="page-heading"><div><p className="eyebrow">Shared mailbox</p><h1>Import an Outlook email</h1><p>Upload a webshop booking confirmation, a training request, or an alert of the sales form. You check the details before the portal saves them.</p></div></div>
    <MailboxImportForm
      courses={workspace.courses.map((course) => ({ id: course.id, label: `${course.code} · ${course.title}` }))}
      customers={workspace.customers.filter((item) => item.status === 'active').map((item) => ({ id: item.id, name: item.name }))}
    />
  </AppShell>
}
