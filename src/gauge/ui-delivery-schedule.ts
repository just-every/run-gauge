import type { Actor } from './store'
import { finance } from './store'
import type { Row, Value } from './model'
import type { Report } from './ui-describe'
import { escape as e, input as i, area, form, check, weekdayChecks, table } from './ui-forms'
import { nameOf, hours, weekdays } from './ui-format'
import { deliveryBaselines, type Calendar, type Plan, type Schedule, type ScheduledNode } from './delivery-engine'

const hidden=(name:string,value:unknown)=>`<input type="hidden" name="${e(name)}" value="${e(value)}">`
const multiple=(name:string,label:string,rows:{id:string,name:string}[],selected:string[]=[],multi=true)=>`<label class="g-field"><span>${e(label)}</span><select name="${e(name)}" aria-label="${e(label)}" ${multi?'multiple':'required'}>${rows.map(r=>`<option value="${e(r.id)}" ${selected.includes(r.id)?'selected':''}>${e(r.name)}</option>`).join('')}</select></label>`

const date = (value: string) => `<time datetime="${e(value)}">${e(value)}</time>`
const dates = (node: ScheduledNode) => `${date(node.start)} → ${date(node.end)}`
const baselineLink = (plan: Row, label: string) => `<a href="#delivery-baseline-${encodeURIComponent(plan.id)}">${label} ${e(plan.value.number)}</a>`
const days = (n: number, unit = 'business') => `${n} ${unit} ${n === 1 ? 'day' : 'days'}`
const workweek = (calendar: Calendar) => `<strong>Working days</strong> ${e(weekdays(calendar.weekdays.join(',')))} · <strong>Holidays</strong> ${calendar.holidays.map(date).join(', ') || 'none declared'}`

// Measure the gap between two effective dates, excluding the earlier date.
// Only compare business days when both snapshots use the same project calendar.
function difference(before: string, after: string, calendar: Calendar, prior: Calendar) {
 if (before === after) return 'Unchanged'
 const [first, last] = [before, after].sort()
 const elapsed = (Date.parse(last) - Date.parse(first)) / 86400000
 const direction = after > before ? 'later' : 'earlier'
 const span = days(elapsed, 'calendar')
 if (calendar.weekdays.join() !== prior.weekdays.join() || calendar.holidays.join() !== prior.holidays.join()) {
  return `${span} ${direction} (calendar changed)`
 }
 const working = (day: number) => calendar.weekdays.includes(day)
 let count = Math.floor(elapsed / 7) * calendar.weekdays.length
 const weekday = new Date(first).getUTCDay()
 for (let i = 1; i <= elapsed % 7; i++) if (working((weekday + i) % 7)) count++
 for (const day of calendar.holidays) if (day > first && day <= last && working(new Date(day).getUTCDay())) count--
 return `${days(count)} ${direction} (${span})`
}

function finishSummary(schedule: Schedule, preview: boolean, previous?: Row, original?: Row) {
 const comparison = (plan: Row, label: string) => {
  const saved: Schedule = plan.value.schedule
  const current = preview && plan === previous ? `<dd>Current · ${e(plan.value.reason)}</dd>` : ''
  return `<div><dt>${baselineLink(plan, label)}</dt><dd>${date(saved.finish)}</dd><dd>${difference(saved.finish, schedule.finish, schedule.calendar, saved.calendar)}</dd>${current}</div>`
 }
 return `<dl class="g-delivery-finish"><div><dt>${preview ? 'Proposed' : 'Approved'} finish</dt><dd><strong>${date(schedule.finish)}</strong></dd></div>`
  + (previous && previous !== original ? comparison(previous, preview ? 'From approved baseline' : 'From previous baseline') : '')
  + (original ? comparison(original, 'From original baseline') : '') + '</dl>'
}

function outdatedPreview(preview: Value, previous: Row | undefined, latest: Row | undefined, reopen: string) {
 let why = 'A different baseline is current.'
 if (!previous) {
  why = preview.previousId === null ? 'There was no saved baseline when you ran this preview.'
   : 'The baseline used for this preview is missing from this project’s history.'
 } else if (previous.value.number === latest?.value.number) {
  why = 'A different plan with the same baseline number is current.'
 }
 const retry = latest && preview.input.operation === 'delay'
  ? 'check the item’s saved start and preview the delay again'
  : 'check the dates and run a new preview'
 const saved = (plan: Row, label: string) => {
  const finish = date(plan.value.schedule.finish)
  return `<div><dt>${baselineLink(plan, label)} · finish</dt><dd>${plan === latest ? `<strong>${finish}</strong>` : finish}</dd><dd>${e(plan.value.reason)}</dd></div>`
 }
 return `<p class="g-alert" role="alert"><strong>This preview is out of date.</strong> ${why} ${reopen}, ${retry} before using these dates.</p>`
  + '<dl class="g-delivery-finish">'
  + (latest ? saved(latest, 'Current baseline') : '')
  + (previous ? saved(previous, 'Preview used baseline') : '')
  + `<div><dt>Out-of-date proposed finish</dt><dd>${date(preview.schedule.finish)}</dd></div></dl>`
}

// Only the display name changes for repeated work. Keep the same reference
// when a delay reorders the rows, including two tasks that start together.
type Work = Pick<ScheduledNode, 'id' | 'name'>
function workLabel(item: Work, items: Work[]) {
 const ids = items.filter(n => n.name === item.name).map(n => n.id).sort()
 return ids.length > 1 ? `${item.name} (${ids.indexOf(item.id) + 1} of ${ids.length})` : item.name
}

function timeline(nodes: ScheduledNode[], end: string) {
 const start = nodes[0].start
 const span = Math.max(1, (Date.parse(end) - Date.parse(start)) / 86400000 + 1)
 const x = (day: string) => 280 + ((Date.parse(day) - Date.parse(start)) / 86400000) / span * 580
 const bars = nodes.map((n, index) => {
  const y = 32 + 38 * index, width = Math.max(3, x(n.end) - x(n.start) + 580 / span)
  return `<foreignObject x="8" y="${y}" width="220" height="22"><div class="g-delivery-name" title="${e(n.name)}">${e(n.name)}</div></foreignObject>`
   + `<text x="266" y="${y + 16}" text-anchor="end" font-size="12">${n.durationDays}d</text>`
   + `<rect x="${x(n.start)}" y="${y}" width="${width}" height="22" fill="currentColor" opacity="${n.critical ? '1' : '.3'}"/>`
 }).join('')
 return `<div class="g-delivery-timeline" tabindex="0"><svg role="img" aria-label="Gantt timeline. Dark bars are critical. The dependency table gives exact dates." width="900" height="${nodes.length * 38 + 48}" viewBox="0 0 900 ${nodes.length * 38 + 48}"><text x="280" y="18" font-size="12">${e(start)}</text><text x="780" y="18" font-size="12">${e(end)}</text>${bars}</svg></div>`
}

function scheduleView(schedule: Schedule, context: { taskStates?: Map<string, string>, previous?: Row, request?: Plan, prefix?: string }) {
 const { taskStates, previous, request, prefix = 'delivery-node-' } = context
 // Predecessors always start earlier. Keep the stored and submitted node order intact.
 const nodes = schedule.nodes.map(n => ({...n, name: workLabel(n, schedule.nodes)}))
  .sort((a,b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
 const byId = new Map(nodes.map(n => [n.id, n]))
 const prior: Schedule | undefined = previous?.value.schedule
 const requested = new Map(request?.nodes.map(n => [n.id.trim(), n.start]))
 const status = (n: ScheduledNode) => {
  if (!taskStates || !n.sourceId || n.kind !== 'task') return ''
  const state = taskStates.get(n.sourceId)
  if (state === 'todo') return ' · to do'
  if (state === 'in-progress') return ' · in progress'
  if (state === 'blocked') return ' · blocked'
  return state === 'done' ? ' · done' : ' · status unknown'
 }
 const timing = (n: ScheduledNode) => {
  let body = `${dates(n)}<span class="g-sub">${days(n.durationDays)}</span>`
  const earliest = requested.get(n.id)
  if (earliest) {
   const closed = schedule.calendar.holidays.includes(earliest) ? ' (holiday)' : !schedule.calendar.weekdays.includes(new Date(earliest).getUTCDay()) ? ' (non-working weekday)' : ''
   body += `<span class="g-sub">Requested earliest start ${date(earliest)}${closed}</span>`
  }
  if (prior && previous) {
   const old = prior.nodes.find(p => p.kind === n.kind && (n.kind === 'phase' ? p.id === n.id : p.sourceId === n.sourceId))
   const basis = `baseline ${e(previous.value.number)}`
   if (!old) body += `<span class="g-sub">New since ${basis}</span>`
   else if (old.start === n.start && old.end === n.end) body += `<span class="g-sub">Unchanged from ${basis}</span>`
   else {
    body += `<span class="g-sub">In ${basis} · ${dates(old)}</span>`
    if (old.start !== n.start) body += `<span class="g-sub">Starts ${difference(old.start, n.start, schedule.calendar, prior.calendar)}</span>`
   }
  }
  return body
 }
 const predecessors = (n: ScheduledNode) => n.predecessors.map(id => byId.get(id)!)
  .sort((a,b) => b.end.localeCompare(a.end) || a.name.localeCompare(b.name))
  .map(p => `<div><a href="#${encodeURIComponent(prefix + p.id)}">${e(p.name)}</a> · planned end ${date(p.end)}${status(p)}</div>`).join('')
 const rows = nodes.map(n => ({id: prefix + n.id, revision:'', value:n}))
 const item = (r: Row) => byId.get(r.value.id)!
 const dependencyTable = table('Dependency dates',rows,[
  {label:'Work',line:1,size:'name',cell:r=>`${e(r.value.name)}<span class="g-sub">${e(r.value.kind)}${status(item(r))}</span>`},
  {label:'Effective dates (inclusive)',line:2,cell:r=>timing(item(r))},
  {label:'Waits for',line:3,cell:r=>r.value.predecessors.length ? `<span class="g-brief">Waits for</span>${predecessors(item(r))}` : 'No predecessors'},
  {label:'Slack to finish',line:3,size:'status',cell:r=>r.value.critical?'Critical · 0 days slack':`${days(r.value.slackDays)} slack`},
 ])
 return `<div class="g-block g-delivery-dates">${timeline(nodes,schedule.finish)}${dependencyTable}</div>`
}

function baselineHistory(plans: Row[], latest: Row | undefined, previewSource?: Row) {
 if (!plans.length) return ''
 const entries = plans.map((p,i) => {
  const schedule = scheduleView(p.value.schedule, {prefix: `delivery-history-${i}-`})
  const current = p === latest
  const marker = current ? '<strong>Current</strong> · ' : p === previewSource ? '<strong>Used for this preview</strong> · ' : ''
  return `<li id="delivery-baseline-${e(p.id)}" tabindex="-1"${current ? ' aria-current="true"' : ''}>`
   + `<p>${marker}Baseline ${e(p.value.number)} · finish ${date(p.value.schedule.finish)} · ${e(p.value.reason)}</p>`
   + `<details><summary>Inspect baseline ${e(p.value.number)}</summary><p>${workweek(p.value.schedule.calendar)}</p>${schedule}</details>`
   + `<a href="/api/gauge/history/deliveryPlans/${e(p.id)}">Record history</a></li>`
 }).join('')
 return `<h3 id="delivery-history">Immutable baseline history</h3><p class="g-note">Each snapshot keeps its own calendar, dependencies and effective dates. Original start requests and unsaved previews are not part of the record.</p><ul class="g-versions">${entries}</ul>`
}

export function deliveryScheduleSection(a:Actor,report:Report,engagementId:string,options:Value) {
 if(!finance(a)&&a.role!=='lead')return ''
 const engagement=report.data.engagements.find(r=>r.id===engagementId)
 if(!engagement||(!finance(a)&&engagement.value.leadId!==a.personId))return ''
 const { plans, latest } = deliveryBaselines(report.data.deliveryPlans, engagementId)
 const preview = options.deliveryPreview
 // The report can advance after the preview was calculated. Even matching
 // numbers and finish dates can belong to different saved plans.
 const outdated = !!preview && preview.previousId !== (latest?.id ?? null)
 const schedule: Schedule | undefined = preview?.schedule ?? latest?.value.schedule
 const byId = new Map(plans.map(p => [p.id, p]))
 const previous = byId.get(preview ? preview.previousId : latest?.value.previousId)
 // Compare with this revision's own original, even when baseline numbers repeat.
 let original = previous
 while (original && original.value.number !== 1) {
  const parent = byId.get(original.value.previousId)
  original = parent && parent.value.number < original.value.number ? parent : undefined
 }
 const tasks = report.data.tasks.filter(r => r.value.engagementId === engagementId)
 const taskStates = new Map(tasks.map(r => [r.id, r.value.status]))
 const back = `/app/engagements?edit=${encodeURIComponent(engagementId)}#delivery-schedule`
 const reopen = `<a href="${back}">Reopen the ${latest ? 'saved schedule' : 'project'}</a>`
 let body = `<section id="delivery-schedule" class="g-card" tabindex="-1"><div class="g-card-head"><h2${preview ? ' tabindex="-1" autofocus' : ''}>Delivery schedule</h2>`
 if (preview) body += `<a href="#delivery-effects">Date effects</a><a href="${back}">Back to ${latest ? 'saved schedule' : 'project'}</a>`
 else if (latest) body += '<a href="#delivery-delay">Preview a delay</a>'
 if (plans.length) body += '<a href="#delivery-history">Baseline history</a>'
 body += '</div>'
 if (schedule) {
  body += preview ? '<h3>Preview only · Proposed baseline</h3>' : `<h3>${baselineLink(latest!, 'Current approved baseline')} · ${e(latest!.value.reason)}</h3>`
  if (preview) {
   const { input } = preview
   if (outdated) body += outdatedPreview(preview, previous, latest, reopen)
   if (input.operation === 'delay') {
    const delayed = schedule.nodes.find(n => n.id === input.nodeId.trim())!
    const before = previous?.value.schedule.nodes.find((n: ScheduledNode) => n.id === delayed.id)
    const status = delayed.kind === 'task' && delayed.sourceId && taskStates.get(delayed.sourceId)
    const from = previous && before ? ` after its ${date(before.start)} start in baseline ${e(previous.value.number)}` : ' later'
    const work = `<strong>${e(workLabel(delayed, schedule.nodes))}</strong>`
    const delay = days(Number(input.delayBusinessDays))
    body += outdated
     ? `<p>You previewed a delay of ${delay} for ${work}${before ? ` from its start on ${date(before.start)}` : ''}.</p>`
     : `<p>${work} would start on ${date(delayed.start)}, ${delay}${from}. Other work keeps its saved start unless a predecessor pushes it later.</p>`
    if (status === 'done' || status === 'in-progress') body += `<p><strong>Check the actual start.</strong> This task is marked ${status === 'done' ? 'done' : 'in progress'}.</p>`
   }
   body += '<p>Reopening discards this preview. Saved dates and commitments stay unchanged.</p>'
  }
  body += outdated ? '<h3>Calendar and dates from the old preview</h3>' : finishSummary(schedule, !!preview, previous, original)
  body += `<p>${workweek(schedule.calendar)}</p>`
  body += '<p class="g-note">Count the first and last working days. Each item waits for its earliest start and the next working day after all predecessors finish. A gap can absorb a delay.</p>'
  body += '<p class="g-note">Bars span calendar dates. Dark bars mark critical work. Slack counts working days an item can slip without delaying the finish. Task status shows current progress. A planned end alone does not confirm completion.</p>'
  body += scheduleView(schedule, {taskStates, previous: outdated ? undefined : previous, request: preview?.input.operation === 'baseline' ? options.deliveryRequest : undefined})
 } else {
  body += '<p>No saved baseline yet. Plan a new baseline to try dates for this project. You can preview it without saving anything.</p>'
 }
 if(preview){
  body += outdated
   ? `<p id="delivery-effects" class="g-alert">These dates and staffing effects come from the old preview. ${reopen} and preview again before relying on them.</p>`
   : '<p id="delivery-effects">Compare the proposed dates with the records at preview time. Phases exist only on the schedule. Linked bookings keep their duration and move by the same calendar-day offset.</p>'
  body+=table('Date and commitment effects',preview.changes.map((c:Value)=>({id:`delivery-effect-${c.id}`,revision:'',value:c})),[
   {label:'Record',line:1,cell:r=>e(r.value.before.name??nameOf(report.data.people,r.value.before.personId))},
   {label:'Kind',line:1,cell:r=>e(r.value.kind)},
   {label:'Before',line:2,cell:r=>'<span class="g-brief">Before&nbsp;</span>'+e(r.value.before.due??`${r.value.before.from??'unscheduled'} → ${r.value.before.to??'unscheduled'}`)},
   {label:'After',line:3,cell:r=>'<span class="g-brief">After&nbsp;</span>'+e(r.value.after.due??`${r.value.after.from} → ${r.value.after.to}`)},
  ],undefined,'No source dates change.')
  body += outdated ? '<h3>Staffing capacity in the old preview</h3>' : '<h3>Staffing capacity after this change</h3>'
  body+=preview.capacity.map((p:Value)=>`<p>${e(p.name)}: ${p.missingCalendarDays?`${p.missingCalendarDays} ${p.missingCalendarDays===1?'date has':'dates have'} unknown availability. `:''}${p.conflicts.length?p.conflicts.map((c:Value)=>`${e(c.date)}: ${hours(c.seconds)} over capacity`).join('; '):'No known committed conflicts.'}</p>`).join('')||'<p>No linked bookings.</p>'
  for(const person of preview.capacity)body+=`<details><summary>Daily capacity: ${e(person.name)}</summary>${table('Capacity effects',person.days.filter((d:Value)=>d.committedDeltaSeconds||d.tentativeSeconds||d.availableSeconds===null||d.remainingSeconds<0).map((d:Value)=>({id:`delivery-capacity-${person.personId}-${d.date}`,revision:'',value:d})),[
   {label:'Date',line:1,cell:r=>e(r.value.date)},
   {label:'Available',line:2,cell:r=>`<span class="g-brief">Available&nbsp;</span>${r.value.availableSeconds===null?'Unknown':hours(r.value.availableSeconds)}`},
   {label:'Committed before → after',line:3,cell:r=>`<span class="g-brief">Committed&nbsp;</span>${hours(r.value.beforeCommittedSeconds)} → ${hours(r.value.committedSeconds)}`},
   {label:'Tentative (separate)',line:3,cell:r=>`<span class="g-brief">Tentative&nbsp;</span>${hours(r.value.tentativeSeconds)}`},
  ],undefined,'No dated capacity changes.')}</details>`
  body+=baselineHistory(plans, latest, previous)
  body+=`<p>${outdated ? '<strong>This preview is out of date.</strong> ' : ''}<a href="${back}">Return without saving and try again</a>. Check unfinished work, availability and any promised dates separately.</p>`
  body+=form('delivery:approve','Approve reviewed baseline',hidden('deliveryInput',JSON.stringify(preview.input))+hidden('fingerprint',preview.fingerprint)+area('reason','Baseline approval reason')+check('acceptEffects','I have reviewed changed client dates, unknown capacity and staffing conflicts'),undefined,'Approve baseline')
  return body+'</section>'
 }
 if (latest) {
  const saved: ScheduledNode[] = latest.value.schedule.nodes
  const choices = saved.map(n => ({ id: n.id, name: `${workLabel(n, saved)} · ${n.start}` }))
  body += `<p id="delivery-delay">Choose the item by its name and start date in baseline ${e(latest.value.number)}. Enter a delay of 1–366 working days. Each preview starts from this saved baseline.</p>`
  body += form('delivery:preview','Preview a delay',hidden('engagementId',engagementId)+hidden('previousId',latest.id)+hidden('revision',latest.revision)+hidden('operation','delay')+multiple('nodeId','Delayed work',choices,[],false)+i('delayBusinessDays','Delay (business days)',2,'number'),undefined,'Preview delay')
 }
 const sourceRows=[...tasks.map(r=>({row:r,kind:'task'})),...report.data.milestones.filter(r=>r.value.engagementId===engagementId).map(r=>({row:r,kind:'milestone'}))]
 const oldNodes=latest?.value.schedule.nodes??[]
 const phaseId=crypto.randomUUID(),phases=[...oldNodes.filter((n:Value)=>n.kind==='phase'),{id:phaseId,kind:'phase',name:'',start:options.today,durationDays:1,predecessors:[],staffingIds:[]}]
 const nodes=[...sourceRows.map(({row,kind})=>({id:row.id,sourceId:row.id,kind,name:row.value.name,start:row.value.from??row.value.due??options.today,durationDays:1,predecessors:[],staffingIds:[],...oldNodes.find((n:Value)=>n.sourceId===row.id)})),...phases]
 const choices=nodes.map(n=>({id:n.id,name:workLabel(n,nodes)||'New phase'})),bookings=report.data.staffing.filter(r=>r.value.engagementId===engagementId).map(r=>({id:r.id,name:`${nameOf(report.data.people,r.value.personId)} · ${r.value.from}${r.value.from===r.value.to?'':` → ${r.value.to}`}`}))
 const fields=nodes.map(n=>`<fieldset class="g-checklist g-delivery-node"><legend>${e(workLabel(n,nodes)||'Add a phase (optional)')}</legend>${hidden('nodeId',n.id)+hidden(`nodeKind:${n.id}`,n.kind)+hidden(`nodeSource:${n.id}`,n.sourceId??'')}${check(`include:${n.id}`,'Include in baseline',!!n.name)}${n.kind==='phase'?i(`nodeName:${n.id}`,'Phase name',n.name,'text',false):hidden(`nodeName:${n.id}`,n.name)}${i(`start:${n.id}`,'Earliest start date',n.start,'date')}${i(`duration:${n.id}`,'Business-day duration',n.durationDays,'number')}${multiple(`predecessors:${n.id}`,'Finish after',choices.filter(c=>c.id!==n.id),n.predecessors)}${multiple(`staffing:${n.id}`,'Move linked bookings',bookings,n.staffingIds)}</fieldset>`).join('')
 body += '<details class="g-reveal"><summary class="g-btn g-btn--secondary">Plan a new baseline</summary>'
 body += `<p>Choose working days and enter holidays as YYYY-MM-DD, separated by commas. ${latest ? 'Items from the saved plan use their effective start dates here. ' : ''}Set the earliest start and duration for each included item. Milestones take one working day.</p>`
 body += '<p>Under <strong>Finish after</strong>, select everything that must finish before this item starts. Include those items too. Hold Ctrl or Command to select several. Name the optional phase if you include it.</p>'
 body += `${form('delivery:preview','Plan dependency dates',hidden('engagementId',engagementId)+hidden('previousId',latest?.id??'')+hidden('operation','baseline')+weekdayChecks(latest?.value.schedule.calendar.weekdays.join(',')??'1,2,3,4,5')+i('deliveryHolidays','Project holidays (comma-separated dates)',latest?.value.schedule.calendar.holidays.join(', ')??'','text',false)+fields,undefined,'Preview baseline')}</details>`
 body += baselineHistory(plans, latest)
 return body+'</section>'
}
