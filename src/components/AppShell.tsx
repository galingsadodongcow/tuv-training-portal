import { Suspense } from 'react'
import Link from 'next/link'
import type { Profile } from '@/types/auth'
import { navigationGroupsForProfile, type NavigationGroup, type WorkArea } from '@/lib/permissions'
import { NotificationLink } from '@/features/notifications/NotificationLink'
import { RecordPanel } from '@/features/records/RecordPanel'
import { Button } from './ui/Button'
import { NavIcon } from './NavIcon'
import { ScrollRegions } from './ScrollRegions'
import { ShellAssist } from './ShellAssist'

function NavGroups({ groups, active, idPrefix }: { groups: NavigationGroup[]; active?: WorkArea; idPrefix: string }) {
  return (
    <>
      {groups.map((group, index) => {
        // A group of one page with the same name needs no heading above it.
        const titled = !(group.items.length === 1 && group.items[0].label === group.label)
        const headingId = `${idPrefix}-group-${index}`
        return (
          <div key={group.label} className="nav-group">
            {titled ? <p className="nav-group-label" id={headingId}>{group.label}</p> : null}
            <ul role="list" aria-labelledby={titled ? headingId : undefined} aria-label={titled ? undefined : group.label}>
              {group.items.map((item) => (
                <li key={item.href}>
                  <Link
                    className={`nav-link${active === item.area ? ' nav-link-active' : ''}`}
                    href={item.href}
                    aria-current={active === item.area ? 'page' : undefined}
                    title={item.label}
                  >
                    <NavIcon area={item.area} />
                    <span className="nav-text">{item.label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </>
  )
}

// A plain form, so the search works before the scripts of the page have loaded.
function FindForm({ id, value }: { id: string; value?: string }) {
  return (
    <form className="find-form" action="/search" method="get" role="search" aria-label={id === 'find-menu' ? 'Whole portal, menu' : 'Whole portal'}>
      <label className="sr-only" htmlFor={id}>Find a record</label>
      <input id={id} name="find" type="text" defaultValue={value} placeholder="Find a record" maxLength={80} autoComplete="off" enterKeyHint="search" required />
      <button type="submit" className="find-button" aria-label="Find">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><path d="M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z" /><path d="M15.5 15.5L20 20" /></svg>
      </button>
    </form>
  )
}

export function AppShell({
  profile,
  active,
  find,
  children,
}: {
  profile: Profile
  /** Left out on a page outside the menu. */
  active?: WorkArea
  /** The words of the search page, kept in the search field. */
  find?: string
  children: React.ReactNode
}) {
  const groups = navigationGroupsForProfile(profile)
  const authorityLabel = profile.is_sales_supervisor ? 'Sales supervisor' : profile.role.replace('_', ' ')

  return (
    <div className="app-shell" data-user={profile.id}>
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <header className="topbar">
        <Link href="/" className="brand">
          <span className="brand-name">TÜV Rheinland</span>{' '}
          <span className="brand-product">Academy Portal</span>{' '}
          <span className="sr-only">home</span>
        </Link>
        <details className="mobile-navigation">
          <summary>Menu</summary>
          <nav aria-label="Mobile primary navigation">
            <FindForm id="find-menu" value={find} />
            <NavGroups groups={groups} active={active} idPrefix="mobile-nav" />
            {/* The phone top bar has no room for the name, so the link to the own settings is here. */}
            <Link className="nav-link" href="/preferences"><span className="nav-text">Your preferences</span></Link>
          </nav>
        </details>
        <div className="topbar-user">
          <Link href="/preferences" className="topbar-name" title="Your preferences"><span>{profile.full_name}</span></Link>
          <span className="role-label">{authorityLabel}</span>
          <NotificationLink />
          <form action="/api/sign-out" method="post">
            <Button className="button-quiet" type="submit">Sign out</Button>
          </form>
        </div>
      </header>
      <div className="shell-body">
        <nav className="sidebar" aria-label="Primary navigation">
          <div className="sidebar-inner">
            <FindForm id="find" value={find} />
            <NavGroups groups={groups} active={active} idPrefix="nav" />
          </div>
        </nav>
        <main id="main-content" className="main-content" tabIndex={-1}>{/* No Suspense here: inside one it starts after the links, and a fast click then loses the list address and the question about unsaved entries. */}<ShellAssist />{children}</main>
        <RecordPanel />
        <Suspense fallback={null}><ScrollRegions /></Suspense>
      </div>
    </div>
  )
}
