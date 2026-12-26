import type { CourseOption, PublicSessionOption } from '@/features/sales/types'
import type { WebshopEnquiry, WebshopOrder, WebshopOrderLine } from './parseWebshopEmail'

const MANILA_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' })

export function matchCourse(courses: CourseOption[], code: string, title: string): CourseOption | undefined {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
  return courses.find((course) => same(course.code, code)) ?? courses.find((course) => same(course.title, title))
}

// Mirrors the match in create_quotation_from_inquiry: only an unambiguous session counts.
export function matchSession(
  sessions: PublicSessionOption[],
  courseId: string,
  line: Pick<WebshopOrderLine, 'startsOn' | 'deliveryType'>,
): PublicSessionOption | undefined {
  const matches = sessions.filter((session) => session.course_id === courseId
    && session.learning_type === line.deliveryType
    && session.offering_type === 'public'
    && session.publication_status === 'published'
    && ['scheduled', 'open'].includes(session.status)
    && MANILA_DATE.format(new Date(session.starts_at)) === line.startsOn)
  return matches.length === 1 ? matches[0] : undefined
}

export function requirementSummary(email: WebshopOrder | WebshopEnquiry): string {
  const text = email.kind === 'order'
    ? `Webshop booking ${email.bookingNumber}: ${email.lines.map((line) => line.title).join('; ')}`
    : [`${email.interest || 'Training request'}: ${email.courseTitle}`, email.request].filter(Boolean).join('. ')
  return text.length > 1000 ? `${text.slice(0, 999)}…` : text
}
