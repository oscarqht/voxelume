import { readFile } from 'node:fs/promises'
import Viewer from './viewer'

export default async function Page() {
  // Share the static viewer markup with the standalone offline build.
  const template = await readFile('index.html', 'utf8')
  return <Viewer markup={template.split('<body>')[1].split('</body>')[0]} />
}
