import { Notice } from '@/components/ui/Notice'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { getMailboxImportKinds } from '@/features/mailbox/queries'
import { LeadList } from '@/features/sales/LeadList'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canWriteSales } from '@/lib/permissions'

export const metadata = { title: 'Leads' }

type Search = { message?: string; error?: string; q?: string; owner?: string; status?: string; sort?: string; dir?: string; page?: string }

export default async function LeadsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const [workspace, imports, params] = await Promise.all([getCommercialWorkspace(), getMailboxImportKinds(), searchParams])
  const { message, error, ...query } = params

  return <AppShell profile={profile} active="leads">
    <div className="page-heading"><div><p className="eyebrow">Leads</p><h1>Leads and webshop orders</h1><p>Everyone sees every lead and who owns it. Any sales member takes a lead that has no owner.</p></div>{canWriteSales(profile) ? <div className="heading-actions"><Link className="button" href="/sales?new=1">New inquiry</Link><Link className="button button-secondary" href="/leads/import">Import Outlook email</Link></div> : null}</div>
    <Notice message={message} error={error} />
    <section className="workspace-section" aria-labelledby="leads-title">
      <h2 id="leads-title" className="sr-only">Leads</h2>
      <LeadList path="/leads" query={query} workspace={workspace} imports={imports} profile={profile} />
    </section>
  </AppShell>
}
