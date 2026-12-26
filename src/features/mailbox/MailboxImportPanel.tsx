import { LEARNING_TYPE_LABELS } from '@/features/training/types'
import { EnquiryFacts, OrderFacts, formatMoney } from './facts'
import type { MailboxImport } from './types'

export function MailboxImportPanel({ record }: { record: MailboxImport }) {
  const { details, participants } = record
  return <section className="workspace-section" aria-labelledby="mailbox-import-title">
    <div className="section-heading"><div><h2 id="mailbox-import-title">{details.kind === 'order' ? 'Webshop order' : 'Online enquiry'}</h2><p>As written in the email.</p></div></div>
    {details.warnings.length ? <div className="alert alert-error" role="status">{details.warnings.map((warning) => <div key={warning}>{warning}</div>)}</div> : null}
    {details.kind === 'enquiry' ? <EnquiryFacts enquiry={details} receivedAt={record.received_at} /> : <>
      <OrderFacts order={details} receivedAt={record.received_at} />
      <div className="table-wrap form-spaced"><table><thead><tr><th>Course</th><th>Dates</th><th>Type</th><th>Participants</th><th>Net price</th><th>Gross price</th></tr></thead><tbody>{details.lines.map((line, index) => <tr key={index}>
        <td><span className="cell-title">{line.title}</span><span className="cell-subtitle">{line.eventNumber}</span></td>
        <td>{line.startsOn ? `${line.startsOn} to ${line.endsOn}` : 'Always available'}</td>
        <td>{line.deliveryType ? LEARNING_TYPE_LABELS[line.deliveryType] : 'Unknown'}</td>
        <td>{line.participantCount}{(participants[index + 1] ?? []).map((item, position) => <span className="cell-subtitle" key={position}>{item.name} · {item.email}{item.remark ? ` · ${item.remark}` : ''}</span>)}</td>
        <td>{formatMoney(line.netPrice)}</td>
        <td>{formatMoney(line.grossPrice)}</td>
      </tr>)}</tbody></table></div>
    </>}
  </section>
}
