import Link from 'next/link'
import type { NextStep } from './rules'

/** The one next step of a record, at the top of its page. */
export function NextStepBar({ step }: { step: NextStep }) {
  return (
    <div className="next-action" role="note" aria-label="Next step">
      <p><strong>Next step:</strong> {step.text}</p>
      {step.holder ? <span className="summary-chip">With {step.holder}</span> : null}
    </div>
  )
}

/** Shown in place of a bare "404" when a record is out of reach. */
export function RecordUnavailable({ what, backHref, backLabel }: { what: string; backHref: string; backLabel: string }) {
  return (
    <section className="workspace-section" aria-labelledby="unavailable-title">
      <h1 id="unavailable-title">This {what} is not available to you</h1>
      <p>The {what} belongs to a colleague, or the address is wrong. Ask the Sales owner or the Sales Supervisor for the details.</p>
      <p><Link className="button" href={backHref}>{backLabel}</Link></p>
    </section>
  )
}
