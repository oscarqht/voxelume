import { fileURLToPath } from 'node:url'

// Vite is only used to package the single-file offline viewer.
export default {
  resolve: { alias: { './loader.ts': fileURLToPath(new URL('./src/offline-loader.ts', import.meta.url)) } },
}
