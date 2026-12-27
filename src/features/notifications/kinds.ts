export const NOTIFICATION_KINDS = {
  approval: { label: 'Approvals', detail: 'A discount, a tender response, a PnL or a certificate list waits for a manager.' },
  decision: { label: 'Decisions', detail: 'A manager approved, rejected or returned what you sent.' },
  returned_order: { label: 'Returned orders', detail: 'Operations sent an order back to Sales.' },
  assignment: { label: 'Assigned work', detail: 'A lead or an order comes to you, or moves to a colleague.' },
  training_change: { label: 'Training changes', detail: 'A session with your order or under your care moves or is cancelled.' },
  marketing: { label: 'Marketing requests', detail: 'A request comes to you, or Marketing answers yours.' },
  deadline: { label: 'Upcoming dates', detail: 'A follow-up, tender, request or data correction is due within two days.' },
  overdue: { label: 'Overdue work', detail: 'The date has passed and the work is open.' },
  data_quality: { label: 'Data corrections', detail: 'A data correction is assigned to you or reopened.' },
} as const
export type NotificationKind = keyof typeof NOTIFICATION_KINDS

export const EMAIL_MODES = { off: 'No email', each: 'One email each', digest: 'Daily digest' } as const
export type EmailMode = keyof typeof EMAIL_MODES

export interface Notification {
  id: string
  kind: NotificationKind
  title: string
  detail: string | null
  href: string
  created_at: string
  read_at: string | null
  closed_at: string | null
}

export interface NotificationPreference { kind: NotificationKind; in_app: boolean; email: EmailMode }
export interface HeldMail { id: string; mode: 'each' | 'digest'; subject: string; body: string; created_at: string }

/** What a person has not chosen: shown in the portal, no email. */
export function preferenceFor(kind: NotificationKind, chosen: NotificationPreference[]): NotificationPreference {
  return chosen.find((item) => item.kind === kind) ?? { kind, in_app: true, email: 'off' }
}

/** The kinds a role receives. A choice for a kind that never comes is noise. */
export function kindsForRole(role: string, isMarketing = false): NotificationKind[] {
  const all = Object.keys(NOTIFICATION_KINDS) as NotificationKind[]
  return all.filter((kind) => {
    if (kind === 'approval') return role === 'manager'
    if (kind === 'returned_order') return role === 'sales'
    if (kind === 'assignment') return role === 'sales' || role === 'operations' || role === 'administrator'
    if (kind === 'training_change' || kind === 'decision') return role !== 'manager' && role !== 'auditor'
    if (kind === 'marketing') return isMarketing || role === 'administrator' || role === 'operations' || role === 'sales'
    return role !== 'auditor'
  })
}

/** A stored link is followed only inside the portal. */
export function safeTarget(href: string | null | undefined): string {
  return href && /^\/[a-z][^\\]*$/.test(href) ? href : '/notifications'
}

export function countLabel(count: number): string {
  return count > 99 ? '99+' : String(count)
}
