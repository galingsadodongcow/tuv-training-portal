import { Suspense } from 'react'
import Link from 'next/link'
import type { Profile } from '@/types/auth'
import { logoutAction } from '@/app/login/actions'
import { navigationGroupsForProfile, type NavigationGroup, type WorkArea } from '@/lib/permissions'
import { Button } from './ui/Button'
import { NavIcon } from './NavIcon'
import { ScrollRegions } from './ScrollRegions'
import { ShellAssist } from './ShellAssist'

const PORTAL_NAME = 'TÜV Rheinland Academy Portal'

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

export function AppShell({
  profile,
  active,
  children,
}: {
  profile: Profile
  /** Left out on a page outside the menu. */
  active?: WorkArea
  children: React.ReactNode
}) {
  const groups = navigationGroupsForProfile(profile)
  const authorityLabel = profile.is_sales_supervisor ? 'Sales supervisor' : profile.role.replace('_', ' ')

  return (
    <div className="app-shell" data-user={profile.id}>
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <header className="topbar">
        <Link href="/" className="brand" aria-label={`${PORTAL_NAME} home`}>
          <span className="brand-name">TÜV Rheinland</span>
          <span className="brand-product">Academy Portal</span>
        </Link>
        <details className="mobile-navigation">
          <summary aria-label="Open navigation">Menu</summary>
          <nav aria-label="Mobile primary navigation">
            <NavGroups groups={groups} active={active} idPrefix="mobile-nav" />
          </nav>
        </details>
        <div className="topbar-user">
          <Link href="/preferences" title="Your start page">{profile.full_name}</Link>
          <span className="role-label">{authorityLabel}</span>
          <form action={logoutAction}>
            <Button className="button-quiet" type="submit">Sign out</Button>
          </form>
        </div>
      </header>
      <div className="shell-body">
        <nav className="sidebar" aria-label="Primary navigation">
          <div className="sidebar-inner">
            <NavGroups groups={groups} active={active} idPrefix="nav" />
          </div>
        </nav>
        <main id="main-content" className="main-content" tabIndex={-1}><Suspense fallback={null}><ShellAssist /></Suspense>{children}</main>
        <Suspense fallback={null}><ScrollRegions /></Suspense>
      </div>
    </div>
  )
}
