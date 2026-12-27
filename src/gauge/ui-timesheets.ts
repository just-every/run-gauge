import type { Actor } from './store'
import { finance } from './store'
import { type Row, type Value, workDate } from './model'
import type { Report } from './ui-describe'
import { escape as e, input as i, select as s, choices as c, area, check, form } from './ui-forms'
import { reviewSettings } from './time-review'
import { hours, elapsed, day, chip, nameOf } from './ui-format'
const shift=(day:string,n:number)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10)
const hidden=(name:string,value:unknown)=>`<input type="hidden" name="${name}" value="${e(value)}">`

// Keep the worker on the same sheet, including when a correction moves to a different week.
function sheetDates(date: string, from?: string, view?: string) {
 if (view === 'day') return {sheetFrom: date, sheetView: 'day'}
 if (from && date >= from && date <= shift(from, 6)) return {sheetFrom: from, sheetView: 'week'}
 return {sheetFrom: shift(date, -((new Date(date).getUTCDay() + 6) % 7)), sheetView: 'week'}
}

export function editTimeLink(row: Row, report: Report, options: Value) {
 const query = new URLSearchParams({edit: row.id, sheetPerson: row.value.personId,
  ...sheetDates(row.value.workDate, report.from, options.sheetView)})
 return `<a class="g-link" href="/app/time?${e(query)}#time-editor">${row.value.status === 'returned' ? 'Correct entry' : 'Edit draft'}</a>`
}

export function sheetFields(report: Report, options: Value) {
 return hidden('sheetFrom', report.from) + hidden('sheetView', options.sheetView === 'day' ? 'day' : 'week')
}

export function savedTimePath(input: Value, id?: string) {
 const query = new URLSearchParams({saved: '1'})
 const from = /^\d{4}-\d{2}-\d{2}$/.test(input.sheetFrom) && Number.isFinite(Date.parse(input.sheetFrom)) ? input.sheetFrom : undefined
 const date = input.action !== 'time:save' ? from : input.start ? workDate(new Date(input.start).getTime(), input.timezone) : input.workDate
 if (date) {
  const sheet = sheetDates(date, from, input.sheetView)
  query.set('sheetFrom', sheet.sheetFrom)
  query.set('sheetView', sheet.sheetView)
 }
 if (input.personId) query.set('sheetPerson', input.personId)
 return `/app/time?${query}${id ? '#' + encodeURIComponent(id) : '#timesheet'}`
}

export function timeTasks(d: Report['data']) {
 const internal = new Set(d.engagements.filter(p => p.value.type === 'internal').map(p => p.id))
 return d.tasks.map(t => {
  const {engagementId, name, billable} = t.value
  const note = internal.has(engagementId) ? ' (internal)' : billable === false ? ' (nonbillable)' : ''
  return {...t, value: {engagementId, name: `${nameOf(d.engagements, engagementId)} · ${name}${note}`}}
 })
}

export function timesheetSection(a:Actor,report:Report,options:Value) {
 const d=report.data,people=finance(a)?d.people:d.people.filter(p=>p.id===a.personId)
 const tasks = timeTasks(d), context = sheetFields(report, options)
 const personId=people.find(p=>p.id===options.sheetPerson)?.id??a.personId??people[0]?.id
 const from=report.from,dates=Array.from({length:options.sheetView==='day'?1:7},(_,n)=>shift(from,n))
 const personTime=d.time.filter(t=>t.value.personId===personId),inWindow=personTime.filter(t=>dates.includes(t.value.workDate))
 const recent=personTime.filter(t=>t.value.durationSeconds>0).sort((a,b)=>b.value.workDate.localeCompare(a.value.workDate))
 const seen=new Set<string>(),templates=recent.filter(t=>{const key=[t.value.taskId,t.value.service,t.value.billable,t.value.timezone].join(':');if(seen.has(key))return false;seen.add(key);return true}).slice(0,12)
 const favorites=d.timeFavorites.filter(f=>f.value.personId===personId&&f.value.enabled),favorite=favorites.find(f=>f.id===options.favorite)
 const copied=favorite?.value??templates.find(t=>t.id===options.copyTime)?.value??{},template=templates.map(t=>({...t,value:{name:`${nameOf(d.tasks,t.value.taskId)} · ${t.value.service}`}}))
 const controls=`<section class="g-card"><h2>Daily and weekly timesheet</h2><form class="g-form" method="get" action="/app/time">${c('sheetView','Timesheet view',['week','day'],options.sheetView??'week')}${i('sheetFrom','Period start',from,'date')}${s('sheetPerson','Timesheet person',people,personId)}${s('copyTime','Copy recent task',template,options.copyTime,true)}${s('favorite','Use favorite',favorites,options.favorite,true)}<div class="g-actions"><button class="g-btn g-btn--secondary">Open timesheet</button></div></form><p class="g-note">Copy fills in the task, service, billability and timezone. Enter new clock times. For an overnight interval use Manual time. Clear Billable for internal work and nonbillable tasks. Missing hours use actual time before billing rounding.</p></section>`
 const favoriteEditor=personId&&(a.personId===personId||a.role==='owner')?form('time:favorite','Personal favorite',context+hidden('personId',personId)+i('name','Favorite name',favorite?.value.name??'')+s('taskId','Task',tasks,copied.taskId)+i('service','Service',copied.service??'Delivery')+i('timezone','Work timezone',copied.timezone??report.agency.timezone)+check('billable','Billable',copied.billable??reviewSettings(d.timePolicies[0]).serviceBillability[copied.service??'Delivery']??true)+hidden('enabled','false')+check('enabled','Keep this favorite',favorite?.value.enabled??true,'true'),favorite,'Save favorite'):''
 const rows=dates.map(date=>{
  const entries=inWindow.filter(t=>t.value.workDate===date),capacity=report.capacity.find(p=>p.personId===personId)?.days.find(d=>d.date===date)
  const available=capacity?.availableSeconds??null,recorded=entries.reduce((n,t)=>n+(t.value.durationSeconds??0),0)
  const status=['draft','returned','submitted','approved'].map(status=>`${chip(status)} ${hours(entries.filter(t=>t.value.status===status).reduce((n,t)=>n+(t.value.durationSeconds??0),0))}`).join(' · ')
  const fields=context+hidden('personId',personId)+hidden('gridDate',date)+s('engagementId','Engagement',d.engagements,copied.engagementId)+s('taskId','Task',tasks,copied.taskId)+i('service','Service',copied.service??'Delivery')+i('startClock','Start clock time','','time')+i('endClock','End clock time','','time')+i('timezone','Work timezone',copied.timezone??report.agency.timezone)+area('notes','Work notes')+check('billable','Billable',copied.billable??reviewSettings(d.timePolicies[0]).serviceBillability[copied.service??'Delivery']??true)
  const corrections = entries.filter(t => t.value.status === 'returned').map(t =>
   `<p>${e(nameOf(d.tasks,t.value.taskId))} · ${elapsed(t.value.durationSeconds)} · ${e(t.value.reviewNote)} · ${editTimeLink(t,report,options)}</p>`).join('')
  const actual = recorded % 36 ? `<p>Recorded exactly ${elapsed(recorded)}</p>` : ''
  return `<tr data-work-date="${e(date)}"><td data-label="Day">${e(day(date))}</td><td data-label="Available">${hours(available)}</td><td data-label="Recorded">${hours(recorded)}</td><td data-label="Missing">${hours(available===null?null:Math.max(0,available-recorded))}</td><td data-label="Approval status">${status}${entries.some(t=>t.value.durationSeconds===null)?'<p>Timer running</p>':''}${actual}${corrections}</td><td><details class="g-reveal"><summary class="g-btn g-btn--secondary">Add interval</summary>${form('time:save',`Work on ${date}`,fields,undefined,'Save interval','g-bare')}</details></td></tr>`
 }).join('')
 const drafts=inWindow.filter(t=>t.value.durationSeconds>0&&['draft','returned'].includes(t.value.status))
 const choices = drafts.map(t => check('entries',
  `${t.value.workDate} · ${nameOf(d.engagements,t.value.engagementId)} · ${nameOf(d.tasks,t.value.taskId)} · ${elapsed(t.value.durationSeconds)} · ${t.value.status}`,
  t.value.status === 'draft', JSON.stringify({id:t.id,revision:t.revision}))).join('')
 const advice = drafts.some(t=>t.value.status==='returned') ? '<p class="g-note">Returned entries start unchecked. Read the reason above and correct the original entry before resubmitting.</p>' : ''
 const bulk = drafts.length ? form('time:bulk-submit','Submit selected time',context+hidden('personId',personId)+advice+choices,undefined,'Submit selected exact revisions') : '<p class="g-note">No stopped draft or returned entries in this timesheet.</p>'
 const scope = a.role === 'lead' || finance(a) ? '<p class="g-note">This grid covers one person. For the team, check the reviewer queue and <a href="#recorded-work">Recorded work</a>.</p>' : ''
 return `<div id="timesheet">${controls}<section class="g-card g-card--table"><h2>${e(nameOf(d.people,personId))} · ${options.sheetView==='day'?'Day':'Week'}</h2>${scope}<div class="g-table"><table><thead><tr><th>Day</th><th>Available</th><th>Recorded</th><th>Missing</th><th>Approval status</th><th>Enter time</th></tr></thead><tbody>${rows}</tbody></table></div></section>${bulk}${favoriteEditor}</div>`
}
