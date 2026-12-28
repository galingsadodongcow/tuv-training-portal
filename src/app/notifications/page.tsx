import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { ActionForm } from '@/components/ui/ActionForm'
import { EmptyState } from '@/components/ui/EmptyState'
import { Notice } from '@/components/ui/Notice'
import { RecordSelect } from '@/components/ui/RecordSelect'
import { SortedList, SortTable } from '@/components/ui/SortTable'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { markAllReadAction, prepareDigestAction, savePreferencesAction } from '@/features/notifications/actions'
import { EMAIL_MODES, kindsForRole, NOTIFICATION_KINDS, preferenceFor } from '@/features/notifications/kinds'
import { getNotificationChoices, getNotifications, getUnreadCount, NOTIFICATION_LIMIT } from '@/features/notifications/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { hasActionQueue } from '@/lib/permissions'

export const metadata = { title: 'Notifications' }

// The same day format as the text of the notifications, such as 29 Dec 2026.
const moment = (value: string) => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Manila' }).format(new Date(value))
const VIEWS = { unread: 'Unread', all: 'All', settings: 'Settings' } as const

const ORDERS = [['when.desc', 'Newest first'], ['when.asc', 'Oldest first']] as const

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ tab?: string; message?: string; error?: string }> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) redirect('/')
  const query = await searchParams
  const tab = query.tab === 'all' || query.tab === 'settings' ? query.tab : 'unread'
  // Work out the dates of today first, so that the list holds them.
  if (tab !== 'settings') await getUnreadCount()
  const items = tab === 'settings' ? [] : await getNotifications(tab === 'all')
  const choices = tab === 'settings' ? await getNotificationChoices() : null
  const waiting = items === null || (tab === 'settings' && choices === null)
  const kinds = kindsForRole(profile.role, profile.is_marketing === true)

  return (
    <AppShell profile={profile}>
      <div className="page-heading"><div><h1>Notifications</h1><p>What changed for you. Each line opens its record.{hasActionQueue(profile.role) ? ' My Work holds the full list of open work.' : null}</p></div></div>
      <Notice message={query.message} error={query.error} />
      <nav className="tabs" aria-label="Notification views">
        {(Object.keys(VIEWS) as (keyof typeof VIEWS)[]).map((key) => <Link key={key} href={key === 'unread' ? '/notifications' : `/notifications?tab=${key}`} className={key === tab ? 'tab tab-active' : 'tab'} aria-current={key === tab ? 'page' : undefined}>{VIEWS[key]}</Link>)}
      </nav>
      {waiting ? <div className="alert" role="status">Notifications wait for a database update.</div> : tab === 'settings' ? (
        <>
          <section className="workspace-section" aria-labelledby="choices-title">
            <div className="section-heading"><div><h2 id="choices-title">What you receive</h2><p>Email is switched off for the whole portal. A choice for email is stored and takes effect only after the administrator approves a mail provider.</p></div></div>
            {kinds.length === 0 ? <EmptyState>Your role receives no notifications.</EmptyState> : (
              <ActionForm name="notification-choices" action={savePreferencesAction} aria-label="Notification choices">
                <div className="table-wrap"><table className="stack-table" aria-label="Notification choices">
                  <thead><tr><th scope="col">Kind</th><th scope="col">In the portal</th><th scope="col">Email <small>not sent yet</small></th></tr></thead>
                  <tbody>{kinds.map((kind) => {
                    const chosen = preferenceFor(kind, choices?.preferences ?? [])
                    const { label, detail } = NOTIFICATION_KINDS[kind]
                    return <tr key={kind}>
                      <td data-label="Kind"><span className="cell-title">{label}</span><span className="cell-subtitle">{detail}</span></td>
                      <td data-label="In the portal"><label className="check-field"><input type="checkbox" name={`in_app_${kind}`} defaultChecked={chosen.in_app} /> <span>Show<span className="sr-only"> {label}</span></span></label></td>
                      <td data-label="Email"><RecordSelect name={`email_${kind}`} defaultValue={chosen.email} aria-label={`Email for ${label}`}>{Object.entries(EMAIL_MODES).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</RecordSelect></td>
                    </tr>
                  })}</tbody>
                </table></div>
                <SubmitButton>Save choices</SubmitButton>
              </ActionForm>
            )}
          </section>
          <section className="workspace-section" aria-labelledby="held-title">
            <div className="section-heading"><div><h2 id="held-title">Held emails</h2><p>The text an email would hold. The portal has no mail sender, so nothing here goes out.</p></div>
              <ActionForm name="digest" action={prepareDigestAction}><SubmitButton className="button-secondary" pendingLabel="Preparing…">Prepare today&apos;s digest</SubmitButton></ActionForm>
            </div>
            {choices?.held.length ? <SortedList name="held-mails" className="held-mails" usual="when.desc" choices={ORDERS} kinds={{ when: 'date' }} rows={choices.held.map((mail) => ({ id: mail.id, sort: { when: mail.created_at }, row: <li><details><summary>{mail.subject} <span className="muted">{mail.mode === 'digest' ? 'Digest' : 'Single'}, {moment(mail.created_at)}, held</span></summary><pre>{mail.body}</pre></details></li> }))} /> : <EmptyState>No email is held.</EmptyState>}
          </section>
        </>
      ) : (
        <section className="workspace-section" aria-labelledby="list-title">
          <div className="section-heading"><div><h2 id="list-title">{tab === 'all' ? 'All notifications' : 'Unread'}</h2>{items && items.length >= NOTIFICATION_LIMIT ? <p>The newest {NOTIFICATION_LIMIT}.</p> : null}</div>
            {tab === 'unread' && items?.length ? <ActionForm name="mark-all" action={markAllReadAction}><SubmitButton className="button-secondary">Mark all as read</SubmitButton></ActionForm> : null}
          </div>
          {!items?.length ? <EmptyState>{tab === 'all' ? 'No notification yet.' : 'Nothing unread.'}</EmptyState> : (
            <SortTable name={`notifications-${tab}`} label="Notifications" className="stack-table" columns={[{ label: 'What', sort: 'what' }, { label: 'Kind', sort: 'kind' }, { label: 'When', sort: 'when', kind: 'date' as const }, ...(tab === 'all' ? [{ label: 'Status', sort: 'status', kind: 'rank' as const }] : [])]} usual="when.desc" choices={ORDERS} rows={items.map((item) => ({ id: item.id, sort: { what: item.title, kind: NOTIFICATION_KINDS[item.kind].label, when: item.created_at, status: item.closed_at ? 2 : item.read_at ? 1 : 0 }, row: (<tr>
                {/* A plain link: the address marks the line as read, so nothing loads it ahead of the click. */}
                <td data-label="What"><a className="table-link" href={`/notifications/open/${item.id}`}>{item.title}</a>{item.detail ? <span className="cell-subtitle">{item.detail}</span> : null}</td>
                <td data-label="Kind">{NOTIFICATION_KINDS[item.kind].label}</td>
                <td data-label="When">{moment(item.created_at)}</td>
                {tab === 'all' ? <td data-label="Status">{item.closed_at ? 'Settled' : item.read_at ? 'Read' : 'Unread'}</td> : null}
              </tr>) }))} />
          )}
        </section>
      )}
    </AppShell>
  )
}
