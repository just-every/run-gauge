import type { Bindings } from '../auth.server'
import { type Row, workDate } from './model'
import { type Actor, all, finance } from './store'
import { activeDelegation, dueLocal, localMinute, reviewSettings, timesheetWeek } from './time-review'

type Nudge = {person_id:string;week_start:string;first_reminded_at:number}
type Reviewer = {personId:string;role:string}
type Reminder = {
 id:string;personId:string;weekStart:string;kind:'submit'|'returned'|'review';entryIds:string[]
 dueLocal:string;timezone:string;firstRemindedAt:number|null
}

/** The cron records one overdue nudge per worker and week. The open queue is
 * derived from current time revisions and assignments, so a late cron cannot
 * reopen approved work or leave a reminder with a previous recipient. */
export async function runTimesheetReminders(env:Bindings,at:number) {
 const [policy]=await all(env,'timePolicies'),settings=reviewSettings(policy)
 const [drafts,existing]=await env.DB.batch<{person_id:string;work_date:string;timezone:string;person_revision:string;week_start:string}>([
  env.DB.prepare(`SELECT DISTINCT t.person_id, json_extract(t.data,'$.workDate') AS work_date,
   json_extract(p.data,'$.timezone') AS timezone, p.revision AS person_revision
   FROM g_time t JOIN g_people p ON p.id=t.person_id
   WHERE t.status='draft' AND COALESCE(json_extract(p.data,'$.privacyErased'),0)=0
   AND json_extract(t.data,'$.workDate')>?`).bind(policy?.value.lockThrough??''),
  env.DB.prepare('SELECT person_id,week_start FROM g_timesheet_nudges'),
 ])
 const seen=new Set(existing.results.map(r=>`${r.person_id}:${r.week_start}`)),local=new Map<string,string>(),writes:D1PreparedStatement[]=[]
 for(const draft of drafts.results){
  const week=timesheetWeek(draft.work_date),key=`${draft.person_id}:${week}`
  if(seen.has(key))continue
  if(!local.has(draft.timezone))local.set(draft.timezone,localMinute(at,draft.timezone))
  if(local.get(draft.timezone)!<=dueLocal(week,settings))continue
  seen.add(key)
  const sunday=new Date(Date.parse(week)+6*86400000).toISOString().slice(0,10)
  writes.push(env.DB.prepare(`INSERT INTO g_timesheet_nudges (person_id,week_start,first_reminded_at)
   SELECT p.id,?,? FROM g_people p WHERE p.id=? AND p.revision=?
   AND (SELECT revision FROM g_timePolicies WHERE id='agency') IS ?
   AND EXISTS (SELECT 1 FROM g_time t WHERE t.person_id=p.id AND t.status='draft'
    AND json_extract(t.data,'$.workDate') BETWEEN ? AND ? AND json_extract(t.data,'$.workDate')>?)
   ON CONFLICT(person_id,week_start) DO NOTHING`).bind(week,at,draft.person_id,draft.person_revision,policy?.revision??null,week,sunday,policy?.value.lockThrough??''))
 }
 for(let offset=0;offset<writes.length;offset+=50)await env.DB.batch(writes.slice(offset,offset+50))
}

export async function activeTimeReviewers(env:Bindings) {
 return (await env.DB.prepare(`SELECT DISTINCT g.person_id AS personId,g.role FROM g_grants g
  JOIN oa_operators o ON o.id=g.operator_id JOIN g_people p ON p.id=g.person_id
  WHERE g.enabled=1 AND g.role IN ('lead','finance') AND o.status='active' AND o.role='member'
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

export async function timesheetReminders(env:Bindings,a:Actor,data:{time:Row[];engagements:Row[];people:Row[];timePolicies:Row[]},reviewers:Reviewer[],at:number) {
 if(!['staff','lead','finance','owner'].includes(a.role))return []
 const policy=data.timePolicies[0],settings=reviewSettings(policy),locked=policy?.value.lockThrough??''
 const nudges=a.personId?(await env.DB.prepare('SELECT * FROM g_timesheet_nudges WHERE person_id=?').bind(a.personId).all<Nudge>()).results:[]
 const mayReview=finance(a)||a.role==='lead'
 const delegations=mayReview&&data.time.some(r=>r.value.status==='submitted')?await all(env,'timeDelegations'):[]
 const today=workDate(at,a.timezone),items=new Map<string,Reminder>()
 const byWeek=new Map(nudges.map(n=>[n.week_start,n.first_reminded_at]))
 const people=new Map(data.people.map(p=>[p.id,p.value.timezone])),engagements=new Map(data.engagements.map(r=>[r.id,r]))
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
   else if(v.status==='draft'&&firstRemindedAt!==null&&localMinute(at,timezone)>due)kind='submit'
   else continue
  }
  const id=`${v.personId}:${weekStart}:${kind==='review'?'review':'worker'}`
  const item:Reminder=items.get(id)??{id,personId:v.personId,weekStart,kind,entryIds:[],timezone,dueLocal:due,firstRemindedAt}
  if(kind==='returned')item.kind=kind
  item.entryIds.push(row.id)
  items.set(id,item)
 }
 return [...items.values()].sort((a,b)=>a.weekStart.localeCompare(b.weekStart)||a.id.localeCompare(b.id))
}
