export function createLoader() {
  return new Worker(new URL('./load.worker.ts', import.meta.url), { type: 'module' })
}
