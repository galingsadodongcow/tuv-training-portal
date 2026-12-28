import Link from 'next/link'
import { SortHeader } from '@/components/ui/ListParts'
import { formatCalendarDay, manilaDateKey } from '@/features/delivery/calendar'
import { displaySessionNumber } from '@/features/delivery/rules'
import type { ListState, SortKind } from '@/lib/listState'
import { manilaTime } from './MarketingFrame'
import { displayRequestNumber } from './rules'
import { CHANGE_LABELS, type MarketingChange } from './today'

const day = (value: string) => formatCalendarDay(manilaDateKey(value), { day: 'numeric', month: 'short', year: 'numeric' })

/** Columns the full list of changes sorts by. */
export const CHANGE_COLUMNS = ['change', 'record', 'when'] as const
type ChangeColumn = (typeof CHANGE_COLUMNS)[number]

const recordOf = (item: MarketingChange) => item.session_id ? displaySessionNumber(item.record_number) : displayRequestNumber(item.record_number)

export function changeValue(item: MarketingChange, column: ChangeColumn): string {
  return column === 'change' ? CHANGE_LABELS[item.change] ?? item.change : column === 'record' ? recordOf(item) : item.occurred_at
}

/**
 * What changed, in words. A session line leads to the session, a request line to the request.
 * The full list passes its order, so its headings sort. The short list of the newest changes stays as it is.
 */
export function ChangeTable({ changes, headings }: { changes: MarketingChange[]; headings?: { path: string; query: Record<string, string | undefined>; state: ListState<ChangeColumn> } }) {
  const heading = (column: ChangeColumn, label: string, kind: SortKind = 'text') => headings ? <SortHeader {...headings} column={column} kind={kind}>{label}</SortHeader> : <th scope="col">{label}</th>
  return <div className="table-wrap"><table className="stack-table marketing-table" aria-label="Changes"><thead><tr>{heading('change', 'Change')}{heading('record', 'Record')}<th scope="col">Details</th>{heading('when', 'Changed', 'date')}</tr></thead><tbody>
    {changes.map((item) => {
      const record = recordOf(item)
      return <tr key={`${item.change}-${item.session_id ?? item.request_id}`}>
        <td data-label="Change"><strong>{CHANGE_LABELS[item.change] ?? item.change}</strong></td>
        <td data-label="Record"><Link className="code table-link" href={item.session_id ? `/training/sessions/${item.session_id}` : `/marketing/requests/${item.request_id}`}>{record}</Link><span className="cell-title">{item.title}</span></td>
        <td data-label="Details">{item.starts_at ? item.change === 'moved' ? <>{item.was_at ? `Was ${day(item.was_at)}. ` : ''}Now {day(item.starts_at)}</> : `Starts ${day(item.starts_at)}` : null}{item.note ? <span className="cell-subtitle">{item.note}</span> : null}</td>
        <td data-label="Changed">{manilaTime(item.occurred_at)}{item.actor_name ? <span className="cell-subtitle">By {item.actor_name}</span> : null}</td>
      </tr>
    })}
  </tbody></table></div>
}
