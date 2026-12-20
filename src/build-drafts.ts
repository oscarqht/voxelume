import type { Plan } from './generation.ts'
import type { Checkpoint } from './sections.ts'

export type BuildDraft = {
  text: string
  refs: string[]
  state: Checkpoint
  base?: Plan
  error?: string
  partial?: { plan: Plan; file: File }
  ready?: { plan: Plan; file: File; reply: string }
  candidate?: Plan
}

// Structured cloning preserves Files and imported binary metadata. Resolve only
// on transaction completion: a successful put can still abort on quota limits.
export function buildDraft(id: string, value?: BuildDraft | null): Promise<BuildDraft | undefined> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('voxelume-build-drafts', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('drafts')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      try {
        const tx = db.transaction('drafts', value === undefined ? 'readonly' : 'readwrite')
        const store = tx.objectStore('drafts')
        const request = value === undefined ? store.get(id) : value === null ? store.delete(id) : store.put(value, id)
        tx.oncomplete = () => resolve(value === undefined ? request.result : undefined)
        tx.onabort = () => reject(tx.error)
      } catch (error) { reject(error) }
      finally { db.close() }
    }
  })
}
