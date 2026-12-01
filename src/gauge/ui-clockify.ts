import type { Bindings } from '../auth.server'
import { clockifyDateFormats, clockifyDestination } from './clockify'
import type { Value } from './model'
import type { Actor } from './store'
import { hours } from './ui-format'
import { choices, decision, escape as e, form, input } from './ui-forms'

const action = (verb: string) => `import:clockify:${verb}`

export async function clockifySection(env: Bindings, a: Actor, options: Value) {
 if (a.role !== 'owner' || a.session.kind !== 'native') return ''
 const preview = options.moveInPreview?.provider === 'clockify' ? options.moveInPreview : undefined
 const settings = preview?.package
 let html = `<section id="clockify-import"><h2>Clockify move-in</h2><p class="g-note">In Clockify, open Reports → Detailed and export CSV with Full duration and rounding off. Enter the report viewer’s timezone and date format. Choose one person in the report to lead the imported engagements.</p><p><a href="/move-in.html#clockify-move-in">Read the Clockify move-in guide</a></p>`
 html += form(action('preview'), 'Upload Clockify Detailed Report',
  input('clockifyCsv', 'Clockify Detailed Report CSV', '', 'file').replace('type="file"', 'type="file" accept=".csv,text/csv"') +
  input('workspace', 'Clockify workspace ID', settings?.workspace) +
  input('timezone', 'Report timezone (IANA)', settings?.timezone ?? a.timezone) +
  choices('dateFormat', 'Report date format', [...clockifyDateFormats], settings?.dateFormat ?? clockifyDateFormats[0]) +
  input('leadEmail', 'Responsible lead’s Clockify email', settings?.leadEmail, 'email'), undefined, 'Preview Clockify import')
 if (preview) {
  const counts = preview.counts
  const duplicates = preview.duplicates as number[]
  html += `<section id="clockify-preview" class="g-card"><h3>Clockify preview</h3><p>${counts.rows} report rows → ${counts.time} time drafts, ${counts.clients} clients, ${counts.people} people, ${counts.engagements} engagements and ${counts.tasks} tasks.</p>
   ${preview.leadName ? `<p>Responsible lead for imported engagements: ${e(preview.leadName)}</p>` : ''}
   ${duplicates.length ? `<p>Skipped identical CSV records ${e(duplicates.join(', '))}.</p>` : ''}
   ${preview.findings.length ? `<ul role="alert">${preview.findings.map((finding: string) => `<li>${e(finding)}</li>`).join('')}</ul>` : ''}
   <div class="g-table"><table><caption>Imported time by engagement</caption><thead><tr><th scope="col">Client</th><th scope="col">Engagement</th><th scope="col">Entries</th><th scope="col">Hours</th></tr></thead><tbody>${preview.projects.map((project: Value) => `<tr><td>${e(project.client)}</td><td>${e(project.project)}</td><td>${project.entries}</td><td>${hours(project.seconds)}</td></tr>`).join('')}</tbody></table></div></section>`
  if (preview.canApply) html += form(action('create'), 'Apply reviewed Clockify import',
   `<p class="g-note">Time arrives as historical drafts. Gauge holds it from billing because the CSV leaves invoice status unknown. Imported people get no sign-in or grants.</p>
    <input type="hidden" name="package" value="${e(JSON.stringify(settings))}"><input type="hidden" name="fingerprint" value="${e(preview.fingerprint)}">`, undefined, 'Apply first Clockify batch')
 }
 const jobs = (await env.DB.prepare('SELECT id,namespace,state,checkpoint,total,error FROM ik_jobs WHERE principal_id=? AND destination=? ORDER BY rowid DESC')
  .bind(a.session.operator.id, clockifyDestination).all<{ id: string; namespace: string; state: string; checkpoint: number; total: number; error: string | null }>()).results
 for (const job of jobs) {
  const row = { id: job.id, revision: '', value: job }
  html += `<article class="g-card"><h3>Clockify import · ${e(job.state)}</h3><p>${e(job.namespace)} · ${job.checkpoint} of ${job.total} records</p>
   ${job.error ? `<p role="alert">${e(job.error)}</p>` : ''}<div class="g-row-actions">
   ${['queued', 'applying', 'failed', 'undoing', 'rolling_back'].includes(job.state) ? decision(action('resume'), 'Continue Clockify import', row, false, 'secondary') : ''}
   ${['queued', 'applying', 'failed', 'rolling_back'].includes(job.state) ? decision(action('rollback'), 'Roll back partial Clockify import', row, false, 'secondary') : ''}
   ${['completed', 'undoing'].includes(job.state) ? decision(action('undo'), 'Undo untouched Clockify import', row, false, 'secondary') : ''}
   <a href="/api/gauge/imports/${e(job.id)}">Download Clockify original and settings</a></div></article>`
 }
 return html + '</section>'
}
