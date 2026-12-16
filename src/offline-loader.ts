import Loader from './load.worker.ts?worker&inline'

export function createLoader() {
  return new Loader()
}
