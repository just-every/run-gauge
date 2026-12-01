import type { Actor } from './store'
import { finance } from './store'
import type { Row, Value } from './model'
import type { Report } from './ui-describe'
import type { calendarInbox } from './calendar-evidence'
import { escape as e, input as i, select as s, choices as c, area, check, form, decision } from './ui-forms'
import { reviewSettings } from './time-review'
import { hours, day, chip, nameOf } from './ui-format'
const shift=(day:string,n:number)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10)
const hidden=(name:string,value:unknown)=>`<input type="hidden" name="${name}" value="${e(value)}">`

type Inbox = Awaited<ReturnType<typeof calendarInbox>>
const option=(id:string,name:string):Row=>({id,revision:'',value:{name}})
const choose=(name:string,label:string,rows:Row[])=>s(name,label,[option('',`Choose ${label.toLowerCase()}`),...rows],'')
const words=(value:unknown)=>` ${String(value??'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()} `
const calendarRange=(start:number,end:number,timezone:string)=>new Intl.DateTimeFormat('en-US',{
 timeZone:timezone, month:'short', day:'numeric', year:'numeric', hour:'numeric', minute:'2-digit', second:'2-digit',timeZoneName:'short',
}).formatRange(start,end)

function calendarSection(a:Actor,report:Report,options:Value,inbox:Inbox) {
 if(!inbox)return a.role==='owner'?'<section class="g-card" id="calendar-evidence"><h2>Calendar evidence inbox</h2><p>Link your operator to your own worker profile in Access to upload your calendar.</p></section>':''
 const {engagements,tasks,clients}=report.data
 const projects=engagements.filter(p=>(finance(a)||a.role==='lead'&&p.value.leadId===a.personId||p.value.members?.includes(a.personId))&&tasks.some(t=>t.value.engagementId===p.id))
 const taskChoices=tasks.flatMap(task=>{
  const project=projects.find(p=>p.id===task.value.engagementId)
  return project?[option(task.id,`${project.value.name} · ${task.value.name}`)]:[]
 })
 const upload=form('calendarEvidence:upload','Upload calendar',
  '<label class="g-field"><span>Calendar file (.ics)</span><input name="file" type="file" accept=".ics,text/calendar" required></label>',undefined,'Add to inbox','g-bare')
 const sources=inbox.sources.map(source=>{
  const ownRecord={id:source.id,revision:source.revision,value:{}}
  const suggestions=source.suggestions.map(({event,interval})=>{
   const title=words(event.title), matches=projects.filter(p=>[p.value.name,clients.find(c=>c.id===p.value.clientId)?.value.name].some(name=>name&&title.includes(words(name))))
   const matching=matches.length>1?`<p class="g-note">Multiple possible engagements: ${e(matches.map(p=>p.value.name).join(', '))}.</p>`:''
   const active=interval&&event.id===options.calendarSuggestion
   const anchor=`calendar-suggestion-${event.id}`
   const link=`/app/time?${new URLSearchParams({calendarSuggestion:event.id,sheetFrom:report.from,sheetView:options.sheetView??'week'})}#${anchor}`
   const fields=active?hidden('suggestionId',event.id)+hidden('suggestedStart',interval.start)+hidden('workTimezone',inbox.timezone)
    +choose('engagementId','Engagement',projects)+choose('taskId','Task',taskChoices)+i('service','Service','Delivery')
    +`<label class="g-field"><span>Actual duration (seconds)</span><input name="actualDurationSeconds" type="number" min="1" max="${interval.durationSeconds}" value="${interval.durationSeconds}" required></label>`
    +choose('billable','Billability',[option('true','Billable'),option('false','Nonbillable')])+area('notes','Work notes','',false):''
   const action=active?form('calendarEvidence:confirm','Confirm calendar suggestion',fields,ownRecord,'Confirm and save draft','g-bare')
    :interval?`<a class="g-link" href="${e(link)}">Review suggestion</a>`:'<p class="g-note">This event has no unrecorded clock time.</p>'
   const dismiss=decision('calendarEvidence:dismiss','Dismiss suggestion',ownRecord,false,'quiet',hidden('suggestionId',event.id))
   return `<li id="${e(anchor)}"><strong>${e(event.title)}</strong><p>Calendar event · ${e(calendarRange(event.start,event.end,event.timezone))}</p>${interval?`<p>Suggested time in your work timezone · ${e(calendarRange(interval.start,interval.start+interval.durationSeconds*1000,inbox.timezone))}</p>`:''}${matching}${action}${dismiss}</li>`
  }).join('')
  return `<section class="g-card"><h3>${e(source.name)}</h3>${source.skipped?`<p class="g-note">Skipped ${source.skipped} calendar events because they were unsupported, ambiguous, or outside the time range.</p>`:''}${suggestions?`<ul>${suggestions}</ul>`:'<p class="g-note">You’ve reviewed all suggestions from this source.</p>'}${decision('calendarEvidence:withdraw','Withdraw source',ownRecord,false,'secondary')}</section>`
 }).join('')
 return `<div id="calendar-evidence" class="g-block"><section class="g-card"><h2>Calendar evidence inbox</h2><p>Upload a private .ics snapshot of past timed events. Gauge keeps the filename, event times, and up to 200 characters of each title. Confirm a suggestion to save a draft or dismiss it from the inbox. Withdrawing a source removes its unused suggestions.</p>${upload}</section>${sources}</div>`
}

export function timesheetSection(a:Actor,report:Report,options:Value,inbox:Inbox) {
 const d=report.data,people=finance(a)?d.people:d.people.filter(p=>p.id===a.personId)
 const personId=people.find(p=>p.id===options.sheetPerson)?.id??a.personId??people[0]?.id
 const from=report.from,dates=Array.from({length:options.sheetView==='day'?1:7},(_,n)=>shift(from,n))
 const personTime=d.time.filter(t=>t.value.personId===personId),inWindow=personTime.filter(t=>dates.includes(t.value.workDate))
 const recent=personTime.filter(t=>t.value.durationSeconds>0).sort((a,b)=>b.value.workDate.localeCompare(a.value.workDate))
 const seen=new Set<string>(),templates=recent.filter(t=>{const key=[t.value.taskId,t.value.service,t.value.billable,t.value.timezone].join(':');if(seen.has(key))return false;seen.add(key);return true}).slice(0,12)
 const favorites=d.timeFavorites.filter(f=>f.value.personId===personId&&f.value.enabled),favorite=favorites.find(f=>f.id===options.favorite)
 const copied=favorite?.value??templates.find(t=>t.id===options.copyTime)?.value??{},template=templates.map(t=>({...t,value:{name:`${nameOf(d.tasks,t.value.taskId)} · ${t.value.service}`}}))
 const controls=`<section class="g-card"><h2>Daily and weekly timesheet</h2><form class="g-form" method="get" action="/app/time">${c('sheetView','Timesheet view',['week','day'],options.sheetView??'week')}${i('sheetFrom','Period start',from,'date')}${s('sheetPerson','Timesheet person',people,personId)}${s('copyTime','Copy recent task',template,options.copyTime,true)}${s('favorite','Use favorite',favorites,options.favorite,true)}<div class="g-actions"><button class="g-btn g-btn--secondary">Open timesheet</button></div></form><p class="g-note">Copy reuses the task, service, billability and timezone; enter and confirm new clock times. Missing hours use net calendar availability and actual seconds before billing rounding.</p></section>`
 const favoriteEditor=personId&&(a.personId===personId||a.role==='owner')?form('time:favorite','Personal favorite',hidden('personId',personId)+i('name','Favorite name',favorite?.value.name??'')+s('taskId','Task',d.tasks,copied.taskId)+i('service','Service',copied.service??'Delivery')+i('timezone','Work timezone',copied.timezone??report.agency.timezone)+check('billable','Billable',copied.billable??reviewSettings(d.timePolicies[0]).serviceBillability[copied.service??'Delivery']??true)+hidden('enabled','false')+check('enabled','Keep this favorite',favorite?.value.enabled??true,'true'),favorite,'Save favorite'):''
 const rows=dates.map(date=>{
  const entries=inWindow.filter(t=>t.value.workDate===date),capacity=report.capacity.find(p=>p.personId===personId)?.days.find(d=>d.date===date)
  const available=capacity?.availableSeconds??null,recorded=entries.reduce((n,t)=>n+(t.value.durationSeconds??0),0)
  const status=['draft','returned','submitted','approved'].map(status=>`${chip(status)} ${hours(entries.filter(t=>t.value.status===status).reduce((n,t)=>n+(t.value.durationSeconds??0),0))}`).join(' · ')
  const fields=hidden('personId',personId)+hidden('gridDate',date)+s('engagementId','Engagement',d.engagements,copied.engagementId)+s('taskId','Task',d.tasks,copied.taskId)+i('service','Service',copied.service??'Delivery')+i('startClock','Start clock time','','time')+i('endClock','End clock time','','time')+i('timezone','Work timezone',copied.timezone??report.agency.timezone)+area('notes','Work notes')+check('billable','Billable',copied.billable??reviewSettings(d.timePolicies[0]).serviceBillability[copied.service??'Delivery']??true)
  return `<tr data-work-date="${e(date)}"><td data-label="Day">${e(day(date))}</td><td data-label="Available">${hours(available)}</td><td data-label="Recorded">${hours(recorded)}</td><td data-label="Missing">${hours(available===null?null:Math.max(0,available-recorded))}</td><td data-label="Approval status">${status}${entries.some(t=>t.value.durationSeconds===null)?'<p>Timer running</p>':''}${entries.filter(t=>t.value.status==='returned').map(t=>`<p>${e(t.value.reviewNote)}</p>`).join('')}</td><td><details class="g-reveal"><summary class="g-btn g-btn--secondary">Add interval</summary>${form('time:save',`Work on ${date}`,fields,undefined,'Save interval','g-bare')}</details></td></tr>`
 }).join('')
 const drafts=inWindow.filter(t=>t.value.durationSeconds>0&&['draft','returned'].includes(t.value.status))
 const bulk=drafts.length?form('time:bulk-submit','Submit selected time',drafts.map(t=>check('entries',`${t.value.workDate} · ${nameOf(d.tasks,t.value.taskId)} · ${hours(t.value.durationSeconds)}`,true,JSON.stringify({id:t.id,revision:t.revision}))).join(''),undefined,'Submit selected exact revisions'):'<p class="g-note">No stopped draft or returned entries in this timesheet.</p>'
 return `<div id="timesheet">${controls}<section class="g-card g-card--table"><h2>${e(nameOf(d.people,personId))} · ${options.sheetView==='day'?'Day':'Week'}</h2><div class="g-table"><table><thead><tr><th>Day</th><th>Available</th><th>Recorded</th><th>Missing</th><th>Approval status</th><th>Enter time</th></tr></thead><tbody>${rows}</tbody></table></div></section>${bulk}${favoriteEditor}${calendarSection(a,report,options,inbox)}</div>`
}
