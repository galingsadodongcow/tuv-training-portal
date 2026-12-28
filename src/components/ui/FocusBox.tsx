import Link from 'next/link'
import type { ReactNode } from 'react'

export interface Figure { key: string; label: string; value: number; href: string; current?: boolean; urgent?: boolean }

/** The record to start with, with the one solid button of the page. */
export interface FirstItem {
  title: string
  what: string
  context?: string | null
  why: string
  action: string
  href: string
  /** Names the record as "order:<id>" when the button opens it beside the list. */
  open?: string
}

/** The head of a work list in one box: figures that filter the list, and the one thing to do first. */
export function FocusBox({ label, figures, first, children }: { label: string; figures: Figure[]; first?: FirstItem; children?: ReactNode }) {
  return (
    <div className="focus-box">
      <div className="focus-figures">
        <nav className="figures" aria-label={label}>
          {figures.map((item) => {
            const text = <><strong>{item.value}</strong> <span>{item.label}</span></>
            // A figure of zero opens an empty list, so it is text, unless it is the open view.
            return item.value > 0 || item.current
              ? <Link key={item.key} className={`figure${item.urgent && item.value ? ' figure-urgent' : ''}`} aria-current={item.current ? 'true' : undefined} href={item.href} scroll={false}>{text}</Link>
              : <span key={item.key} className="figure figure-empty">{text}</span>
          })}
        </nav>
        {children}
      </div>
      {first ? <section className="focus-first" aria-labelledby="focus-first-title">
        <h2 id="focus-first-title">{first.title}</h2>
        <p><strong>{first.what}</strong>{first.context ? ` · ${first.context}` : ''}</p>
        <p>{first.why}</p>
        <Link className="button" href={first.href} data-open={first.open} aria-label={`${first.action}, ${first.title.toLowerCase()}: ${first.what}`}>{first.action}</Link>
      </section> : null}
    </div>
  )
}
