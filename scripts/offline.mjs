// An additional double-clickable build with no network or server dependency.
import { readFileSync as read, writeFileSync, mkdirSync } from 'node:fs'
const data = (path, type) => `data:${type};base64,${read('dist/' + path).toString('base64')}`
const notices = ['three', 'fflate', '@comfyorg/fbx-exporter-three', 'lucide', '@fontsource-variable/inter', 'nbtify', 'mutf-8', 'gifenc', 'mediabunny']
  .map((name) => `${name}\n${read('node_modules/' + name + (name === 'gifenc' ? '/LICENSE.md' : '/LICENSE'), 'utf8')}`)
  .concat('Mediabunny source: https://github.com/Vanilagy/mediabunny')
  .join('\n\n')
const html = read('dist/index.html', 'utf8')
  .replace('id="ai-toggle"', 'id="ai-toggle" hidden')
  .replace(
    /<script [^>]*src="([^"]+)"[^>]*><\/script>/,
    (_, src) =>
      `<script type="module">${read('dist/' + src, 'utf8').replace(/<\/script/gi, '<\\/script')}</script>`,
  )
  .replace(
    /<link rel="stylesheet" [^>]*href="([^"]+)"[^>]*>/,
    (_, src) =>
      `<style>${read('dist/' + src, 'utf8').replace(/url\(([^)]+\.woff2)\)/g, (_, font) => `url(${data(font, 'font/woff2')})`)}</style>`,
  )
  .replaceAll('./mark.svg', data('mark.svg', 'image/svg+xml'))
  .replace('./Sakura%20Cottage.schem', data('Sakura Cottage.schem', 'application/octet-stream'))
mkdirSync('outputs', { recursive: true })
writeFileSync('outputs/Voxelume.html', html + '\n<!--\n' + notices.replaceAll('-->', '-- >') + '\n-->')
writeFileSync('dist/THIRD-PARTY.txt', notices)
