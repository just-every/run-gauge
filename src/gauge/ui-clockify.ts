import type { Bindings } from '../auth.server'
import type { ClockifyProgress } from './clockify-progress'
import { clockifyDateFormats, clockifyDestination } from './clockify'
import type { Value } from './model'
import type { Actor } from './store'
import { hours } from './ui-format'
import { check, choices, decision, escape as e, form, input } from './ui-forms'

const action = (verb: string) => `import:clockify:${verb}`
const fullDuration = (seconds: number) => [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(value => String(value).padStart(2, '0')).join(':')

export async function clockifySection(env: Bindings, a: Actor, options: Value) {
 if (a.role !== 'owner') return ''
 if (a.session.kind !== 'native') return `<section id="clockify-import"><h2>Clockify move-in</h2><p>Use a native owner session to upload a report. In a local checkout, stop dev with <code>rer dev --stop</code>, start <code>rer preview</code> and open its private <code>RER_OWNER_OPEN</code> link. Then return to Imports.</p></section>`
 const preview = options.moveInPreview?.provider === 'clockify' ? options.moveInPreview : undefined
 const settings = preview?.package
 let html = `<section id="clockify-import"><h2>Clockify move-in</h2><p class="g-note">Export an unfiltered Detailed Report from Clockify with Full duration and rounding off. Copy the entry count and durations independently from Clockify for those dates.</p><p><a href="/move-in.html#clockify-move-in">Read the Clockify move-in guide</a></p>`
 html += form(action('preview'), 'Upload Clockify Detailed Report',
  input('clockifyCsv', 'Clockify Detailed Report CSV', '', 'file').replace('type="file"', 'type="file" accept=".csv,text/csv"') +
  input('workspace', 'Clockify workspace ID', settings?.workspace) +
  input('timezone', 'Report timezone (IANA)', settings?.timezone ?? a.timezone) +
  choices('dateFormat', 'Report date format', [...clockifyDateFormats], settings?.dateFormat ?? clockifyDateFormats[0]) +
  input('leadEmail', 'Responsible lead’s Clockify email', settings?.leadEmail, 'email') +
  input('from', 'Report start date', settings?.from, 'date') +
  input('to', 'Report end date', settings?.to, 'date') +
  input('entryCount', 'Clockify entry count', settings?.entryCount, 'number') +
  input('worked', 'Clockify worked duration (HH:MM:SS)', settings?.worked) +
  input('billableDuration', 'Clockify billable duration (HH:MM:SS)', settings?.billableDuration) +
  check('administrator', 'I exported with Clockify administrator access', settings?.administrator) +
  check('unfiltered', 'The export includes all entries for these dates', settings?.unfiltered), undefined, 'Preview Clockify import')
 if (preview) {
  const counts = preview.counts
  const duplicates = preview.duplicates as number[]
  const prior = preview.previouslyImported as number[]
  html += `<section id="clockify-preview" class="g-card"><h3>Clockify preview</h3><p>${counts.rows} report rows → ${counts.time} distinct time entries, ${counts.clients} clients, ${counts.people} people, ${counts.engagements} engagements and ${counts.tasks} tasks.</p>
   <p>${fullDuration(preview.totals.workedSeconds)} worked · ${fullDuration(preview.totals.billableSeconds)} marked billable in Clockify</p>
   ${preview.leadName ? `<p>Responsible lead for imported engagements: ${e(preview.leadName)}</p>` : ''}
   ${duplicates.length ? `<p>Skipped identical CSV records ${e(duplicates.join(', '))}.</p>` : ''}
   ${prior.length ? `<p>Previously imported time records: ${e(prior.join(', '))}.</p>` : ''}
   <p>Original CSV fields retained as evidence: ${e(preview.evidenceColumns.join(', '))}.</p>
   ${preview.findings.length ? `<ul role="alert">${preview.findings.map((finding: string) => `<li>${e(finding)}</li>`).join('')}</ul>` : ''}
   <div class="g-table"><table><caption>Imported time by engagement</caption><thead><tr><th scope="col">Client</th><th scope="col">Engagement</th><th scope="col">Entries</th><th scope="col">Hours</th></tr></thead><tbody>${preview.projects.map((project: Value) => `<tr><td>${e(project.client)}</td><td>${e(project.project)}</td><td>${project.entries}</td><td>${hours(project.seconds)}</td></tr>`).join('')}</tbody></table></div></section>`
  if (preview.canApply) html += form(action('create'), 'Apply reviewed Clockify import',
   `<p class="g-note">Time arrives as historical drafts. Gauge holds it from billing because the CSV leaves invoice status unknown. Imported people get no sign-in or grants.</p>
    <input type="hidden" name="package" value="${e(JSON.stringify(settings))}"><input type="hidden" name="fingerprint" value="${e(preview.fingerprint)}">`, undefined, 'Apply first Clockify batch')
 }
 const jobs = (await env.DB.prepare(`
  SELECT j.id,j.namespace,j.state,j.checkpoint,j.total,j.fence,j.error,r.request_key,r.action,r.start_fence
  FROM ik_jobs j LEFT JOIN g_clockify_requests r ON r.job_id=j.id AND r.principal_id=j.principal_id AND r.result IS NULL
  WHERE j.principal_id=? AND j.destination=? ORDER BY j.rowid DESC
 `).bind(a.session.operator.id, clockifyDestination).all<{
  id: string; namespace: string; state: string; checkpoint: number; total: number; fence: number; error: string | null
  request_key: string | null; action: ClockifyProgress | null; start_fence: number | null
 }>()).results
 for (const job of jobs) {
  const row = { id: job.id, revision: String(job.fence), value: job }
  const controls = job.action
   ? decision(action(job.action), 'Retry pending Clockify batch', { ...row, revision: String(job.start_fence) }, false, 'secondary', '', job.request_key!)
   : [
    ['queued', 'applying', 'failed', 'undoing', 'rolling_back'].includes(job.state) ? decision(action('resume'), 'Continue Clockify import', row, false, 'secondary') : '',
    ['queued', 'applying', 'failed', 'rolling_back'].includes(job.state) ? decision(action('rollback'), 'Roll back partial Clockify import', row, false, 'secondary') : '',
    ['completed', 'undoing'].includes(job.state) ? decision(action('undo'), 'Undo untouched Clockify import', row, false, 'secondary') : '',
   ].join('')
  html += `<article class="g-card"><h3>Clockify import · ${e(job.state)}</h3><p>${e(job.namespace)} · ${job.checkpoint} of ${job.total} records</p>
   ${job.error ? `<p role="alert">${e(job.error)}</p>` : ''}<div class="g-row-actions">
   ${controls}<a href="/api/gauge/imports/${e(job.id)}?format=clockify-csv">Download original Clockify CSV</a>
   <a href="/api/gauge/imports/${e(job.id)}">Download Clockify original and settings</a></div></article>`
 }
 return html + '</section>'
}
