import type { Bindings } from '../auth.server'
import { sha256 } from '../modules/import-kit/src/d1/index'
import { calendarFile, type CalendarEvent } from './calendar-file'
import { type Value, integer, need, text, uuid } from './model'
import { type Actor, type Transaction, fence, get } from './store'
import { timeCommand } from './time'

interface Source {
 id: string
 revision: string
 name: string
 events: CalendarEvent[]
 skipped: number
}
type StoredSource = Omit<Source,'events'> & { events:string }
type ClockInterval = { start_ms:number; end_ms:number|null }
const ownSources = 'FROM g_calendar_evidence WHERE person_id=? AND operator_id=?'
const ownerLink = 'SELECT 1 FROM g_grants WHERE operator_id=? AND person_id=? AND enabled=1 AND version=?'
const maxSources = 10

function worker(a: Actor) {
 if(a.session.kind!=='native'||a.appKey||!a.personId||!['owner','finance','lead','staff'].includes(a.role))return null
 return {personId:a.personId,operatorId:a.session.operator.id}
}

async function recordedClock(env: Bindings, personId: string, start: number, end: number) {
 return (await env.DB.prepare('SELECT start_ms,end_ms FROM g_time WHERE person_id=? AND start_ms<? AND (end_ms IS NULL OR end_ms>?) ORDER BY start_ms').bind(personId,end,start).all<ClockInterval>()).results
}

/** Use the longest open part of the event, with the earlier part winning a tie. */
export function missingInterval(event: CalendarEvent, recorded: ClockInterval[]) {
 let start=event.start, best={start,durationSeconds:0}
 const gap=(end:number)=>({start,durationSeconds:Math.floor((end-start)/1000)})
 for(const row of recorded){
  const end=row.end_ms??Infinity
  if(end<=start)continue
  if(row.start_ms>=event.end)break
  const before=gap(row.start_ms)
  if(before.durationSeconds>best.durationSeconds)best=before
  start=Math.max(start,Math.ceil(end/1000)*1000)
  if(start>=event.end)break
 }
 const last=gap(event.end)
 if(last.durationSeconds>best.durationSeconds)best=last
 return best.durationSeconds?best:null
}

export async function calendarInbox(env: Bindings, a: Actor) {
 const own=worker(a)
 if(!own)return null
 const person=await get(env,'people',own.personId)
 const rows=(await env.DB.prepare(`SELECT id,revision,name,events,skipped ${ownSources} ORDER BY created_at DESC,id`).bind(own.personId,own.operatorId).all<StoredSource>()).results
 const sources=rows.map(({events,...source})=>({...source,events:JSON.parse(events) as CalendarEvent[]}))
 const active=sources.flatMap(source=>source.events)
 const recorded=active.length?await recordedClock(env,own.personId,Math.min(...active.map(e=>e.start)),Math.max(...active.map(e=>e.end))):[]
 if(a.role==='owner')need(await env.DB.prepare(ownerLink).bind(own.operatorId,own.personId,a.grantVersion).first(),'Your worker link changed; reload',403)
 await fence(env,a)
 return {
  timezone:person.value.timezone as string,
  sources:sources.map(({events,...source})=>({...source,suggestions:events.map(event=>({event,interval:missingInterval(event,recorded)}))})),
 }
}

export async function calendarEvidenceCommand(env: Bindings, a: Actor, tx: Transaction, action: string, input: Value) {
 if(!['calendarEvidence:upload','calendarEvidence:withdraw','calendarEvidence:confirm','calendarEvidence:dismiss'].includes(action))return null
 const own=worker(a)
 need(own,'The calendar inbox requires a native session linked to your worker profile',403)
 if(a.role==='owner')tx.guard(`EXISTS(${ownerLink})`,own.operatorId,own.personId,a.grantVersion)
 if(action==='calendarEvidence:upload'){
  const file=input.file
  need(file instanceof File&&/\.ics$/i.test(file.name)&&file.size>0,'Choose an iCalendar (.ics) file')
  need(file.size<=256*1024,'Calendar files are limited to 256 KiB',413)
  const name=text(file.name,'Calendar filename',255), bytes=new Uint8Array(await file.arrayBuffer()), digest=sha256(bytes)
  let content:string
  try{content=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{need(false,'Save the calendar file as UTF-8')}
  const person=await get(env,'people',own.personId)
  const {events,skipped}=calendarFile(content,person.value.timezone,Date.now())
  need(events.length,'No supported past timed events were found in this calendar')
  const sources=(await env.DB.prepare(`SELECT digest ${ownSources}`).bind(own.personId,own.operatorId).all<{digest:string}>()).results
  need(!sources.some(source=>source.digest===digest),'This calendar file is already in your inbox',409)
  need(sources.length<maxSources,'Withdraw a calendar source before adding another',409)
  tx.observe('people',person)
  tx.guard(`(SELECT COUNT(*) ${ownSources})<?`,own.personId,own.operatorId,maxSources)
  const id=uuid(),revision=uuid()
  tx.sql('INSERT INTO g_calendar_evidence(id,revision,operator_id,person_id,name,digest,created_at,events,skipped) VALUES(?,?,?,?,?,?,?,?,?)',id,revision,own.operatorId,own.personId,name,digest,Date.now(),JSON.stringify(events),skipped)
  tx.audit(action,'calendarEvidence',id,{status:'active'},{revision})
  return {id,revision}
 }

 const id=text(input.id,'Calendar source'), revision=text(input.revision,'Calendar source revision')
 const source=await env.DB.prepare(`SELECT id,revision,events ${ownSources} AND id=?`).bind(own.personId,own.operatorId,id).first<Pick<StoredSource,'revision'|'events'>>()
 need(source,'Calendar source is unavailable or withdrawn',404)
 need(source.revision===revision,'Calendar source changed; reload the inbox',409)
 tx.guard(`EXISTS(SELECT 1 ${ownSources} AND id=? AND revision=?)`,own.personId,own.operatorId,id,revision)
 const nextRevision=uuid()
 if(action==='calendarEvidence:withdraw'){
  tx.sql('DELETE FROM g_calendar_evidence WHERE id=?',id)
  tx.audit(action,'calendarEvidence',id,{status:'withdrawn'},{previousRevision:revision,revision:nextRevision})
  return {id,revision:nextRevision}
 }

 const events=JSON.parse(source.events) as CalendarEvent[]
 const event=events.find(event=>event.id===input.suggestionId)
 need(event,'This calendar suggestion is no longer available',409)
 tx.sql('UPDATE g_calendar_evidence SET revision=?,events=? WHERE id=?',nextRevision,JSON.stringify(events.filter(e=>e.id!==event.id)),id)
 if(action==='calendarEvidence:dismiss'){
  tx.audit(action,'calendarEvidence',id,{status:'suggestion-dismissed'},{previousRevision:revision,revision:nextRevision})
  return {id,revision:nextRevision}
 }
 need([true,false,'true','false'].includes(input.billable),'Choose billable or nonbillable explicitly')
 const interval=missingInterval(event,await recordedClock(env,own.personId,event.start,event.end))
 need(interval&&interval.start===integer(input.suggestedStart,'Suggested start',1,Number.MAX_SAFE_INTEGER),'The missing interval changed; review it again',409)
 const seconds=integer(input.actualDurationSeconds,'Actual duration in seconds',1,interval.durationSeconds)
 const draft=await timeCommand(env,a,tx,'time:save',{
  personId:own.personId,engagementId:input.engagementId,taskId:input.taskId,service:input.service,
  start:interval.start,end:interval.start+seconds*1000,timezone:input.workTimezone,billable:input.billable,notes:input.notes,
 },{type:'calendar-evidence',sourceId:id,suggestionId:event.id})
 return draft
}
