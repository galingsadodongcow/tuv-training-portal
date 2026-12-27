import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { ActionForm } from '@/components/ui/ActionForm'
import { Notice } from '@/components/ui/Notice'
import { RecordSelect } from '@/components/ui/RecordSelect'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { saveStartPageAction } from '@/features/preferences/actions'
import { getCurrentProfile } from '@/lib/auth/profile'
import { getChosenStartPage } from '@/lib/auth/startPage'
import { navigationForProfile, startPath } from '@/lib/permissions'

export const metadata = { title: 'Your preferences' }

export default async function PreferencesPage({ searchParams }: { searchParams: Promise<{ message?: string; error?: string }> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const [query, chosen] = await Promise.all([searchParams, getChosenStartPage(profile.id)])
  const pages = navigationForProfile(profile)
  const usual = pages.find((item) => item.href === startPath(profile))?.label
  return (
    <AppShell profile={profile}>
      <div className="page-heading"><div><p className="eyebrow">Your account</p><h1>Your preferences</h1><p>These settings change your own view only.</p></div></div>
      <Notice message={query.message} error={query.error} />
      <section className="workspace-section" aria-labelledby="start-title">
        <div className="section-heading"><div><h2 id="start-title">Start page</h2><p>The page that opens after you sign in and when you click the TÜV Rheinland name. The menu keeps every other page.</p></div></div>
        <ActionForm name="start-page" action={saveStartPageAction} className="workflow-form" aria-label="Start page">
          <label className="field"><span>Open first</span><RecordSelect name="start_page" defaultValue={pages.some((item) => item.href === chosen) ? chosen as string : ''}>
            <option value="">Usual page ({usual})</option>
            {pages.map((item) => <option key={item.href} value={item.href}>{item.label}</option>)}
          </RecordSelect></label>
          <SubmitButton>Save start page</SubmitButton>
        </ActionForm>
      </section>
      <section className="workspace-section" aria-labelledby="absence-title">
        <div className="section-heading"><div><h2 id="absence-title">Absence and cover</h2><p>Name the colleague who takes over while you are away.</p></div><Link className="button button-secondary" href="/absence">Plan an absence</Link></div>
      </section>
    </AppShell>
  )
}
