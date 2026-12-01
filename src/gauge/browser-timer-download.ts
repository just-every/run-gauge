/// <reference types="vite/client" />
import { strToU8, zipSync } from 'fflate'
import manifest from '../../extensions/browser-timer/manifest.json?raw'
import popup from '../../extensions/browser-timer/popup.html?raw'
import script from '../../extensions/browser-timer/popup.mjs?raw'
import style from '../../extensions/browser-timer/popup.css?raw'
import issues from '../../extensions/browser-timer/issue.mjs?raw'

export function downloadBrowserTimer(headers: Record<string, string>, method: string) {
 const files = {'manifest.json':manifest,'popup.html':popup,'popup.mjs':script,'popup.css':style,'issue.mjs':issues}
 const archive = method === 'HEAD' ? null : zipSync(Object.fromEntries(
  Object.entries(files).map(([name, contents]) => [`gauge-browser-timer/${name}`, strToU8(contents)]),
 ))
 return new Response(archive, {headers:{...headers,'content-type':'application/zip','content-disposition':'attachment; filename="gauge-browser-timer.zip"'}})
}
