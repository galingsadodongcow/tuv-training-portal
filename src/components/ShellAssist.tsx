'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { rememberList } from '@/lib/listMemory'

// The side panel of the calendar has its own question, so it is left out here.
const UNSAVED = 'form[data-dirty="true"]:not(.td-panel form)'

/**
 * What every page shares in the browser:
 * - a question before a link leaves entries behind that are not saved;
 * - the address of each list, for the way back from a record;
 * - one line of explanation after a page that the role does not open.
 */
export function ShellAssist() {
  const router = useRouter()
  const path = usePathname()
  const search = useSearchParams().toString()
  const dialog = useRef<HTMLDialogElement>(null)
  const [target, setTarget] = useState('')
  const refused = new URLSearchParams(search).has('refused')

  useEffect(() => { rememberList(path, search) }, [path, search])

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null
      // A link with data-open shows a record beside the page, so nothing is left behind.
      if (!link || link.target === '_blank' || link.hasAttribute('download') || link.dataset.open) return
      const next = new URL(link.href, window.location.href)
      const same = next.pathname === window.location.pathname && next.search === window.location.search
      if (next.origin !== window.location.origin || next.pathname.startsWith('/api/') || same) return
      if (!document.querySelector(UNSAVED)) return
      event.preventDefault()
      event.stopPropagation()
      setTarget(next.pathname + next.search + next.hash)
      dialog.current?.showModal()
    }
    const onLeave = (event: BeforeUnloadEvent) => { if (document.querySelector(UNSAVED)) event.preventDefault() }
    document.addEventListener('click', onClick, true)
    window.addEventListener('beforeunload', onLeave)
    return () => {
      document.removeEventListener('click', onClick, true)
      window.removeEventListener('beforeunload', onLeave)
    }
  }, [])

  return (
    <>
      {refused ? <p className="shell-note" role="status">Your role does not open that page. This is your start page. Ask an administrator if you need access.</p> : null}
      <dialog ref={dialog} className="leave-dialog" aria-labelledby="leave-title" aria-describedby="leave-text">
        <h2 id="leave-title">Leave without saving?</h2>
        <p id="leave-text">This page holds entries that are not saved. The portal keeps them in this browser tab, and the form offers them again when you come back.</p>
        <div className="button-row">
          <button type="button" className="button" autoFocus onClick={() => dialog.current?.close()}>Stay on this page</button>
          <button type="button" className="button button-secondary" onClick={() => { dialog.current?.close(); router.push(target) }}>Leave</button>
        </div>
      </dialog>
    </>
  )
}
