import Link from 'next/link'

export type MarketingSection = 'overview' | 'changes' | 'enrollment' | 'plan' | 'campaigns' | 'performance' | 'tracking' | 'webshop' | 'products' | 'verification' | 'reconciliation' | 'imports' | 'queue' | 'settings'

/** Also the source of the Marketing pages in the search field. */
export const MARKETING_GROUPS: { label: string; pages: { key: MarketingSection; label: string; href: string }[] }[] = [
  { label: 'Today and priorities', pages: [
    { key: 'overview', label: 'Today', href: '/marketing' },
    { key: 'changes', label: 'Changes', href: '/marketing?tab=changes' },
    { key: 'enrollment', label: 'Enrollment', href: '/marketing?tab=enrollment' },
    { key: 'plan', label: 'Plan', href: '/marketing?tab=plan' },
  ] },
  { label: 'Campaigns and performance', pages: [
    { key: 'campaigns', label: 'Campaigns', href: '/marketing/campaigns' },
    { key: 'performance', label: 'Performance', href: '/marketing/campaigns?view=performance' },
    { key: 'tracking', label: 'Tracking address', href: '/marketing/campaigns?view=tracking' },
  ] },
  { label: 'Webshop and reconciliation', pages: [
    { key: 'webshop', label: 'Listings', href: '/marketing?tab=webshop' },
    { key: 'products', label: 'Products', href: '/marketing?tab=products' },
    { key: 'verification', label: 'Verification', href: '/marketing/verification' },
    { key: 'reconciliation', label: 'Reconciliation', href: '/marketing/reconciliation' },
    { key: 'imports', label: 'Imports', href: '/marketing/reconciliation?view=imports' },
  ] },
  { label: 'Requests and settings', pages: [
    { key: 'queue', label: 'Requests', href: '/marketing?tab=queue' },
    { key: 'settings', label: 'Settings', href: '/marketing/settings' },
  ] },
]

/**
 * One navigation for every Marketing page: four groups, and under them the pages of the open group.
 * `hidden` leaves out pages that the person's role does not open. With the Marketing operations tables in the
 * database, the queue with owners, priorities and due dates replaces the first queue.
 */
export function MarketingNav({ active, counts = {}, ops = false, hidden = [] }: { active: MarketingSection; counts?: Partial<Record<MarketingSection, number | null>>; ops?: boolean; hidden?: MarketingSection[] }) {
  const href = (page: { key: MarketingSection; href: string }) => page.key === 'queue' && ops ? '/marketing/requests' : page.href
  const groups = MARKETING_GROUPS.map((group) => ({ ...group, pages: group.pages.filter((page) => !hidden.includes(page.key)) })).filter((group) => group.pages.length > 0)
  const open = groups.find((group) => group.pages.some((page) => page.key === active)) ?? groups[0]
  return (
    <nav className="group-nav" aria-label="Marketing sections">
      <ul className="tabs" role="list">
        {groups.map((group) => (
          <li key={group.label}><Link href={href(group.pages[0])} className={`tab${group === open ? ' tab-active' : ''}`} aria-current={group === open ? 'true' : undefined}>{group.label}</Link></li>
        ))}
      </ul>
      {open.pages.length > 1 ? <ul className="sub-tabs" role="list" aria-label={open.label}>
        {open.pages.map((page) => {
          const count = counts[page.key]
          return <li key={page.key}><Link href={href(page)} className={page.key === active ? 'active' : undefined} aria-current={page.key === active ? 'page' : undefined}>
            {page.label}{count !== null && count !== undefined ? <> <span className="tab-count">{count}</span></> : null}
          </Link></li>
        })}
      </ul> : null}
    </nav>
  )
}

/** Shown where a page needs tables that the live database does not hold yet. */
export function PendingDatabase({ what }: { what: string }) {
  return (
    <section className="workspace-section" aria-labelledby="pending-title">
      <div className="section-heading"><div><h2 id="pending-title">Waiting for a database update</h2>
        <p>{what} The update is written and tested. It adds tables and columns and changes no existing record. It runs once the project owner approves it.</p></div></div>
    </section>
  )
}
