'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/Button'

export function CopyLink({ url }: { url: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  return (
    <div className="action-form">
      <label className="field"><span>Survey link</span><input value={url} readOnly onFocus={(event) => event.currentTarget.select()} /></label>
      <Button className="button-secondary" type="button" onClick={() => navigator.clipboard.writeText(url).then(() => setState('copied'), () => setState('failed'))}>Copy link</Button>
      <p className="action-note" role="status">{state === 'copied' ? 'Link copied.' : state === 'failed' ? 'Copy failed. Select the link and copy it.' : ''}</p>
    </div>
  )
}
