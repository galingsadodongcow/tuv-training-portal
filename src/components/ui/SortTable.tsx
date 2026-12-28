'use client'

import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { LIST_ORDER } from '@/lib/listMemory'
import { columnChoices, firstDirection, orderValue, sortByKind, splitOrder, type Sortable, type SortChoice, type SortKind } from '@/lib/listState'

export interface SortColumn {
  label: ReactNode
  /** The value of a row this heading sorts by. Without it the heading is plain text, as above buttons. */
  sort?: string
  kind?: SortKind
  className?: string
  /** The name of the column in the "Sort by" list, when the label is not plain text or needs more words. */
  name?: string
}

/** One row as the server drew it, with the values it sorts by. */
export interface SortRow { id: string | number; sort: Record<string, Sortable>; row: ReactNode }

/**
 * The order a person chose, by table. A save or a page change builds a table again, and it keeps its order.
 * It is written on a click only, so the server never holds a choice.
 */
const chosen = new Map<string, string>()

function useOrder(name: string, rows: SortRow[], kinds: Record<string, SortKind>) {
  // A tab of the same page is another table, and it has an order of its own.
  const [held, setHeld] = useState(() => ({ name, order: chosen.get(name) ?? null }))
  if (held.name !== name) setHeld({ name, order: chosen.get(name) ?? null })
  const { order } = held
  // An open record beside the list shows its neighbours, and those follow the order on the page.
  useEffect(() => { window.dispatchEvent(new Event(LIST_ORDER)) }, [name, order])
  const { sort, dir } = splitOrder(order)
  const known = dir !== null && Object.hasOwn(kinds, sort)
  return {
    order: known ? order : null,
    sorted: known ? sortByKind(rows, (row) => row.sort[sort], kinds[sort], dir) : rows,
    choose: (next: string) => { chosen.set(name, next); setHeld({ name, order: next }) },
  }
}

function SortList({ order, usual, choices, onChoose, wide }: { order: string | null; usual?: string; choices: readonly SortChoice[]; onChoose: (order: string) => void; wide: boolean }) {
  const current = order ?? usual ?? ''
  const listed = choices.some(([value]) => value === current)
  return (
    <div className={`table-sort${wide ? ' table-sort-wide' : ''}`}><label className="field sort-field"><span>Sort by</span>
      <select value={current} onChange={(event) => onChoose(event.target.value)}>
        {usual ? null : <option value="">Usual order</option>}
        {choices.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        {listed || current === '' ? null : <option value={current}>Column heading</option>}
      </select>
    </label></div>
  )
}

/**
 * A table that is complete on the page and sorts at once, without a new page.
 * The server gives the rows in their usual order. A click on a heading or a choice in "Sort by" changes it.
 * "Sort by" shows on phones, where the headings are hidden. With `choices` it shows on every screen.
 */
export function SortTable({ name, columns, rows, usual, choices, extra = {}, className, wrapClassName, label, labelledBy, caption }: {
  /** Names the table for the order a person chose. Every table of the portal needs its own. */
  name: string
  columns: SortColumn[]
  rows: SortRow[]
  /** The order the rows arrive in, such as "date.desc". Left out when no single column describes it. */
  usual?: string
  /** The orders to offer above the table on every screen. */
  choices?: readonly SortChoice[]
  /** Values that sort the table without a column of their own. */
  extra?: Record<string, SortKind>
  className?: string
  wrapClassName?: string
  label?: string
  labelledBy?: string
  /** Says for screen readers what the table holds. */
  caption?: string
}) {
  const kinds: Record<string, SortKind> = { ...extra }
  for (const column of columns) if (column.sort) kinds[column.sort] = column.kind ?? 'text'
  const { order, sorted, choose } = useOrder(name, rows, kinds)
  const active = splitOrder(order ?? usual)
  const listed = choices ?? columns.flatMap((column) => column.sort ? columnChoices(column.sort, column.name ?? String(column.label), column.kind ?? 'text') : [])
  const stacked = className?.includes('stack-table')
  const several = rows.length > 1

  return (
    <>
      {several && (choices || stacked) ? <SortList order={order} usual={usual} choices={listed} onChoose={choose} wide={Boolean(choices)} /> : null}
      <div className={`table-wrap${wrapClassName ? ` ${wrapClassName}` : ''}`}><table className={className} aria-label={label} aria-labelledby={labelledBy}>
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead><tr>{columns.map((column, index) => {
          const { sort, kind = 'text' } = column
          if (!sort || !several) return <th key={sort ?? index} scope="col" className={column.className}>{column.label}</th>
          const on = active.sort === sort && active.dir !== null
          // Rank 0 is the highest priority, so "highest first" reads as falling, the way people say it.
          const next = on ? (active.dir === 'asc' ? 'desc' : 'asc') : firstDirection(kind)
          return (
            <th key={sort} scope="col" className={column.className} aria-sort={on ? (active.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
              <button type="button" className="sort-link" onClick={() => choose(orderValue({ sort, dir: next }))}>{column.label}<span className="sort-mark" aria-hidden="true">{on ? (active.dir === 'asc' ? '▲' : '▼') : '↕'}</span></button>
            </th>
          )
        })}</tr></thead>
        <tbody>{sorted.map((item) => <Fragment key={item.id}>{item.row}</Fragment>)}</tbody>
      </table></div>
    </>
  )
}

/** The same for a list that is no table: rows as cards or lines, with "Sort by" above them. */
export function SortedList({ name, rows, usual, choices, kinds, className }: { name: string; rows: SortRow[]; usual?: string; choices: readonly SortChoice[]; kinds: Record<string, SortKind>; className?: string }) {
  const { order, sorted, choose } = useOrder(name, rows, kinds)
  return (
    <>
      {rows.length > 1 ? <SortList order={order} usual={usual} choices={choices} onChoose={choose} wide /> : null}
      <ul className={className} role="list">{sorted.map((item) => <Fragment key={item.id}>{item.row}</Fragment>)}</ul>
    </>
  )
}
