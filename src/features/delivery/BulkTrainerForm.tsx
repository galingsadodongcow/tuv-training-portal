'use client'

import Link from 'next/link'
import { useState, useTransition, type ReactNode } from 'react'
import { bulkTrainerAction } from './actions'
import { BULK_LABEL, BULK_LIMIT, bulkSummary, type BulkResult } from './bulkTrainer'
import { SortTable } from '@/components/ui/SortTable'

export interface BulkRow { id: string; updatedAt: string; number: string; course: string; startsAt: string; day: string; time: string; place: string; trainer: string | null }

const STATUS = { ready: 'status-active', assigned: 'status-active', already: 'status-inactive', conflict: 'status-returned' } as const

/** Choose sessions, check them, then save the ones that pass. A changed choice needs a new check. */
export function BulkTrainerForm({ trainerId, trainerName, rows, intro, empty }: { trainerId: string; trainerName: string; rows: BulkRow[]; intro: string; empty: ReactNode }) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [answer, setAnswer] = useState<{ results: BulkResult[]; rows: BulkRow[]; committed: boolean } | null>(null)
  const [error, setError] = useState('')
  const [pending, start] = useTransition()

  const choose = (next: Set<string>) => { setChosen(next); setAnswer(null); setError('') }
  const toggle = (id: string) => { const next = new Set(chosen); if (!next.delete(id)) next.add(id); choose(next) }
  const all = rows.length > 0 && rows.every((row) => chosen.has(row.id))
  const ready = answer && !answer.committed ? answer.rows.filter((row) => answer.results.some((result) => result.sessionId === row.id && result.outcome === 'ready')) : []

  function send(sent: BulkRow[], commit: boolean) {
    setError('')
    start(async () => {
      try {
        const reply = await bulkTrainerAction(trainerId, sent.map((row) => ({ id: row.id, updated_at: row.updatedAt })), commit)
        start(() => {
          if (!reply.ok) { setError(reply.message); return }
          // The save goes out with the ready sessions only. The summary keeps the refused ones of the check.
          const earlier = commit ? answer?.results.filter((result) => result.outcome !== 'ready') ?? [] : []
          setAnswer({ results: [...reply.results, ...earlier], rows: commit ? answer?.rows ?? sent : sent, committed: commit })
          if (commit) setChosen(new Set())
        })
      } catch {
        start(() => setError(commit ? 'No answer from the server. Some sessions are possibly saved. Reload the page before you try again.' : 'Not checked. The server did not answer. Check your connection and try again.'))
      }
    })
  }

  return (
    <>
      {error ? <div className="alert alert-error" role="alert">{error}</div> : null}
      {answer ? (
        <section className="workspace-section" aria-labelledby="bulk-result-title">
          <div className="section-heading">
            <div><h2 id="bulk-result-title">{answer.committed ? 'Result' : 'Check'} for {trainerName}</h2><p role="status">{bulkSummary(answer.results, answer.committed)}</p></div>
            <div className="button-row">
              {!answer.committed && ready.length ? <button type="button" className="button" disabled={pending} aria-busy={pending} onClick={() => send(ready, true)}>{pending ? 'Saving…' : `Assign ${ready.length} session${ready.length === 1 ? '' : 's'}`}</button> : null}
              <button type="button" className="button button-secondary" disabled={pending} onClick={() => setAnswer(null)}>{answer.committed ? 'Close' : 'Change the choice'}</button>
            </div>
          </div>
          <SortTable name="bulk-trainer-result" className="stack-table" caption="Every chosen session with its result and the reason." columns={[{ label: 'Session', sort: 'session' }, { label: 'Date', sort: 'date', kind: 'due' }, { label: 'Delivery', sort: 'delivery' }, { label: 'Result', sort: 'result' }, { label: 'Reason' }]} rows={answer.results.map((result) => {
              const row = answer.rows.find((item) => item.id === result.sessionId)
              return { id: result.sessionId, sort: { session: row?.course, date: row?.startsAt, delivery: row?.place, result: BULK_LABEL[result.outcome] }, row: (<tr>
                <td data-label="Session"><Link className="cell-title" href={`/training/sessions/${result.sessionId}`}>{row?.number ?? 'Session'}</Link><span className="cell-subtitle">{row?.course}</span></td>
                <td data-label="Date">{row?.day}<span className="cell-subtitle">{row?.time}</span></td>
                <td data-label="Delivery">{row?.place}</td>
                <td data-label="Result"><span className={`status ${STATUS[result.outcome]}`}>{BULK_LABEL[result.outcome]}</span></td>
                <td data-label="Reason">{result.reason ? `${result.reason}.` : null}{result.note ? <span className="cell-warning">{result.note}</span> : null}{!result.reason && !result.note ? '—' : null}</td>
              </tr>) }
            })} />
        </section>
      ) : rows.length === 0 ? empty : (
        <>
        <p className="muted">{intro}</p>
        <SortTable name="bulk-trainer-sessions" className="stack-table" caption={`Sessions to choose for ${trainerName}.`} columns={[{ label: <label className="check-cell"><input type="checkbox" checked={all} onChange={() => choose(all ? new Set() : new Set(rows.map((row) => row.id)))} /> <span className="sr-only">Choose every session in this list</span></label> }, { label: 'Session', sort: 'session' }, { label: 'Date', sort: 'date', kind: 'due' }, { label: 'Delivery', sort: 'delivery' }, { label: 'Trainer now', sort: 'trainer' }]} usual="date.asc" rows={rows.map((row) => ({ id: row.id, sort: { session: row.course, date: row.startsAt, delivery: row.place, trainer: row.trainer }, row: (<tr>
              <td data-label="Choose"><label className="check-cell"><input type="checkbox" checked={chosen.has(row.id)} onChange={() => toggle(row.id)} /> <span className="sr-only">Choose {row.number}</span></label></td>
              <td data-label="Session"><Link className="cell-title" href={`/training/sessions/${row.id}`}>{row.number}</Link><span className="cell-subtitle">{row.course}</span></td>
              <td data-label="Date">{row.day}<span className="cell-subtitle">{row.time}</span></td>
              <td data-label="Delivery">{row.place}</td>
              <td data-label="Trainer now">{row.trainer ?? <span className="muted">None</span>}</td>
            </tr>) }))} />
        </>
      )}
      {!answer && rows.length ? <div className="button-row bulk-bar">
        <button type="button" className="button" disabled={pending || chosen.size === 0 || chosen.size > BULK_LIMIT} aria-busy={pending} onClick={() => send(rows.filter((row) => chosen.has(row.id)), false)}>{pending ? 'Checking…' : `Check ${chosen.size || ''} session${chosen.size === 1 ? '' : 's'}`.replace('  ', ' ')}</button>
        <p className="form-help">{chosen.size === 0 ? 'Choose the sessions first. The box in the header chooses the whole list.' : 'The check saves nothing.'}</p>
      </div> : null}
    </>
  )
}
