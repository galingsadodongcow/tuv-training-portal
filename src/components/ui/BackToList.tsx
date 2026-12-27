'use client'

import Link from 'next/link'
import { useSyncExternalStore, type ReactNode } from 'react'
import { readLists, rememberedHref } from '@/lib/listMemory'

const subscribeToNothing = () => () => {}

/** A link to a list as this person left it: same filters, same page. */
export function BackToList({ href, children }: { href: string; children: ReactNode }) {
  const target = useSyncExternalStore(subscribeToNothing, () => rememberedHref(href, readLists()), () => href)
  return <Link href={target}>{children}</Link>
}
