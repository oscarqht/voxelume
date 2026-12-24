import { readFile } from 'node:fs/promises'
import Viewer from './viewer'

export default async function Page({ searchParams }: PageProps<'/'>) {
  const { model, viewer } = await searchParams
  // The library takes precedence over ?viewer when a model is selected.
  const standalone = viewer !== undefined && !(Array.isArray(model) ? model[0] : model)
  // Share the static viewer markup with the standalone offline build.
  const template = await readFile('index.html', 'utf8')
  return <Viewer markup={template.split('<body>')[1].split('</body>')[0]} hideUntilReady={!standalone} />
}
