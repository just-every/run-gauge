import { strToU8, zipSync } from 'fflate'
import timerIcon from './desktop/timer.png?inline'
import macIcon from './desktop/timerTemplate.png?inline'
import macRetinaIcon from './desktop/timerTemplate@2x.png?inline'
import licence from '../../LICENSE?raw'

const sources = import.meta.glob('./desktop/*.{json,mjs,cjs,js,html,css,md}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

export function desktopTimerDownload(headers: Record<string, string>, head: boolean) {
 const folder = 'gauge-desktop-timer/'
 const files = Object.fromEntries(Object.entries(sources).map(([path, content]) => [folder + path.slice('./desktop/'.length), strToU8(content)]))
 files[folder + 'LICENSE'] = strToU8(licence)
 for (const [name, url] of [['timer.png', timerIcon], ['timerTemplate.png', macIcon], ['timerTemplate@2x.png', macRetinaIcon]]) {
  files[folder + name] = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), char => char.charCodeAt(0))
 }
 return new Response(head ? null : new Uint8Array(zipSync(files)), { headers: {
  ...headers, 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="gauge-desktop-timer.zip"',
 } })
}
