import { harvestTimeNote } from './ui-harvest-history'
// Time and approvals: the manual time (or correction) form, the persistent timer,
// and recorded work with each row's decisions on its exact revision.
import { type Actor, finance } from './store'
import type { Row, Value } from './model'
import { escape as e, input as i, area, select as s, check, form, decision, table, open } from './ui-forms'
import { localValue } from './form-input'
import { hours, day, chip, nameOf } from './ui-format'
import { activeDelegation, reviewSettings } from './time-review'
import { workDate } from './model'
import { timePolicySection, timeReviewSection, timesheetReminderSection } from './ui-time-policy'
import { timesheetSection } from './ui-timesheets'
import type { Report } from './ui-describe'
import { timerRunning } from './time'
import { issueLink } from '../../extensions/browser-timer/issue.mjs'
import { browserTimerDownload } from './browser-timer'

function issueNote(source: Value | null | undefined) {
 const issue = source?.kind === 'browser-timer' ? issueLink(source.issueUrl) : null
 return issue ? `<a class="g-link g-sub" href="${e(issue.url)}" rel="noreferrer">Linked issue · ${e(issue.host)}</a>` : ''
}

const recoveryModes = [
 { id:'keep',revision:'',value:{name:'Keep one interval'} },
 { id:'split',revision:'',value:{name:'Split at work-timezone midnight'} },
]

function runningTimer(a: Actor, report: Report, row: Row) {
 const d = report.data, v = row.value
 const overnight = workDate(Date.now(),v.timezone) !== v.workDate
 const started = localValue(v.start,v.timezone,true).replace('T',' ')
 const fields = `${s('mode','How to record the time',recoveryModes,undefined,'Choose an option')}
  <label class="g-field"><span>Actual stop date and time</span><input name="stopWallTime" type="datetime-local" step="1" required></label>
  ${i('stopOffset','UTC offset for a repeated clock hour (optional)','', 'text',false)}`
 return `<section class="g-card" data-timer-recovery="${e(a.session.operator.id)}:${e(row.id)}:${e(row.revision)}">
  <h2>${overnight ? 'Review overnight timer' : 'Running timer'}</h2>
  <p>${e(nameOf(d.people,v.personId))} · ${e(nameOf(d.engagements,v.engagementId))} · ${e(nameOf(d.tasks,v.taskId))}</p>
  <p>Started <time datetime="${new Date(v.start).toISOString()}">${e(started)}</time> (${e(v.timezone)}).</p>
  ${overnight ? '' : decision('timer:stop','Stop timer now',row)}
  <p>If you stopped while offline or forgot the timer, enter when work actually ended in ${e(v.timezone)}.</p>
  ${form('timer:recover','Confirm actual time',fields,row,'Confirm and save draft time','g-bare')}
  <p role="status" data-timer-status hidden></p>
  <details class="g-reveal" data-timer-discard><summary>Discard this timer</summary><p>Discarding ends the timer and removes the interval.</p>
   ${decision('timer:recover','Confirm discard',row,false,'secondary','<input type="hidden" name="mode" value="discard">')}
  </details>
 </section>`
}

function entryTimes(t: Value, zone: string, editing: boolean) {
 if (t.source?.clockInstants === 'not-supplied') return i('workDate', 'Work date', t.workDate, 'date') + i('durationSeconds', 'Actual duration (seconds)', t.durationSeconds, 'number')
 if (!editing) return i('startLocal', 'Start', '', 'datetime-local') + i('endLocal', 'End', '', 'datetime-local')
 return `<label class="g-field"><span>Start</span><input name="startWallTime" type="datetime-local" step="1" value="${e(localValue(t.start,zone,true))}" required></label>
  <label class="g-field"><span>End</span><input name="endWallTime" type="datetime-local" step="1" value="${e(localValue(t.end,zone,true))}" required></label>
  <details class="g-reveal g-field--wide"><summary>UTC offsets for a repeated clock hour</summary>
   ${i('startOffset','Start UTC offset (optional)','','text',false)}
   ${i('endOffset','End UTC offset (optional)','','text',false)}
  </details>`
}
import type { Bindings } from '../auth.server'
import { calendarInbox } from './calendar-evidence'

export async function timeSection(env: Bindings, a: Actor, report: Report, options: Value) {
 const d = report.data, row = d.time.find(r => r.id === options.edit), t = row?.value ?? {}
 const own = finance(a) || t.personId === a.personId, editable = !row || (own && !timerRunning(t) && ['draft', 'returned'].includes(t.status))
 const people = finance(a) ? d.people : d.people.filter(p => p.id === a.personId)
 const running = d.time.filter(r => timerRunning(r.value) && (finance(a) || r.value.personId === a.personId))
 let body = '<div class="g-titlebar"><h1>Time and approvals</h1></div><p class="g-lede">Record actual duration in an explicit work timezone. Approval fixes rates, rounding and the exact revision. Correct an approved entry with a reason before editing it.</p>'
 if (a.role === 'staff') body += `<p><a href="${browserTimerDownload}">Download the Chrome and Edge timer extension</a>. Unzip it, enable Developer mode in your browser’s extension manager and choose Load unpacked. Connect it with a browser timer credential from your Gauge owner, then open the popup on a permitted issue.</p>`
 body += '<section class="g-card"><h2>Desktop timer</h2><p>Use the same timer from your macOS menu bar or Windows tray. Extract the download and run <code>npm ci</code> followed by <code>npm start</code> with Node.js 22.12 or later. Ask your Gauge owner for a desktop timer credential for your assigned projects.</p><div class="g-actions"><a class="g-btn g-btn--primary" href="/app/time/desktop-timer.zip" download>Download Gauge Timer source package</a></div></section>'
 const zone = t.timezone ?? report.agency.timezone
 // Start and End are wall-clock times in the Work timezone below; the server adds its UTC offset.
 const forms = []
 if (editable) forms.push(form('time:save', row ? 'Correct time entry' : 'Manual time', s('engagementId', 'Engagement', d.engagements, t.engagementId) + s('personId', 'Person', people, t.personId ?? a.personId) + s('taskId', 'Task', d.tasks, t.taskId) + i('service', 'Service', t.service ?? 'Delivery') + entryTimes(t,zone,!!row) + i('timezone', 'Work timezone', zone) + area('notes', 'Work notes', t.notes) + check('billable', 'Billable', t.billable ?? reviewSettings(d.timePolicies[0]).serviceBillability[t.service??'Delivery'] ?? true), row, 'Save', 'g-card--form'))
 const available = people.filter(person => !running.some(r => r.value.personId === person.id))
 if (!running.length || available.length) forms.push(form('timer:start', 'Start persistent timer', s('engagementId', 'Engagement', d.engagements) + s('personId', 'Person', available, a.personId) + s('taskId', 'Task', d.tasks) + i('service', 'Service', 'Delivery') + i('timezone', 'Work timezone', report.agency.timezone) + area('notes', 'Work notes') + check('billable', 'Billable', reviewSettings(d.timePolicies[0]).serviceBillability.Delivery??true), undefined, 'Save', 'g-card--form'))
 if (running.length) body += running.map(r => runningTimer(a,report,r)).join('') + '<script defer src="/gauge-timer-recovery.js"></script>'
 body += timesheetReminderSection(report) + timeReviewSection(report) + timesheetSection(a,report,options,await calendarInbox(env,a)) + forms.join('')
 // Entries waiting for a decision come first, as on Review.
 const recorded = [...d.time.filter(r => r.value.status === 'submitted'), ...d.time.filter(r => r.value.status !== 'submitted')]
 body += table('Recorded work', recorded, [
  { label: 'Work date', size: 'date', line: 2, cell: r => open('time', r, day(r.value.workDate)) },
  { label: 'Person', size: 'name', line: 1, cell: r => e(nameOf(d.people, r.value.personId)) },
  { label: 'Engagement', line: 1, cell: r => e(nameOf(d.engagements, r.value.engagementId)) },
  { label: 'Task', wrap: true, line: 3, cell: r => `${e(nameOf(d.tasks, r.value.taskId))}${r.value.notes ? `<span class="g-sub">${e(r.value.notes)}</span>` : ''}${harvestTimeNote(r.value.source)}${issueNote(r.value.source)}` },
  { label: 'Duration', num: true, size: 'num', line: 2, cell: r => `${r.value.durationSeconds === null ? 'Timer running' : hours(r.value.durationSeconds)}${r.value.billable ? '' : ' <span class="g-tag">not billable</span>'}` },
  { label: 'Status', wrap: true, size: 'status', line: 2, cell: r => `${chip(r.value.status)}${r.value.source?.billingStatus === 'unknown' ? '<span class="g-sub">Billing held · source invoice status unknown</span>' : ''}${r.value.reviewNote ? `<span class="g-sub">${e(r.value.reviewNote)}</span>` : ''}` },
 ], r => {
  const self = finance(a) || r.value.personId === a.personId, lead = finance(a) || (a.role === 'lead' && d.engagements.some(x => x.id === r.value.engagementId && x.value.leadId === a.personId)) || d.timeDelegations.some(x=>activeDelegation(x,d.engagements.find(e=>e.id===r.value.engagementId)!,a,workDate(Date.now(),a.timezone),r.value.workDate)); let buttons = ''
  if (self && r.value.durationSeconds && ['draft', 'returned'].includes(r.value.status)) buttons += decision('time:submit', 'Submit exact revision', r)
  if (lead && r.value.status === 'submitted') buttons += decision('time:approve', 'Approve exact revision', r) + decision('time:return', 'Return for correction', r, true)
  if (lead && r.value.status === 'approved') buttons += decision('time:correct', 'Reopen with audited correction', r, true, 'quiet')
  return buttons + `<a class="g-link" href="/api/gauge/history/time/${e(r.id)}">Review revision history</a>`
 })
 body+=timePolicySection(a,report)
 return body
}
