import type { Bindings } from '../auth.server'
import type { Row } from './model'
import { decision, escape as e, form, input, table } from './ui-forms'
import { chip } from './ui-format'

export function savedFeedGrantForm(report: Row) {
 return '<div id="saved-report-feed" class="g-block">'
  + '<p>A read-only feed refreshes this saved report using its author’s current Gauge permissions. Editing the saved report requires a new grant.</p>'
  + form('reportfeed:grant', 'Read-only report feed', input('label', 'Feed label'), report, 'Grant feed access')
  + '<p><a href="/app/access#saved-report-feeds">Manage saved report feeds</a></p></div>'
}

export async function savedFeedRegister(env: Bindings, origin: string, created?: {label:string;path:string;token:string}) {
 const grants = (await env.DB.prepare(`SELECT f.id,f.label,f.report_id,f.report_revision,f.revoked_at,
  r.revision AS current_revision,json_extract(r.data,'$.name') AS report_name
  FROM g_saved_report_feeds f LEFT JOIN g_savedReports r ON r.id=f.report_id ORDER BY f.issued_at DESC,f.id`).all<{
   id:string;label:string;report_id:string;report_revision:string;revoked_at:number|null;current_revision:string|null;report_name:string|null
  }>()).results
 const rows = grants.map(grant => ({id:grant.id,revision:grant.report_revision,value:grant}))
 const issued = created?.token ? `<section class="g-card" role="status"><h2>Copy feed credential now</h2>
  <p>Gauge shows this credential once. Send it as an Authorization bearer header when polling the feed.</p>
  <label class="g-field g-field--wide"><span>Feed URL</span><input name="feedUrl" type="text" readonly value="${e(origin+created.path)}"></label>
  <label class="g-field g-field--wide"><span>Credential for ${e(created.label)}</span><input name="feedCredential" type="text" readonly value="${e(created.token)}"></label></section>` : ''
 return `<div id="saved-report-feeds" class="g-block">${issued}` + table('Saved report feeds', rows, [
  {label:'Label',line:1,wrap:true,cell:r=>e(r.value.label)},
  {label:'Saved report',line:2,wrap:true,cell:r=>r.value.report_name
   ? `<a href="/app/review?savedReport=${e(r.value.report_id)}#saved-report-feed">${e(r.value.report_name)}</a>`
   : 'Unavailable report'},
  {label:'Grant',line:3,cell:r=>chip(r.value.revoked_at!==null?'Revoked':r.value.current_revision!==r.revision?'Report changed':'Issued')},
 ],r=>r.value.revoked_at===null?decision('reportfeed:revoke','Revoke feed access',r,false,'secondary'):'',
 'Open a saved report in Review to grant feed access.') + '</div>'
}
