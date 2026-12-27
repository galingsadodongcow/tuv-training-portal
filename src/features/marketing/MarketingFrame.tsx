import type { ReactNode } from 'react'
import { AppShell } from '@/components/AppShell'
import { Notice } from '@/components/ui/Notice'
import { hiddenMarketingPages } from './access'
import type { Profile } from '@/types/auth'
import { MarketingNav, type MarketingSection } from './MarketingNav'

/** Heading, save result and the Marketing tab bar. The same frame on every Marketing page. */
export function MarketingFrame({ profile, active, title, lead, actions, message, error, ops, back, children }: {
  profile: Profile; active: MarketingSection; title: string; lead: string; actions?: ReactNode; message?: string; error?: string; ops: boolean; back?: ReactNode; children: ReactNode
}) {
  return (
    <AppShell profile={profile} active="marketing">
      {back}
      <div className="page-heading"><div><p className="eyebrow">Marketing</p><h1>{title}</h1><p>{lead}</p></div>{actions ? <div className="heading-actions">{actions}</div> : null}</div>
      <Notice message={message} error={error} />
      <MarketingNav active={active} ops={ops} hidden={hiddenMarketingPages(profile)} />
      {children}
    </AppShell>
  )
}

const MANILA_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Manila', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

/** A moment in Philippine time, such as "3 Feb 2027, 14:05". */
export function manilaTime(value: string | null | undefined): string {
  return value ? MANILA_TIME.format(new Date(value)) : ''
}
