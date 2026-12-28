import type { SalesFormAlert } from './types'

const FILLER = new Set(['training', 'course', 'and', 'the', 'for', 'of', 'in', 'on', 'to', 'a', 'an', 'based', 'with'])
const words = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter((word) => word && !FILLER.has(word))

/**
 * The catalogue course behind a title of the form. Only the same title, or the course code inside it, counts as a match.
 * The form keeps its own course list, so the courses that share most words come first when a person has to choose.
 */
export function matchFormCourse(courses: { id: string; code: string; title: string }[], title: string): { courseId: string | null; closest: string[] } {
  const asked = words(title)
  const key = asked.join(' ')
  if (!key) return { courseId: null, closest: [] }
  const same = courses.filter((course) => words(course.title).join(' ') === key)
  const coded = same.length ? same : courses.filter((course) => ` ${title.toLowerCase()} `.match(new RegExp(`[^a-z0-9]${course.code.toLowerCase().replace(/[^a-z0-9]/g, '\\$&')}[^a-z0-9]`)))
  if (coded.length === 1) return { courseId: coded[0].id, closest: [] }
  const closest = courses.map((course) => {
    const known = words(course.title)
    const shared = asked.filter((word) => known.includes(word)).length
    return { id: course.id, score: shared / Math.max(1, new Set([...asked, ...known]).size) }
  }).filter((item) => item.score >= 0.25).sort((a, b) => b.score - a.score).slice(0, 5).map((item) => item.id)
  return { courseId: null, closest }
}

/** The lead text that every role reads. It holds no person, no remark and no tax detail. */
export function formSummary(alert: Pick<SalesFormAlert, 'requestType' | 'trainingTitle' | 'mode'>, startsOn: string, preferredSchedule: string): string {
  const kind = alert.requestType === 'registration' ? 'Sales form registration' : 'Sales form proposal request'
  const when = startsOn ? `Starts ${startsOn}` : preferredSchedule ? `Preferred schedule: ${preferredSchedule}` : ''
  return [`${kind}: ${alert.trainingTitle}`, alert.mode, when].filter(Boolean).join('. ').slice(0, 1000)
}

/**
 * What the customer sent, in one text. One submission reaches several people as separate emails with their own
 * message numbers, and this text is the same in all of them.
 */
export function formContent(alert: SalesFormAlert): string {
  const { warnings, repName, ...content } = alert
  void warnings
  void repName
  return JSON.stringify(content)
}
