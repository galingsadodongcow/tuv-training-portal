import Link from 'next/link'

export type MarketingSection = 'overview' | 'queue' | 'webshop' | 'products' | 'enrollment' | 'plan' | 'campaigns' | 'verification' | 'reconciliation' | 'settings'

const SECTIONS: { key: MarketingSection; label: string; href: string }[] = [
  { key: 'overview', label: 'Overview', href: '/marketing' },
  { key: 'queue', label: 'Action queue', href: '/marketing?tab=queue' },
  { key: 'webshop', label: 'Webshop', href: '/marketing?tab=webshop' },
  { key: 'products', label: 'Products', href: '/marketing?tab=products' },
  { key: 'enrollment', label: 'Enrollment', href: '/marketing?tab=enrollment' },
  { key: 'plan', label: 'Plan', href: '/marketing?tab=plan' },
  { key: 'campaigns', label: 'Campaigns', href: '/marketing/campaigns' },
  { key: 'verification', label: 'Verification', href: '/marketing/verification' },
  { key: 'reconciliation', label: 'Reconciliation', href: '/marketing/reconciliation' },
  { key: 'settings', label: 'Settings', href: '/marketing/settings' },
]

/**
 * One tab bar for every Marketing page. With the Marketing operations tables in the database, the queue with owners,
 * priorities and due dates replaces the first queue.
 */
export function MarketingNav({ active, counts = {}, ops = false }: { active: MarketingSection; counts?: Partial<Record<MarketingSection, number | null>>; ops?: boolean }) {
  return (
    <nav className="tabs" aria-label="Marketing sections">
      {SECTIONS.map((item) => {
        const count = counts[item.key]
        return (
          <Link key={item.key} href={item.key === 'queue' && ops ? '/marketing/requests' : item.href} className={`tab${item.key === active ? ' tab-active' : ''}`} aria-current={item.key === active ? 'page' : undefined}>
            {item.label}{count !== null && count !== undefined ? <> <span className="tab-count">{count}</span></> : null}
          </Link>
        )
      })}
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
