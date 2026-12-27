'use client'

import { useActionState, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { surveyLinksAction } from './actions'
import { NO_SURVEY_LINKS } from './surveyLinks'

/** One personal link per participant. New links show here once, because the portal keeps no copy. */
export function SurveyLinks({ sessionId, origin, people }: {
  sessionId: string
  origin: string
  people: { id: string; name: string; email: string | null; hasLink: boolean }[]
}) {
  const [state, action, pending] = useActionState(surveyLinksAction, NO_SURVEY_LINKS)
  const [copied, setCopied] = useState<{ of: typeof state; ok: boolean } | null>(null)
  const person = new Map(people.map((item) => [item.id, item]))
  const made = new Set(state.links.map((item) => item.participantId))
  const missing = people.filter((item) => !item.hasLink && !made.has(item.id)).length
  const holders = people.filter((item) => item.hasLink || made.has(item.id))
  const url = (token: string) => `${origin}/survey/${token}`
  // Tab separated, so a paste into Excel fills one row per person.
  const table = state.links.map((item) => [person.get(item.participantId)?.name ?? '', person.get(item.participantId)?.email ?? '', url(item.token)].join('\t')).join('\n')
  return (
    <div className="action-form">
      {missing ? <form action={action}><input type="hidden" name="session_id" value={sessionId} /><Button type="submit" disabled={pending}>{pending ? 'Working…' : `Make ${missing} link${missing === 1 ? '' : 's'}`}</Button></form> : null}
      {state.error ? <p className="alert alert-error" role="alert">{state.error}</p> : null}
      {state.message ? <p className="alert alert-success" role="status">{state.message}</p> : null}
      {state.links.length ? <>
        {state.links.map((item) => <label className="field" key={item.participantId}><span>{person.get(item.participantId)?.name ?? 'Participant'}</span><input value={url(item.token)} readOnly onFocus={(event) => event.currentTarget.select()} /></label>)}
        <Button className="button-secondary" type="button" onClick={() => navigator.clipboard.writeText(table).then(() => setCopied({ of: state, ok: true }), () => setCopied({ of: state, ok: false }))}>Copy names and links</Button>
        <p className="action-note" role="status">{copied?.of !== state ? 'Each link works once and for one person. Send each person only their own link.' : copied.ok ? 'Copied. Paste into Excel or your mail merge.' : 'Copy failed. Select each link and copy it.'}</p>
      </> : null}
      {holders.length ? <details><summary>Replace a lost link</summary><form action={action} className="action-form"><input type="hidden" name="session_id" value={sessionId} /><label className="field"><span>Participant</span><select name="participant_id" required defaultValue=""><option value="" disabled>Choose a person</option>{holders.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label><Button className="button-secondary" type="submit" disabled={pending}>Make a new link</Button><p className="action-note">The earlier link stops working. A used link is not replaced.</p></form></details> : null}
    </div>
  )
}
