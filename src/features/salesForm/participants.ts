import { tidyName } from '../../lib/text'
import type { FormParticipant } from './types'

/**
 * Reads the list of participants, a free text. Eloqua drops its line breaks, so most lists stand on one line.
 * The rules here only separate people where a mark, a number or an address does so. For the rest a person is asked.
 */

export const ADDRESS = /[^\s@,;<>()[\]:/"“”]{1,64}@[^\s@,;<>()[\]/"“”]{1,190}\.[A-Za-z]{2,24}/
const EVERY_ADDRESS = new RegExp(ADDRESS, 'g')
const BULLET = '[-*•·▪●■◦➢✓\\uf0b7]'
const NUMBERING = new RegExp(`^\\s*(?:[(#]?\\d{1,3}(?:\\s*[.):-]+|(?=[\\s,;]))[\\s,;]*|${BULLET}\\s*)`)
const NUMBERS = /(?<=^|[\s,;])[(#]?(\d{1,3})(?:\s*[.):-]+\s*|\s+)(?=[^\s\d.):-])/g
const BULLETS = new RegExp(`(?<=^|\\s)${BULLET}\\s+`, 'g')

/** The labels people type in front of a value. "Mobile no." goes with its number. */
const PHONE = /(?:\b(?:mobile|cell(?:phone)?|(?:tele)?phone|tel|cp|contact|viber)\b\.?(?: ?(?:nos?|number|#)\b\.?)?\s{0,3}[:.]?\s{0,3})?(?:\+|\b)\d[\d\s().-]{5,20}\d\b/gi
const LABELS = /(?:\b(?:full|complete|first|last|middle|given|family|participant|employee) )?\bname\s{0,3}:|\be-?mail(?: add(?:ress)?)?\b\.?\s{0,3}:?|mailto:|[<>()[\]]/gi
const EDGES = /^[\s:/–—"“”.-]+|[\s:/–—"“”-]+\.?$/g

/** The column titles of a list pasted from a sheet. */
const TITLES = new Set(['no', 'number', 'name', 'names', 'full', 'first', 'last', 'middle', 'given', 'family', 'surname', 'email', 'e', 'mail', 'address', 'participant', 'participants', 'of', 'and',
  'position', 'designation', 'department', 'company', 'contact', 'mobile', 'phone', 'initial'])
const isTitleRow = (row: string) => !ADDRESS.test(row) && /name/i.test(row) && row.toLowerCase().split(/[^a-z]+/).filter(Boolean).every((word) => TITLES.has(word))
/** Words that only announce a list or count it: "Names of the participants:", "Total: 5 pax". */
const HEADING = /^\W*(?:(?:the|our|list|names?|of|for|and|in|training|participants?|attendees?|employees?|staff|trainees?|are|is|as|the|following|follows|please|register|total|number|no|pax|persons?|people|\d{1,4})\b\W*)+$/i
const NO_PERSON = /^\W*(?:n\/?a|none|t\.?b\.?[acd]\.?|(?:names? |list |participants? )?(?:will |to )(?:follow|be \w+)|nothing follows|thank(?:s| you))\W*$/i
const isNobody = (row: string) => NO_PERSON.test(row) || HEADING.test(row)

/** Parts that make a real name long: "Engr. Ma. Luisa B. De La Cruz Jr.". */
const PARTICLES = /(?<=^|\s)(?:de|la|las|los|del|dela|delos|san|sta\.?|sto\.?|jr\.?|sr\.?|i{2,3}|iv|engr\.?|dr\.?|atty\.?|mrs?\.?|ms\.?|ma\.?|\p{L}\.)(?=\s|$)/giu
/** Words of a label, a remark, a head count or a job. */
const NOT_A_NAME = new RegExp(String.raw`(?<![\p{L}\p{N}.'’-])(?:and|or|with|plus|gmail|mobile|(?:tele)?phone|tel|cell|cp|viber|contact|no|number|id|prc|names?|first|last|surname|position|designation|department|list|participants?|attendees?|observers?|alternates?|pax|persons?|people|employees?|personnel|staff|seats?|slots?|heads?|delegates?|trainees?|students?|members?|total|please|kindly|thanks?|nothing|follows?|attached|attachment|send|later|(?:confirm|advis|announc|finali[sz])\w*|pending|undecided|yet|same|myself|me|only|others?|none|n/a|tb[acd]|vegetarian|vegan|halal|managers?|supervisors?|officers?|engineers?|auditors?|inspectors?|technicians?|analysts?|assistants?|coordinators?|specialists?|directors?|operators?|inc|corp|corporation)(?![\p{L}\p{N}'’-])`, 'iu')
/** A sign that no name holds. */
const NO_NAME_SIGN = /[\d:@/|&#*=+_•·▪●■◦➢✓]|\s[-–—]|[-–—]\s/
/** A small word next to capital letters, as in "Bea Lim nothing follows". The parts of a last name are no such word. */
const SMALL_WORD = /(?:^|\s)(?!(?:de|da|di|do|dos|du|la|las|los|del|dela|delos|der|den|van|von|y|e|san|sta|sto|bin|binti)(?:\s|$))\p{Ll}/u

const addresses = (row: string) => row.match(EVERY_ADDRESS)?.length ?? 0
const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length
const nameWords = (text: string) => wordCount(text.replace(PARTICLES, ' '))

/** "1. Juan Cruz 2. Maria Lim" on one line: numbers that run on, or bullets, start a person each. */
function splitMarked(row: string): string[] {
  const numbers = [...row.matchAll(NUMBERS)]
  const first = numbers.find((mark) => Number(mark[1]) === 1) ?? numbers[0]
  const isBare = (mark: RegExpMatchArray) => !/[.):-]/.test(mark[0])
  const starts: number[] = []
  let next = Number(first?.[1])
  for (const mark of numbers) {
    if (mark.index < first.index || Number(mark[1]) !== next || isBare(mark) !== isBare(first)) continue
    starts.push(mark.index)
    next += 1
  }
  const bullets = [...row.matchAll(BULLETS)]
  const marks = starts.length > 1 ? starts : bullets.filter((mark) => mark[0].trim() === bullets[0][0].trim()).map((mark) => mark.index)
  // In front of the first mark stands nothing, or a text that ends with a colon, or a title. Otherwise the marks belong to the text.
  const title = row.slice(0, marks[0] ?? 0).trim()
  const isTitle = !title || HEADING.test(title) || isTitleRow(title)
  if (marks.length < 2 || (!isTitle && !title.endsWith(':'))) return [row]
  const parts = marks.map((start, index) => row.slice(start, marks[index + 1]).trim())
  // "Team leader Juan Cruz, members: 1. ..." names a person before the list starts.
  return isTitle ? parts : [title, ...parts]
}

/** The lines of the list, without column titles and without lines that name no one. */
function listRows(text: string): string[] {
  const rows = text.split('\n').map((row) => row.trim()).filter(Boolean)
  return (rows.length > 1 && isTitleRow(rows[0]) ? rows.slice(1) : rows).flatMap(splitMarked).filter((row) => !isNobody(row))
}

/** Each address ends a person. */
const splitAtAddresses = (row: string) => row.replace(EVERY_ADDRESS, (address) => `${address}\n`).split('\n').filter((part) => part.trim() && !isNobody(part))

function readName(row: string): string {
  const pieces = row.replace(NUMBERING, '').replace(EVERY_ADDRESS, ' ').replace(PHONE, ' ').replace(LABELS, ' ').split(/[,;|\t]/).map((piece) => piece.trim()).filter(Boolean)
  // "Dela Cruz, Juan M." writes the last name first.
  if (pieces.length === 2 && /\S\s+\p{Lu}\.$/u.test(pieces[1])) pieces.reverse()
  return tidyName(pieces.join(' ')).replace(EDGES, '').replace(/^(?:and|&)\s+|\s+(?:and|&)$/gi, '')
}

/** One line per person: "First, Last, email", "First Last, email", or a name alone. */
export function readParticipants(text: string): FormParticipant[] {
  const rows = listRows(text).flatMap((row) => {
    // One line with several addresses is a list that lost its line breaks.
    if (addresses(row) > 1) return splitAtAddresses(row)
    // "Juan Dela Cruz; Maria Santos" names two people. "Santos; Maria" names one.
    const parts = row.split(';').map((part) => part.trim()).filter(Boolean)
    return !ADDRESS.test(row) && parts.length > 1 && parts.every((part) => wordCount(part) > 1) ? parts : [row]
  })
  const people: FormParticipant[] = []
  for (const row of rows) {
    const email = row.match(ADDRESS)?.[0].toLowerCase() ?? ''
    const name = readName(row)
    const last = people.at(-1)
    // A second address of the same person, as in "one@... or two@...", is no new person.
    if (last?.email && email && (/^(?:or|and|&)$/i.test(name) || (!name && email === last.email))) continue
    // An address on the line below its name. With its own number it is another person.
    if (!name && email && last && !last.email && !/^\W*\d/.test(row)) last.email = email
    else if (name || email) people.push({ name, email })
  }
  return people
}

/** True when the list holds more than names and addresses, or several people without a mark between them. A person checks those. */
export function needsCheck(text: string, people: FormParticipant[]): boolean {
  if (!people.length) return false
  const stated = /\b(\d{1,4})\s{0,3}(?:pax|persons?|people|participants?|attendees?|employees?)\b/i.exec(text)
  if (stated && Number(stated[1]) !== people.length) return true
  // The titles of a sheet say that more than the name stands there, or that the last name comes first.
  if (/\b(?:position|designation|department|company)\b/i.test(text)) return true
  const [lastName, firstName] = [text.search(/\b(?:last|sur|family) ?name\b|\blast,/i), text.search(/\b(?:first|given)\b/i)]
  if (lastName >= 0 && lastName < firstName) return true

  const rows = listRows(text)
  // Nothing separates people on one line but their addresses. Four words are two short names, or one long name,
  // unless each person stands there as the form asks: first name, last name, email.
  const parts = rows.length === 1 ? splitAtAddresses(rows[0]) : []
  const asAsked = parts.length > 1 && parts.every((part) => /^[\s,;]*[^,;]+,[^,;]+,[^,;]*@/.test(part))
  const longest = rows.length === 1 && !asAsked ? 3 : 4
  const isText = (part: string) => /\p{L}/u.test(part.replace(PHONE, ' ').replace(/^\W*(?:or|and)\W*$/i, ''))
  return people.some(({ name }) => name && (wordCount(name) < 2 || nameWords(name) > longest || NO_NAME_SIGN.test(name) || NOT_A_NAME.test(name) || (/\p{Lu}/u.test(name) && SMALL_WORD.test(name))))
    || rows.some((row) => {
      if (row.endsWith(':') || /\([^@()\p{L}]*\p{L}[^@()]*\)/u.test(row)) return true
      if (!ADDRESS.test(row)) {
        const pieces = row.replace(NUMBERING, '').replace(PHONE, ' ').split(',').map((piece) => piece.trim()).filter(Boolean)
        return row.includes(';') || (rows.length > 1 && row.startsWith('-')) || pieces.length > 2 || (pieces.length > 1 && pieces.every((piece) => nameWords(piece) > 1))
      }
      // Behind an address stands a role, or the next person who has no address.
      const around = row.split(ADDRESS)
      return (rows.length > 1 && around.length > 2) || (isText(around[0]) && isText(around.at(-1)!))
    })
}
