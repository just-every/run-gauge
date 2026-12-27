import { harvestTimeNote } from './ui-harvest-history'
// Time and approvals: the manual time (or correction) form, the persistent timer,
// and recorded work with each row's decisions on its exact revision.
import { type Actor, finance } from './store'
import type { Row, Value } from './model'
import { escape as e, input as i, duration, area, select as s, check, form, decision, table, open } from './ui-forms'
import { localValue, offsetMinutes } from './form-input'
import { elapsed, day, chip, nameOf } from './ui-format'
import { activeDelegation, reviewSettings } from './time-review'
import { workDate } from './model'
import { timePolicySection, timeReviewSection } from './ui-time-policy'
import { editTimeLink, sheetFields, timeTasks, timesheetSection } from './ui-timesheets'
import type { Report } from './ui-describe'

function clockField(name: string, label: string, ms: number | null, zone: string) {
 const offset = ms == null ? '' : `<input type="hidden" name="${name}Offset" value="${offsetMinutes(ms,zone)}">`
 return `${offset}<label class="g-field"><span>${label}</span><input name="${name}Local" type="datetime-local" step="any" value="${e(localValue(ms,zone,true))}" required></label>`
}

function intervalLabel(v: Value) {
 if (v.start == null || !v.timezone) return ''
 const start = localValue(v.start, v.timezone, true), end = localValue(v.end, v.timezone, true)
 const finish = end.slice(0,10) === start.slice(0,10) ? end.slice(11) : end.replace('T', ' ')
 return `${start.slice(11)}${end ? '–' + finish : ''} ${v.timezone}`
}

function roundedTime(v: Value) {
 return v.billable && v.status === 'approved' && v.economics?.mode === 'hourly' && v.economics.roundedBillingSeconds != null
  ? elapsed(v.economics.roundedBillingSeconds) + ' rounded' : ''
}

export function timeHistorySummary(v: Value, data: Report['data']) {
 return [day(v.workDate), intervalLabel(v), nameOf(data.tasks,v.taskId), v.service,
  v.durationSeconds == null ? 'Timer running' : elapsed(v.durationSeconds),
  v.billable ? 'billable' : 'not billable', roundedTime(v), v.notes, v.reviewNote].filter(Boolean).map(e).join(' · ')
}

// Packet lines are already restricted to finance. Adjustments refer back to
// earlier work and never reserve another interval. A slice holds its own range.
function packetNotes(data: Report['data']) {
 const notes = new Map<string,string>()
 const slices = new Map(data.timeSlices.map(s => [s.id,s]))
 for (const {value: packet} of data.packets) {
  if (packet.correctsPacketId || packet.status === 'cancelled') continue
  for (const line of packet.lines) {
   if (line.kind !== 'time' && line.kind !== 'timeSlices') continue
   const slice = line.kind === 'timeSlices' ? slices.get(line.sourceId) : undefined
   if (line.kind === 'timeSlices' && slice?.revision !== line.sourceRevision) continue
   const revision = slice ? slice.value.sourceRevision : line.sourceRevision
   const id = slice ? slice.value.sourceId : line.sourceId
   const key = `${id}:${revision}`, quantity = slice ? slice.value.durationSeconds : line.roundedBillingSeconds
   const status = packet.status === 'draft' ? 'Included in draft' : 'In approved packet'
   const note = `${status} “${e(packet.title)}” · ${elapsed(quantity)} billing time${slice ? ' (portion)' : ''}. Already reserved.`
   notes.set(key, (notes.get(key) ?? '') + `<span class="g-sub">${note}</span>`)
  }
 }
 return (r: Row) => notes.get(`${r.id}:${r.revision}`) ?? ''
}

export function timeSection(a: Actor, report: Report, options: Value) {
 const d = report.data, row = d.time.find(r => r.id === options.edit), t = row?.value ?? {}
 const own = finance(a) || t.personId === a.personId
 const editable = row && own && t.durationSeconds != null && ['draft', 'returned'].includes(t.status)
 const people = finance(a) ? d.people : d.people.filter(p => p.id === a.personId)
 const tasks = timeTasks(d), context = sheetFields(report, options), reserved = packetNotes(d)
 let body = '<div class="g-titlebar"><h1>Time and approvals</h1></div><p class="g-lede">Record actual start and end times. The start date in the work timezone determines the week, even across midnight. Approval fixes the exact revision and billing rounding.</p>'
 const zone = t.timezone ?? report.agency.timezone
 const interval = t.source?.clockInstants === 'not-supplied'
  ? i('workDate', 'Work date', t.workDate, 'date') + duration('durationHours', 'Actual duration (hours)', t.durationSeconds, 3600, 'any')
  : clockField('start', 'Start', t.start, zone) + clockField('end', 'End', t.end, zone)
 const project = s('engagementId', 'Engagement', d.engagements) + s('personId', 'Person', people, options.sheetPerson ?? a.personId)
 const binding = editable ? `<div class="g-field--wide"><p>${chip(t.status)} ${e(day(t.workDate))} · ${e(nameOf(d.people,t.personId))} · ${e(nameOf(d.engagements,t.engagementId))} · ${e(nameOf(d.tasks,t.taskId))} · ${elapsed(t.durationSeconds)}</p>
  ${t.reviewNote ? `<p>Reason for return · ${e(t.reviewNote)}</p>` : ''}
  <p class="g-note">Save to replace this entry with a new draft. Check the saved time in Recorded work, then submit the exact revision.</p>
  <input type="hidden" name="engagementId" value="${e(t.engagementId)}"><input type="hidden" name="personId" value="${e(t.personId)}"></div>` : project
 const editor = () => form('time:save', editable ? 'Correct time entry' : 'Manual time', context + binding
  + s('taskId','Task',editable ? tasks.filter(task => task.value.engagementId === t.engagementId) : tasks,t.taskId)
  + i('service','Service',t.service ?? 'Delivery') + interval + i('timezone','Work timezone',zone) + area('notes','Work notes',t.notes)
  + check('billable','Billable',t.billable ?? reviewSettings(d.timePolicies[0]).serviceBillability[t.service??'Delivery'] ?? true), row,'Save','g-card--form')
 const back = new URLSearchParams({sheetFrom:report.from, sheetView:options.sheetView === 'day' ? 'day' : 'week'})
 if (options.sheetPerson) back.set('sheetPerson', options.sheetPerson)
 if (editable) body += `<div id="time-editor">${editor()}</div>`
 else if (row) body += `<p><a href="#${e(row.id)}">View recorded work · ${e(day(t.workDate))} · ${e(nameOf(d.tasks,t.taskId))} · ${e(t.status)}</a></p>`
 if (row) body += `<p><a href="/app/time?${e(back)}#timesheet">${editable ? 'Cancel edit and return to timesheet' : 'Return to timesheet'}</a></p>`
 body += timeReviewSection(report) + timesheetSection(a,report,options)
 if (!row) body += editor()
 body += form('timer:start', 'Start persistent timer', project + s('taskId', 'Task', tasks) + i('service', 'Service', 'Delivery') + i('timezone', 'Work timezone', report.agency.timezone) + area('notes', 'Work notes') + check('billable', 'Billable', reviewSettings(d.timePolicies[0]).serviceBillability.Delivery??true), undefined, 'Save', 'g-card--form')
 // Entries waiting for a decision come first, as on Review.
 const recorded = [...d.time.filter(r => r.value.status === 'submitted'), ...d.time.filter(r => r.value.status !== 'submitted')]
 body += '<p class="g-note" id="recorded-work">Recorded work covers all dates. Check the saved row and its history after an interruption. A packet draft reserves its source once. Ask finance about packet status before reopening approved time.</p>'
 body += table('Recorded work', recorded, [
  { label: 'Work date', size: 'date', line: 2, cell: r => open('time', r, day(r.value.workDate)) },
  { label: 'Person', size: 'name', line: 1, cell: r => e(nameOf(d.people, r.value.personId)) },
  { label: 'Engagement', line: 1, cell: r => e(nameOf(d.engagements, r.value.engagementId)) },
  { label: 'Task', wrap: true, line: 3, cell: r => `${e(nameOf(d.tasks, r.value.taskId))}<span class="g-sub">${e([r.value.service,intervalLabel(r.value)].filter(Boolean).join(' · '))}</span>${r.value.notes ? `<span class="g-sub">${e(r.value.notes)}</span>` : ''}${harvestTimeNote(r.value.source)}${reserved(r)}` },
  { label: 'Duration', num: true, size: 'num', line: 2, cell: r => {
   const v = r.value, rounded = roundedTime(v)
   const billing = rounded ? `<span class="g-sub">${rounded}</span>` : ''
   return `${v.durationSeconds === null ? 'Timer running' : elapsed(v.durationSeconds)} <span class="g-tag">${v.billable ? 'billable' : 'not billable'}</span>${billing}`
  }},
  { label: 'Status', wrap: true, size: 'status', line: 2, cell: r => `${chip(r.value.status)}${r.value.reviewNote ? `<span class="g-sub">${e(r.value.reviewNote)}</span>` : ''}` },
 ], r => {
  const self = finance(a) || r.value.personId === a.personId, lead = finance(a) || (a.role === 'lead' && d.engagements.some(x => x.id === r.value.engagementId && x.value.leadId === a.personId)) || d.timeDelegations.some(x=>activeDelegation(x,d.engagements.find(e=>e.id===r.value.engagementId)!,a,workDate(Date.now(),a.timezone),r.value.workDate)); let buttons = ''
  if (self && r.value.start !== null && r.value.end === null) buttons += decision('timer:stop', 'Stop timer', r)
  if (self && r.value.durationSeconds && ['draft', 'returned'].includes(r.value.status)) {
   buttons += editTimeLink(r, report, options)
   const submit = decision('time:submit', 'Submit exact revision', r, false, 'primary', context + `<input type="hidden" name="personId" value="${e(r.value.personId)}">`)
   buttons += r.value.status === 'draft' ? submit : `<details class="g-reveal"><summary>Resubmit unchanged</summary><p class="g-note">Only if the saved revision already addresses the reason for return.</p>${submit}</details>`
  }
  if (lead && r.value.status === 'submitted') buttons += decision('time:approve', 'Approve exact revision', r) + decision('time:return', 'Return for correction', r, true)
  if (lead && r.value.status === 'approved' && !reserved(r)) buttons += decision('time:correct', 'Reopen with audited correction', r, true, 'quiet')
  return buttons + `<a class="g-link" href="/api/gauge/history/time/${e(r.id)}">Review revision history</a>`
 })
 body+=timePolicySection(a,report)
 return body
}
