'use client'

import { useEffect } from 'react'

export default function Viewer({ markup }: { markup: string }) {
  useEffect(() => {
    void import('../src/main')
  }, [])
  // Only the checked-in template goes here. The viewer owns its DOM after hydration.
  return <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: markup }} />
}
