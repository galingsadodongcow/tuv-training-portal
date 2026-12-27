import Link from 'next/link'
import { formatCalendarDay, manilaDateKey } from '@/features/delivery/calendar'
import { displaySessionNumber } from '@/features/delivery/rules'
import { manilaTime } from './MarketingFrame'
import { displayRequestNumber } from './rules'
import { CHANGE_LABELS, type MarketingChange } from './today'

const day = (value: string) => formatCalendarDay(manilaDateKey(value), { day: 'numeric', month: 'short', year: 'numeric' })

/** What changed, in words. A session line leads to the session, a request line to the request. */
export function ChangeTable({ changes }: { changes: MarketingChange[] }) {
  return <div className="table-wrap"><table className="stack-table marketing-table" aria-label="Changes"><thead><tr><th scope="col">Change</th><th scope="col">Record</th><th scope="col">Details</th><th scope="col">Changed</th></tr></thead><tbody>
    {changes.map((item) => {
      const record = item.session_id ? displaySessionNumber(item.record_number) : displayRequestNumber(item.record_number)
      return <tr key={`${item.change}-${item.session_id ?? item.request_id}`}>
        <td data-label="Change"><strong>{CHANGE_LABELS[item.change] ?? item.change}</strong></td>
        <td data-label="Record"><Link className="code table-link" href={item.session_id ? `/training/sessions/${item.session_id}` : `/marketing/requests/${item.request_id}`}>{record}</Link><span className="cell-title">{item.title}</span></td>
        <td data-label="Details">{item.starts_at ? item.change === 'moved' ? <>{item.was_at ? `Was ${day(item.was_at)}. ` : ''}Now {day(item.starts_at)}</> : `Starts ${day(item.starts_at)}` : null}{item.note ? <span className="cell-subtitle">{item.note}</span> : null}</td>
        <td data-label="Changed">{manilaTime(item.occurred_at)}{item.actor_name ? <span className="cell-subtitle">By {item.actor_name}</span> : null}</td>
      </tr>
    })}
  </tbody></table></div>
}
