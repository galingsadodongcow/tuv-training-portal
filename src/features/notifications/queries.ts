import { createClient } from '@/lib/supabase/server'
import type { HeldMail, Notification, NotificationPreference } from './kinds'

export const NOTIFICATION_LIMIT = 200

/** Unread lines, after the dates of today are worked out. Null before the database update, or when the read fails. */
export async function getUnreadCount(): Promise<number | null> {
  const { data, error } = await (await createClient()).rpc('my_notification_count')
  return error ? null : Number(data ?? 0)
}

/** Null before the database holds the update. */
export async function getNotifications(all: boolean): Promise<Notification[] | null> {
  const supabase = await createClient()
  let read = supabase.from('notifications').select('id, kind, title, detail, href, created_at, read_at, closed_at')
  if (!all) read = read.is('read_at', null).is('closed_at', null)
  const { data, error } = await read.order('created_at', { ascending: false }).order('id').limit(NOTIFICATION_LIMIT)
  if (error) {
    if (['42P01', 'PGRST205'].includes(error.code)) return null
    throw new Error('Notifications could not be loaded.')
  }
  return (data ?? []) as Notification[]
}

export async function getNotificationChoices(): Promise<{ preferences: NotificationPreference[]; held: HeldMail[] } | null> {
  const supabase = await createClient()
  const [preferences, held] = await Promise.all([
    supabase.from('notification_preferences').select('kind, in_app, email'),
    supabase.from('email_outbox').select('id, mode, subject, body, created_at').order('created_at', { ascending: false }).limit(20),
  ])
  if (preferences.error || held.error) return null
  return { preferences: (preferences.data ?? []) as NotificationPreference[], held: (held.data ?? []) as HeldMail[] }
}
