import type { Bindings } from '../auth.server'
import type { Value } from './model'
import type { Actor } from './store'
import { togglDestination, togglDuration } from './toggl-report'
import { togglStepKey } from './toggl-import'
import { escape as e, form, input } from './ui-forms'

const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${e(value)}">`
const action = (verb: string) => `import:toggl:${verb}`

export async function togglSection(env: Bindings, a: Actor, preview?: Value) {
 if (a.role !== 'owner') return ''
 let html = '<section id="toggl-import"><h2>Toggl Track move-in</h2><p class="g-note">Upload a Detailed Report CSV with ISO dates and Improved duration. <a href="/move-in.html#toggl-track">See export instructions</a>.</p>'
 html += form(action('preview'), 'Review a Toggl Track report',
  input('togglCsv', 'Detailed Report CSV', '', 'file').replace('type="file"', 'type="file" accept=".csv,text/csv"') +
  input('account', 'Toggl Track workspace ID', preview?.settings.account) +
  input('leadEmail', 'Email of the user responsible for imported engagements', preview?.settings.leadEmail, 'email') +
  input('timezone', 'Report timezone', preview?.settings.timezone ?? a.timezone) +
  input('from', 'Report start date', preview?.settings.from, 'date') +
  input('to', 'Report end date', preview?.settings.to, 'date') +
  input('expectedRows', 'Time entries shown in Toggl Track', preview?.settings.controls.rows, 'number') +
  input('expectedWorked', 'Worked total in Toggl Track (HH:MM:SS)', preview?.settings.controls.worked) +
  input('expectedBillable', 'Billable total in Toggl Track (HH:MM:SS)', preview?.settings.controls.billable) +
  `<label class="g-check"><input type="checkbox" name="sourceAdmin" required${preview?.settings.sourceAdmin ? ' checked' : ''}><span>A workspace administrator exported every entry for these dates with filters cleared and rounding off.</span></label>`,
  undefined, 'Preview Toggl Track import').replace('action="/app/action"', 'action="/app/action#toggl-import"')
 if (preview) {
  const labels: Record<string, string> = { clients: 'Clients', people: 'People', engagements: 'Engagements', tasks: 'Tasks', time: 'Time drafts' }
  const counts = Object.entries(preview.counts).map(([kind, count]) => `<li>${e(labels[kind])} · ${preview.canApply ? `${e(Number(count) - preview.reused[kind])} to create` : `${e(count)} mapped`} · ${e(preview.reused[kind])} already imported</li>`).join('')
  const findings = preview.findings.length ? `<div role="alert"><p>Resolve these findings before applying.</p><ul>${preview.findings.map((finding: string) => `<li>${e(finding)}</li>`).join('')}</ul></div>` : ''
  const duplicates = preview.duplicates.length ? `<p>Duplicate entries counted once. CSV lines ${e(preview.duplicates.join(', '))}.</p>` : ''
  const evidence = preview.evidenceColumns.length ? `<p>Columns retained in the original CSV only: ${e(preview.evidenceColumns.join(', '))}.</p>` : ''
  const internal = preview.internalBillableLines.length ? `<p>Clientless time becomes internal and nonbillable in Gauge. Original billable flags remain in source evidence for CSV lines ${e(preview.internalBillableLines.join(', '))}.</p>` : ''
  const totals = preview.breakdown.map((row: Value) => `<tr><th scope="row">${e(row.client ?? 'Clientless')}</th><td>${e(row.month)}</td><td>${e(row.rows)}</td><td>${togglDuration(row.workedSeconds)}</td><td>${togglDuration(row.billableSeconds)}</td></tr>`).join('')
  html += `<section class="g-card"><h3>Toggl Track preview</h3><p>Workspace ${e(preview.settings.account)} · ${e(preview.settings.timezone)} · Lead ${e(preview.settings.leadEmail)}</p><p>${e(preview.settings.from)} to ${e(preview.settings.to)} · ${e(preview.rows)} CSV rows · ${togglDuration(preview.totals.workedSeconds)} worked · ${togglDuration(preview.totals.billableSeconds)} billable</p><p>${togglDuration(preview.totalSeconds)} worked after duplicate rows are removed.</p><ul>${counts}</ul>${duplicates}${evidence}${internal}${findings}<details><summary>Source totals by client and month</summary><div class="g-table"><table><thead><tr><th>Client</th><th>Month</th><th>Entries</th><th>Worked</th><th>Billable</th></tr></thead><tbody>${totals}</tbody></table></div></details></section>`
  if (preview.canApply) {
   html += form(action('create'), 'Apply reviewed Toggl Track report',
    hidden('package', JSON.stringify(preview.package)) + hidden('fingerprint', preview.fingerprint) +
    '<p class="g-note">Time arrives as drafts. Every imported entry is held from billing and no access is granted.</p>',
    undefined, 'Apply first Toggl Track batch')
  }
 }
 const jobs = (await env.DB.prepare('SELECT id,namespace,state,checkpoint,total,fence FROM ik_jobs WHERE principal_id=? AND destination=? ORDER BY rowid DESC')
  .bind(a.session.operator.id, togglDestination).all<{ id: string; namespace: string; state: string; checkpoint: number; total: number; fence: number }>()).results
 for (const job of jobs) {
  const step = (verb: string, label: string) => `<form class="g-decide" method="post" action="/app/action" enctype="multipart/form-data">${hidden('action', action(verb))}${hidden('id', job.id)}${hidden('state', job.state)}${hidden('revision', String(job.fence))}${hidden('key', togglStepKey(job.id, verb, job.state, job.fence))}<button class="g-btn g-btn--secondary">${e(label)}</button></form>`
  const controls = ['queued', 'applying', 'failed', 'rolling_back', 'undoing'].includes(job.state)
   ? step('resume', 'Continue Toggl Track import')
   : ''
  const reverse = job.state === 'completed'
   ? step('undo', 'Undo untouched Toggl Track import')
   : ['queued', 'applying', 'failed'].includes(job.state) ? step('rollback', 'Roll back Toggl Track import') : ''
  html += `<article class="g-card"><h3>Toggl Track import · ${e(job.state.replaceAll('_', ' '))}</h3><p>${e(job.namespace)} · ${job.checkpoint} of ${job.total} records</p><div class="g-row-actions">${controls}${reverse}<a href="/api/gauge/imports/${e(job.id)}?file=csv">Download original CSV</a><a href="/api/gauge/imports/${e(job.id)}">Download CSV and review settings (JSON)</a></div></article>`
 }
 return html + '</section>'
}
