import type { Bindings } from '../auth.server'
import type { Value } from './model'
import type { Actor } from './store'
import { togglDestination } from './toggl-report'
import { decision, escape as e, form, input } from './ui-forms'

const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${e(value)}">`
const action = (verb: string) => `import:toggl:${verb}`

export async function togglSection(env: Bindings, a: Actor, preview?: Value) {
 if (a.role !== 'owner') return ''
 let html = '<section id="toggl-import"><h2>Toggl Track move-in</h2><p class="g-note">Upload a Detailed Report CSV with ISO dates and Improved duration. <a href="/move-in.html#toggl-track">See export instructions</a>.</p>'
 html += form(action('preview'), 'Review a Toggl Track report',
  input('togglCsv', 'Detailed Report CSV', '', 'file').replace('type="file"', 'type="file" accept=".csv,text/csv"') +
  input('account', 'Toggl Track workspace ID', preview?.settings.account) +
  input('leadEmail', 'Email of the user responsible for imported engagements', preview?.settings.leadEmail, 'email') +
  input('timezone', 'Report timezone', preview?.settings.timezone ?? a.timezone),
  undefined, 'Preview Toggl Track import')
 if (preview) {
  const labels: Record<string, string> = { clients: 'Clients', people: 'People', engagements: 'Engagements', tasks: 'Tasks', time: 'Time drafts' }
  const counts = Object.entries(preview.counts).map(([kind, count]) => `<li>${e(labels[kind])} · ${e(count)}</li>`).join('')
  const findings = preview.findings.length ? `<ul>${preview.findings.map((finding: string) => `<li>${e(finding)}</li>`).join('')}</ul>` : ''
  const duplicates = preview.duplicates.length ? `<p>Duplicate entries counted once. CSV lines ${e(preview.duplicates.join(', '))}.</p>` : ''
  const evidence = preview.evidenceColumns.length ? `<p>Source columns without native fields: ${e(preview.evidenceColumns.join(', '))}.</p>` : ''
  html += `<section class="g-card"><h3>Toggl Track preview</h3><p>Workspace ${e(preview.settings.account)} · ${e(preview.settings.timezone)} · Lead ${e(preview.settings.leadEmail)}</p><p>${e(preview.rows)} CSV rows · ${e(preview.totalSeconds)} unique worked seconds</p><ul>${counts}</ul>${duplicates}${evidence}${findings}</section>`
  if (preview.canApply) {
   html += form(action('create'), 'Apply reviewed Toggl Track report',
    hidden('package', JSON.stringify(preview.package)) + hidden('fingerprint', preview.fingerprint) +
    '<p class="g-note">Time arrives as drafts. Every imported entry is held from billing and no access is granted.</p>',
    undefined, 'Apply first Toggl Track batch')
  }
 }
 const jobs = (await env.DB.prepare('SELECT id,namespace,state,checkpoint,total FROM ik_jobs WHERE principal_id=? AND destination=? ORDER BY rowid DESC')
  .bind(a.session.operator.id, togglDestination).all<{ id: string; namespace: string; state: string; checkpoint: number; total: number }>()).results
 for (const job of jobs) {
  const row = { id: job.id, revision: '', value: job }
  const controls = ['queued', 'applying', 'failed', 'rolling_back', 'undoing'].includes(job.state)
   ? decision(action('resume'), 'Continue Toggl Track import', row, false, 'secondary')
   : ''
  const reverse = job.state === 'completed'
   ? decision(action('undo'), 'Undo untouched Toggl Track import', row, false, 'secondary')
   : ['queued', 'applying', 'failed'].includes(job.state) ? decision(action('rollback'), 'Roll back Toggl Track import', row, false, 'secondary') : ''
  html += `<article class="g-card"><h3>Toggl Track import · ${e(job.state.replaceAll('_', ' '))}</h3><p>${e(job.namespace)} · ${job.checkpoint} of ${job.total} records</p><div class="g-row-actions">${controls}${reverse}<a href="/api/gauge/imports/${e(job.id)}">Download original Toggl Track CSV and settings</a></div></article>`
 }
 return html + '</section>'
}
