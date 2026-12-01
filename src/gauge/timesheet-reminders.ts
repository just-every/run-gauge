import type { Bindings } from '../auth.server'
import { type Row, workDate } from './model'
import { type Actor, all, finance } from './store'
import { activeDelegation, dueLocal, localMinute, reviewSettings, timesheetWeek } from './time-review'
import { calendarDay } from './work-calendar'

type Nudge = {week_start:string;first_reminded_at:number}
type WorkDay = {person_id:string;work_day:string;has_draft:number}
type Reviewer = {personId:string;role:string}
type Reminder = {
 id:string;personId:string;weekStart:string;kind:'submit'|'returned'|'review';entryIds:string[]
 dueLocal:string;timezone:string;firstRemindedAt:number|null
}
const shift=(day:string,days:number)=>new Date(Date.parse(day)+days*86400000).toISOString().slice(0,10)
const weekKey=(personId:string,week:string)=>`${personId}:${week}`

function expectsTime(week:string,locked:string,calendars:Row[],leave:Row[]) {
 return Array.from({length:7},(_,offset)=>shift(week,offset)).some(day=>day>locked&&(calendarDay(day,calendars,leave).availableSeconds??0)>0)
}

/** The cron records one overdue nudge per worker and week. The open queue is
 * derived from current time revisions and assignments, so a late cron cannot
 * reopen approved work or leave a reminder with a previous recipient. */
export async function runTimesheetReminders(env:Bindings,at:number) {
 // A local week can lag the UTC week by one at the Monday boundary.
 const earliestCalendarWeek=shift(timesheetWeek(new Date(at).toISOString().slice(0,10)),-21)
 const [[policy],people,calendars,leave,work,existing]=await Promise.all([
  all(env,'timePolicies'),all(env,'people'),all(env,'calendars'),all(env,'leave'),
  env.DB.prepare(`SELECT person_id,json_extract(data,'$.workDate') AS work_day,MAX(status='draft') AS has_draft
   FROM g_time WHERE status='draft' OR json_extract(data,'$.workDate')>=?
   GROUP BY person_id,work_day`).bind(earliestCalendarWeek).all<WorkDay>(),
  env.DB.prepare('SELECT person_id,week_start FROM g_timesheet_nudges').all<{person_id:string;week_start:string}>(),
 ])
 const settings=reviewSettings(policy),locked=policy?.value.lockThrough??''
 const seen=new Set(existing.results.map(r=>weekKey(r.person_id,r.week_start))),writes:D1PreparedStatement[]=[]
 const weeks=new Map<string,boolean>()
 for(const day of work.results){
  const key=weekKey(day.person_id,timesheetWeek(day.work_day))
  weeks.set(key,!!weeks.get(key)||!!day.has_draft&&day.work_day>locked)
 }
 function nudge(person:Row,week:string,empty:boolean) {
  const key=weekKey(person.id,week)
  if(seen.has(key))return
  seen.add(key)
  writes.push(env.DB.prepare(`WITH week_time AS (
   SELECT status,json_extract(data,'$.workDate') AS work_day FROM g_time
   WHERE person_id=? AND json_extract(data,'$.workDate') BETWEEN ? AND ?
  ) INSERT INTO g_timesheet_nudges (person_id,week_start,first_reminded_at)
   SELECT p.id,?,? FROM g_people p WHERE p.id=? AND p.revision=?
   AND (SELECT revision FROM g_timePolicies WHERE id='agency') IS ?
   AND (EXISTS (SELECT 1 FROM week_time WHERE status='draft' AND work_day>?)
    OR (? AND NOT EXISTS (SELECT 1 FROM week_time)))
   ON CONFLICT(person_id,week_start) DO NOTHING`).bind(person.id,week,shift(week,6),week,at,person.id,person.revision,policy?.revision??null,locked,Number(empty)))
 }
 const byPerson=new Map(people.filter(p=>!p.value.privacyErased).map(p=>[p.id,p]))
 const zones=new Set([...byPerson.values()].map(p=>p.value.timezone))
 const local=new Map([...zones].map(zone=>[zone,localMinute(at,zone)]))
 for(const [key,hasDraft] of weeks){
  if(!hasDraft||seen.has(key))continue
  const [personId,week]=key.split(':'),person=byPerson.get(personId)
  if(person&&local.get(person.value.timezone)!>dueLocal(week,settings))nudge(person,week,false)
 }
 // Check the latest due week even if no entry was started. Checking only this
 // week avoids issuing a backlog for calendars that were just imported.
 for(const person of byPerson.values()){
  const minute=local.get(person.value.timezone)!,priorWeek=shift(timesheetWeek(minute.slice(0,10)),-7)
  const week=minute>dueLocal(priorWeek,settings)?priorWeek:shift(priorWeek,-7),key=weekKey(person.id,week)
  if(seen.has(key)||weeks.has(key))continue
  if(expectsTime(week,locked,calendars.filter(r=>r.value.personId===person.id),leave.filter(r=>r.value.personId===person.id)))nudge(person,week,true)
 }
 for(let offset=0;offset<writes.length;offset+=50)await env.DB.batch(writes.slice(offset,offset+50))
}

export async function activeTimeReviewers(env:Bindings) {
 return (await env.DB.prepare(`SELECT DISTINCT g.person_id AS personId,g.role FROM g_grants g
  JOIN oa_operators o ON o.id=g.operator_id JOIN g_people p ON p.id=g.person_id
  WHERE g.enabled=1 AND g.role IN ('lead','finance') AND o.status='active' AND o.role<>'owner'
  AND COALESCE(json_extract(p.data,'$.privacyErased'),0)=0`).all<Reviewer>()).results
}

function assignedReview(a:Actor,row:Row,engagement:Row,delegations:Row[],reviewers:Reviewer[],today:string,settings:ReturnType<typeof reviewSettings>) {
 const v=row.value
 if(settings.separation&&a.personId===v.personId)return false
 const approvals=v.reviewApprovals??[]
 if(approvals.length)return finance(a)&&approvals.every((p:{operatorId:string;personId:string|null})=>p.operatorId!==a.session.operator.id&&(!p.personId||p.personId!==a.personId))
 const delegates=reviewers.filter(r=>(!settings.separation||r.personId!==v.personId)&&delegations.some(d=>activeDelegation(d,engagement,r,today,v.workDate)))
 if(delegates.length)return delegates.some(r=>r.personId===a.personId&&r.role===a.role)
 const lead=reviewers.find(r=>r.role==='lead'&&r.personId===engagement.value.leadId&&(!settings.separation||r.personId!==v.personId))
 return lead?a.role==='lead'&&a.personId===lead.personId:settings.reviewLevels===1&&finance(a)
}

export async function timesheetReminders(env:Bindings,a:Actor,data:{time:Row[];engagements:Row[];people:Row[];timePolicies:Row[];calendars:Row[];leave:Row[]},allTime:Row[],reviewers:Reviewer[],at:number) {
 if(!['staff','lead','finance','owner'].includes(a.role))return []
 const policy=data.timePolicies[0],settings=reviewSettings(policy),locked=policy?.value.lockThrough??''
 const nudges=a.personId?(await env.DB.prepare('SELECT * FROM g_timesheet_nudges WHERE person_id=?').bind(a.personId).all<Nudge>()).results:[]
 const mayReview=finance(a)||a.role==='lead'
 const delegations=mayReview&&data.time.some(r=>r.value.status==='submitted')?await all(env,'timeDelegations'):[]
 const today=workDate(at,a.timezone),items=new Map<string,Reminder>()
 const byWeek=new Map(nudges.map(n=>[n.week_start,n.first_reminded_at]))
 const people=new Map(data.people.map(p=>[p.id,p.value.timezone])),engagements=new Map(data.engagements.map(r=>[r.id,r]))
 const workerZone=people.get(a.personId??'')??a.timezone,workerMinute=localMinute(at,workerZone)
 if(a.personId&&nudges.length){
  const recorded=new Set(allTime.filter(r=>r.value.personId===a.personId).map(r=>timesheetWeek(r.value.workDate)))
  const calendars=data.calendars.filter(r=>r.value.personId===a.personId),leave=data.leave.filter(r=>r.value.personId===a.personId)
  for(const nudge of nudges){
   const weekStart=nudge.week_start,due=dueLocal(weekStart,settings),id=`${weekKey(a.personId,weekStart)}:worker`
   if(!recorded.has(weekStart)&&workerMinute>due&&expectsTime(weekStart,locked,calendars,leave))items.set(id,{id,personId:a.personId,weekStart,kind:'submit',entryIds:[],timezone:workerZone,dueLocal:due,firstRemindedAt:nudge.first_reminded_at})
  }
 }
 for(const row of data.time){
  const v=row.value
  if(v.workDate<=locked||v.status==='approved')continue
  const weekStart=timesheetWeek(v.workDate),timezone=people.get(v.personId)??a.timezone,due=dueLocal(weekStart,settings)
  const firstRemindedAt=v.personId===a.personId?byWeek.get(weekStart)??null:null
  let kind:Reminder['kind']
  if(v.status==='submitted'){
   const engagement=engagements.get(v.engagementId)
   if(!mayReview||!engagement||!assignedReview(a,row,engagement,delegations,reviewers,today,settings))continue
   kind='review'
  }else{
   if(v.personId!==a.personId)continue
   if(v.status==='returned')kind='returned'
   else if(v.status==='draft'&&firstRemindedAt!==null&&workerMinute>due)kind='submit'
   else continue
  }
  const id=`${weekKey(v.personId,weekStart)}:${kind==='review'?'review':'worker'}`
  const item:Reminder=items.get(id)??{id,personId:v.personId,weekStart,kind,entryIds:[],timezone,dueLocal:due,firstRemindedAt}
  if(kind==='returned')item.kind=kind
  item.entryIds.push(row.id)
  items.set(id,item)
 }
 return [...items.values()].sort((a,b)=>a.weekStart.localeCompare(b.weekStart)||a.id.localeCompare(b.id))
}
