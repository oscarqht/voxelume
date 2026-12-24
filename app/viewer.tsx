'use client'

import { useEffect, useRef, useState } from 'react'

export default function Viewer({ markup, hideUntilReady }: { markup: string; hideUntilReady: boolean }) {
  const shell = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const root = shell.current
    const startup = import('../src/main')
    if (hideUntilReady) {
      void startup.then(() => root?.style.removeProperty('visibility'), () => {
        setError(root?.querySelector('#status:not([hidden])')?.textContent || 'Voxelume could not start. Reload to try again.')
      })
    }
  }, [hideUntilReady])
  if (error) return <p role="alert">{error}</p>
  // Keep layout measurable for initialization without painting the standalone defaults.
  // Only the checked-in template goes here. The viewer owns its DOM after hydration.
  return <div ref={shell} style={{ display: 'contents', visibility: hideUntilReady ? 'hidden' : undefined }} dangerouslySetInnerHTML={{ __html: markup }} />
}
