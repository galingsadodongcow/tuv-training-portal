import Link from 'next/link'
import { currentManilaDate, formatCalendarDay } from '@/features/delivery/calendar'
import type { Profile } from '@/types/auth'
import { getDelegations } from './queries'
import { COVER_SCOPES, coverState, type CoverScope } from './rules'

/** One line per cover that runs today and concerns this person, and the way to plan an absence. */
export async function CoverNote({ profile, names, scopes }: { profile: Profile; names: Map<string, string>; scopes: CoverScope[] }) {
  const today = currentManilaDate()
  const items = ((await getDelegations().catch(() => null)) ?? []).filter((item) => scopes.includes(item.scope) && coverState(item, today) === 'running' && [item.owner_id, item.delegate_id].includes(profile.id))
  if (!items.length) return null
  const until = (dateKey: string) => formatCalendarDay(dateKey, { day: 'numeric', month: 'short', year: 'numeric' })
  const name = (id: string) => names.get(id) ?? 'a colleague'
  return (
    <div className="alert" role="status">
      {items.map((item) => <p key={item.id} style={{ margin: 0 }}>
        {item.delegate_id === profile.id
          ? <>You cover for {name(item.owner_id)} until {until(item.ends_on)}: {COVER_SCOPES[item.scope].label}. {item.scope === 'sales' ? <Link className="table-link" href={`/leads?owner=${item.owner_id}`}>Open their leads</Link> : null}</>
          : <>{name(item.delegate_id)} covers for you until {until(item.ends_on)}: {COVER_SCOPES[item.scope].label}.</>}{' '}
        <Link className="table-link" href="/absence">Absence and cover</Link>
      </p>)}
    </div>
  )
}
