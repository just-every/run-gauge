import type { Bindings } from '../auth.server'
import { type Value, type Row, need, text, instant, zone, flag, workDate, integer, date } from './model'
import { phaseFor } from './budget-phases'
import { freeze } from './rate-cards'
import { assertRetainerSourceEditable } from './retainer-source-lock'
import { enforceTimeReview, timeReviewer, reviewSettings, activeDelegation } from './time-review'
import { assertTimeUnlocked, observedPolicy } from './time-policy'
import { type Actor, Transaction, finance, access, get, all } from './store'
import { browserTimerScope, browserTimerTask } from './browser-timer'
import { assertPeriodWritable } from './period-locks'
import { confirmedWallTime } from './form-input'

export const desktopTimerScope = 'projects:read timer:read timer:write'
export const timerRunning = (v: Value) => v.start != null && v.end === null && v.status === 'draft'

function entryInstant(input: Value, field: 'start' | 'end', timezone: string, old?: Row) {
 const wallTime = input[`${field}WallTime`]
 if (wallTime === undefined) return instant(input[field])
 // A note edit must keep the exact saved instant, including its offset and milliseconds.
 const previous = old?.value.timezone === timezone ? old.value[field] ?? undefined : undefined
 return confirmedWallTime(wallTime,input[`${field}Offset`],timezone,previous,field)
}

function recoveredIntervals(v: Value, end: number, split: boolean) {
 const intervals: Value[] = []
 let start = v.start as number
 do {
  const day = workDate(start,v.timezone)
  let boundary = end
  if (split && workDate(end - 1,v.timezone) !== day) {
   // Find the first instant on the next local work day. Elapsed days need not be 24 hours.
   let low = start, high = end
   while (high - low > 1) {
    const mid = low + Math.floor((high - low) / 2)
    if (workDate(mid,v.timezone) === day) low = mid
    else high = mid
   }
   boundary = high
  }
  const durationSeconds = Math.round((boundary - start) / 1000)
  need(durationSeconds > 0,'Each draft interval needs at least one second. Choose Keep one interval if the midnight split is too short')
  intervals.push({...v,start,end:boundary,workDate:day,durationSeconds})
  start = boundary
 } while (start < end)
 need(!split || intervals.length > 1,'Choose Keep one interval if the confirmed time does not cross midnight')
 return intervals
}

async function recoverTimer(env: Bindings, tx: Transaction, row: Row, input: Value) {
 const v = row.value
 need(timerRunning(v),'Timer already stopped',409)
 need(['keep','split','discard'].includes(input.mode),'Choose how to recover the timer')
 await assertRetainerSourceEditable(env,tx,row)
 if (input.mode === 'discard') {
  await assertPeriodWritable(env,tx,'time',v)
  tx.observe('time',row)
  tx.sql('DELETE FROM g_time WHERE id=?',row.id)
  tx.audit('timer:recover','time',row.id,{mode:'discard',engagementId:v.engagementId,personId:v.personId},{previousRevision:row.revision})
  return {id:row.id,revision:null}
 }
 const end = input.stopWallTime === undefined ? instant(input.end) : confirmedWallTime(input.stopWallTime,input.stopOffset,v.timezone)
 need(end > v.start,'Stop time must be after the timer started')
 need(end <= Date.now(),'Stop time cannot be in the future')
 const [first,...rest] = recoveredIntervals(v,end,input.mode === 'split')
 if (rest.length) await assertTimeUnlocked(env,tx,rest.map(entry=>entry.workDate))
 const saved = await tx.record('time',first,row,undefined,'timer:recover')
 for (const interval of rest) await tx.record('time',interval,undefined,undefined,'timer:recover')
 return saved
}
export async function snapshotRates(env: Bindings,tx: Transaction,row: Row) {
 const engagement = await get(env,'engagements',row.value.engagementId); tx.observe('engagements',engagement)
 // Internal approvals freeze declared labor cost without inventing client terms.
 if (engagement.value.type === 'internal') { need(!row.value.billable,'Internal time cannot be billable'); return freeze(env,tx,row,engagement,{mode:'internal',roundingSeconds:1,budgetId:null}) }
 const budgets = (await all(env,'budgets')).filter(b=> b.value.engagementId === row.value.engagementId && b.value.status === 'approved').sort((x,y)=>y.value.approvedAt-x.value.approvedAt)
 need(budgets[0],'Approve engagement terms first'); tx.observe('budgets',budgets[0]);tx.guard("(SELECT COUNT(*) FROM g_budgets WHERE engagement_id=? AND status='approved')=?",row.value.engagementId,budgets.length)
 need(budgets[0].value.currency === engagement.value.currency, 'Terms currency differs from engagement; no implicit FX')
 const phase=await phaseFor(env,tx,engagement.id,row.value.phaseKey)
 return freeze(env,tx,row,engagement,{mode:phase?.mode??budgets[0].value.mode,roundingSeconds:budgets[0].value.roundingSeconds,budgetId:budgets[0].id})
}
type CalendarSource = {type:'calendar-evidence';sourceId:string;suggestionId:string}
export async function timeCommand(env: Bindings,a: Actor,tx: Transaction,action: string,input: Value,source?:CalendarSource): Promise<Row | {id:string;revision:null} | null> {
 if (!['time:save','timer:start','timer:stop','timer:recover','time:submit','time:return','time:approve','time:correct'].includes(action)) return null
 if (action === 'time:save' || action === 'timer:start') {
  const browser = action === 'timer:start' && a.appKey?.scope === browserTimerScope
  const old = input.id ? await get(env,'time',input.id) : undefined
  if (old) { need(finance(a) || a.personId === old.value.personId, 'Only your own entry', 403); const original = await access(env,a,old.value.engagementId); tx.observe('engagements',original); need(old.value.personId === input.personId && old.value.engagementId === input.engagementId,'Cannot move an existing entry'); need(old.revision === input.revision,'Entry changed; reload',409); need(['draft','returned'].includes(old.value.status),'Submitted or approved entries require return/correction',409) }
  if(a.appKey&&old)need(old.value.status==='draft','App credentials edit draft time only',403)
  if(old)need(!timerRunning(old.value),'Stop or recover the running timer first',409)
  if(old)await assertRetainerSourceEditable(env,tx,old)
  if(old)await assertTimeUnlocked(env,tx,[old.value.workDate])
  const policy=await observedPolicy(env,tx),settings=reviewSettings(policy)
  const person = await get(env,'people',text(input.personId,'Person')); need(finance(a) || a.personId === person.id,'You can only record your own time',403); tx.observe('people',person)
  if(source)need(input.timezone===person.value.timezone,'Your work timezone changed; review the suggestion again',409)
  const e = await access(env,a,text(input.engagementId,'Engagement')); tx.observe('engagements',e)
  const taskId = text(input.taskId,'Task')
  const task = browser ? await browserTimerTask(env,e.id,taskId) : await get(env,'tasks',taskId)
  need(task.value.engagementId === e.id,'Task belongs to another engagement'); tx.observe('tasks',task)
  if(browser)need(!old&&e.revision===input.projectRevision&&task.revision===input.taskRevision,'Project or task changed; reopen the popup',409)
  const phase=await phaseFor(env,tx,e.id,task.value.phaseKey)
  const service=browser?(phase?.service??'Delivery'):input.service
  const defaultBillable=settings.serviceBillability[String(service)]??true
  const billable=browser?defaultBillable&&e.value.type!=='internal'&&task.value.billable!==false:input.billable===undefined?defaultBillable:flag(input.billable)
  need(e.value.type !== 'internal' || !billable,'Internal time cannot be billable')
  need(task.value.billable!==false||!billable,'This task is nonbillable')
  const timezone = zone(browser?(person.value.timezone??a.timezone):input.timezone)
  const dateOnly=old?.value.source?.clockInstants==='not-supplied'
  const start = dateOnly ? null : action === 'timer:start' ? Date.now() : entryInstant(input,'start',timezone,old)
  const end = dateOnly || action === 'timer:start' ? null : entryInstant(input,'end',timezone,old)
  need(end === null || end > start!,'End must follow start'); need(end === null || end <= Date.now()+60000,'Time cannot end in the future')
  await assertTimeUnlocked(env,tx,[dateOnly?date(input.workDate):workDate(start!,timezone)])
  if(phase)need(String(service).toLowerCase()===phase.service.toLowerCase(),'Use the approved phase service for this task')
  const timeSource=browser?{kind:'browser-timer',issueUrl:input.issueUrl}:old?.value.source??source??null
  const returned=old?.value.status==='returned'
  return tx.record('time',{...(phase?{phaseKey:phase.key}:{}),engagementId:e.id,personId:person.id,taskId:task.id,service:text(service,'Service'),notes:String(input.notes ?? '').slice(0,4000),billable,start,end,durationSeconds:dateOnly ? integer(input.durationSeconds,'Actual duration seconds',1,86400) : end === null ? null : Math.round((end-start!)/1000),timezone,workDate:dateOnly ? date(input.workDate) : workDate(start!,timezone),status:returned?'returned':'draft',...(returned?{reviewNote:old.value.reviewNote}:{}),source:timeSource},old)
 }
 const row = await get(env,'time',text(input.id,'Entry')); need(row.revision === input.revision,'Entry changed; reload',409)
 await assertTimeUnlocked(env,tx,[row.value.workDate])
 const v = {...row.value}; const manage = ['time:approve','time:return','time:correct'].includes(action)
 const e = manage&&action!=='time:correct' ? await timeReviewer(env,a,tx,row) : await access(env,a,v.engagementId,manage); tx.observe('engagements',e)
 if (!manage) need(finance(a) || a.personId === v.personId,'Only your own entry',403)
 if (action === 'timer:recover') return recoverTimer(env,tx,row,input)
 if (action === 'timer:stop') {
  need(timerRunning(v),'Timer already stopped',409)
  if(a.appKey){
   need(input.confirmed===true&&['stop','keep-idle','trim-idle','choose-end'].includes(input.decision),'Confirm the stop time or idle correction')
   v.end=instant(input.end)
   need(v.end<=Date.now()+60000,'Time cannot end in the future')
   v.timerStopDecision=input.decision
  }else{
   v.end=Date.now()
   need(workDate(v.end,v.timezone)===v.workDate,'Review the overnight timer and confirm the actual stop time',409)
  }
  v.durationSeconds=Math.round((v.end-v.start)/1000)
  need(v.end>v.start&&(!a.appKey||v.durationSeconds>0),'Timer has no elapsed duration')
 }
 if (action === 'time:submit') { need(v.durationSeconds > 0 && ['draft','returned'].includes(v.status),'Stop the timer and save a draft first'); const policy=await observedPolicy(env,tx);await enforceTimeReview(env,a,tx,row,policy);v.status='submitted';v.submittedAt=Date.now();v.reviewApprovals=[];v.reviewPolicyRevision=policy?.revision??null }
 if (action === 'time:return') { need(v.status === 'submitted','Only submitted time can be returned'); v.status='returned'; v.reviewNote=text(input.reason,'Return reason');v.reviewApprovals=[] }
 if (action === 'time:approve') { need(v.status === 'submitted','Approve the exact submitted revision'); const policy=await observedPolicy(env,tx),settings=await enforceTimeReview(env,a,tx,row,policy)
  need((v.reviewPolicyRevision??null)===(policy?.revision??null),'Review policy changed; return and resubmit the entry',409)
  const approvals=v.reviewApprovals??[]
  if(settings.reviewLevels===2&&!approvals.length){
   const delegates=await all(env,'timeDelegations'),delegation=delegates.find(d=>activeDelegation(d,e,a,workDate(Date.now(),a.timezone),v.workDate))
   need(a.role==='lead'&&e.value.leadId===a.personId||delegation,'First review requires the engagement lead or their active delegate',403)
   if(delegation)tx.observe('timeDelegations',delegation)
  }
  need(!settings.separation||a.personId!==v.personId,'Separation policy forbids self-approval',403)
  need(!approvals.some((p:Value)=>p.operatorId===a.session.operator.id||p.personId&&p.personId===a.personId),'Two review levels need different people',403)
  if(approvals.length>0)need(finance(a),'Second review requires finance',403)
  v.reviewApprovals=[...approvals,{operatorId:a.session.operator.id,personId:a.personId,at:Date.now(),revision:row.revision}]
  if(v.reviewApprovals.length===settings.reviewLevels){v.economics=await snapshotRates(env,tx,row);v.status='approved';v.approvedBy=a.session.operator.id;v.approvedAt=Date.now()} }
 if (action === 'time:correct') { await assertRetainerSourceEditable(env,tx,row); need(v.status === 'approved','Only approved entries need audited correction'); v.status='returned'; v.reviewNote=text(input.reason,'Correction reason'); v.reviewApprovals=[];delete v.submittedAt;delete v.economics; delete v.approvedBy; delete v.approvedAt }
 return tx.record('time',v,row,undefined,action)
}
