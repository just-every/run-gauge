import type { Bindings } from '../auth.server'
import { type Actor, Transaction, all, get, fence } from './store'
import { type Kind, type Value, type Row, Fault, need, text, instant, workDate } from './model'
import { canonicalJson,sha256 } from '../modules/import-kit/src/d1/index'
import { reports } from './reports'
import { latestCommercial } from './commercial-proposals'
import { recoveryClosureOutcome } from './recovery-outcomes'
import { deliveryDrift, deliveryPlansFor } from './delivery-drift'
const owner=(a:Actor)=>need(a.role==='owner'&&a.session.kind==='native'&&!a.scheduled&&!a.clientProposal,'Only the native owner manages operational cases under the current policy',403)
const sourceKinds:Kind[]=['opportunities','engagements','milestones','resourceRequests','budgetAlerts','packets']
async function source(env:Bindings,ref:unknown,tx?:Transaction){
 const m=text(ref,'Exact source reference',300).match(/^([a-zA-Z]+):([^:@]+)@([^@]+)$/)
 need(m&&sourceKinds.includes(m[1] as Kind),'Choose an exact current risk, input, staffing or billing source')
 const kind=m[1] as Kind,row=await get(env,kind,m[2]);need(row.revision===m[3],'Case source changed; review it again',409);tx?.observe(kind,row)
 return {kind,row}
}
// The native owner is the default responsible person (null). Reassignment names an
// existing active member and grants that person no case access (ct, 22 Oct).
export async function caseAssignee(env:Bindings,tx:Transaction,id:unknown,{allowUnavailable=false}={}){
 if(id===undefined||id===null||id==='')return null
 try{
  const row=await get(env,'people',text(id,'Responsible person'))
  const active="NOT EXISTS(SELECT 1 FROM g_privacyExits WHERE json_extract(data,'$.personId')=?)"
  need(await env.DB.prepare(`SELECT 1 WHERE ${active}`).bind(row.id).first(),'An exited worker cannot own a case',409)
  tx.observe('people',row);tx.guard(active,row.id)
  return row.id
 }catch(error){
  if(allowUnavailable&&error instanceof Fault&&[404,409,410].includes(error.status))return null
  throw error
 }
}
async function context(env:Bindings,row:Value){
 const current=await get(env,row.source.kind,row.source.id)
 const engagementId=row.source.kind==='engagements'?current.id:current.value.engagementId??null
 const engagement=engagementId?await get(env,'engagements',engagementId):null
 const opportunityId=row.source.kind==='opportunities'?current.id:engagement?.value.opportunityId??null
 const opportunity=opportunityId?await get(env,'opportunities',opportunityId):null
 return {current,engagement,opportunity,engagementId:engagementId??opportunity?.value.engagementId??null,opportunityId}
}
// One agency-date baseline and candidate projection; case text and history never
// enter the economic hash, so an attempt or rewording cannot manufacture recovery.
export async function caseForecast(env:Bindings,a:Actor,value:Value,tx?:Transaction){
 owner(a);await fence(env,a)
 const ctx=await context(env,value),day=value.asOf??workDate(Date.now(),a.timezone),r=await reports(env,a,day,day,undefined,day)
 const projection={asOf:day,forecast:r.forecast?.engagements.find(e=>e.engagementId===ctx.engagementId)??null,cash:r.cash?.engagements.find(e=>e.engagementId===ctx.engagementId)??null,pipeline:r.pipeline.flatMap(p=>[...p.weighted,...p.booked].filter((x:any)=>x.id===ctx.opportunityId||x.source===`opportunities:${ctx.opportunityId}`||x.engagementId===ctx.engagementId))}
 const inputs:Value[]=[]
 for(const k of ['engagements','opportunities','budgets','milestones','time','expenses','staffing','rates','rateWithdrawals','people','calendars','leave','retainers','retainerPeriods','retainerCloses','retainerAdjustments','invoices','invoiceCorrections','payments','paymentPromises','clients','agencyCalendars','retainerSchedules','retainerCharges','retainerRuns','fixedCharges','timeSlices','capWriteDowns'] as Kind[]){
  // Every actual input is fenced, including rate/calendar additions. Use the
  // ordinary report's permitted full input set, never a caller's forecast value.
  // Transaction guards bind stored rows, including private fields hidden by the report.
  const rows=await all(env,k);inputs.push({kind:k,rows:rows.map(x=>({id:x.id,revision:x.revision}))})
  if(tx){for(const row of rows)tx.observe(k,row);tx.guard(`(SELECT COUNT(*) FROM g_${k})=?`,rows.length)}
 }
 const economicHash=sha256(canonicalJson(projection)),fingerprint=sha256(canonicalJson({projection,inputs}))
 return {projection,economicHash,fingerprint,engagementId:ctx.engagementId,opportunityId:ctx.opportunityId,changed:economicHash!==value.baseline?.economicHash}
}
async function event(tx:Transaction,row:Row,type:string,reason:string,details:Value={}){return tx.record('caseEvents',{caseId:row.id,type,reason,...details,by:tx.actor.session.operator.id,at:Date.now()},undefined,undefined,'case:'+type)}
async function openCase(env:Bindings,a:Actor,tx:Transaction,action:string,fields:Value,reason:string,now=Date.now()){
 const value={...fields,asOf:workDate(now,a.timezone),status:'open',replyState:'awaiting',openedAt:now,openedBy:a.session.operator.id}
 const baseline=await caseForecast(env,a,value,tx)
 const row=await tx.record('operationalCases',{...value,baseline:{economicHash:baseline.economicHash,projection:baseline.projection,fingerprint:baseline.fingerprint}},undefined,undefined,action)
 await event(tx,row,'opened',reason)
 return row
}

export async function recoveryCase(env:Bindings,a:Actor,input:Value) {
 owner(a)
 const row=await get(env,'operationalCases',text(input.caseId,'Recovery case'))
 need(row.revision===input.caseRevision&&row.value.status!=='closed'&&row.value.deliveryDrift,'Recovery case changed or closed; reopen it in Review',409)
 return row
}

/** The owner can assign the exact billing blocker directly from the retainer queue. */
export async function assignRetainerBlocker(env:Bindings,a:Actor,tx:Transaction,period:Row,input:Value){
 owner(a)
 const existing=(await all(env,'operationalCases')).find(r=>r.value.source.kind==='retainerPeriods'&&r.value.source.id===period.id&&r.value.status!=='closed')
 need((existing?.revision??'')===(input.caseRevision??''),'Retainer blocker changed; reload',409)
 if(!existing)tx.guard("NOT EXISTS(SELECT 1 FROM g_operationalCases WHERE json_extract(data,'$.source.kind')='retainerPeriods' AND json_extract(data,'$.source.id')=? AND json_extract(data,'$.status')<>'closed')",period.id)
 const ownerId=await caseAssignee(env,tx,text(input.ownerId,'Responsible person'))
 const nextAction=text(input.nextAction,'Next action'),dueAt=instant(input.dueAt),reason=text(input.reason,'Case decision reason')
 const row=await tx.record('operationalCases',{
  ...(existing?.value??{type:'billing-exception',title:'Retainer overage · '+period.value.periodStart,asOf:workDate(Date.now(),a.timezone),replyState:'awaiting',openedAt:Date.now(),openedBy:a.session.operator.id}),
  source:{kind:'retainerPeriods',id:period.id,revision:period.revision},ownerId,nextAction,dueAt,status:'open',snoozeUntil:null,
 },existing,undefined,tx.action??'retainer:assign-blocker')
 await event(tx,row,existing?'reassigned':'opened',reason,{previousOwnerId:existing?.value.ownerId??null,ownerId,nextAction,dueAt})
 return row
}
export async function openBudgetRiskCase(tx:Transaction,rule:Row,engagement:Row,budget:Row,crossing:Value){
 const {metric,threshold,ownerId,approval}=rule.value,now=Date.now()
 const row=await tx.record('operationalCases',{
  type:'scope-risk',title:`Budget risk: ${engagement.value.name}`,ownerId,
  source:{kind:'budgets',id:budget.id,revision:budget.revision},
  budgetRisk:{ruleId:rule.id,ruleRevision:rule.revision,engagementId:engagement.id,metric,threshold,
   currency:budget.value.currency,...crossing},
  nextAction:'Review the budget crossing and decide whether the project needs a change.',
  dueAt:now+86400000,asOf:workDate(now,tx.actor.timezone),status:'open',replyState:'awaiting',
  openedAt:now,openedBy:approval.by,
 },undefined,undefined,'budgetRisk:open-case')
 await event(tx,row,'opened','Project crossed the owner-approved budget threshold',{authorizedBy:approval.by})
}
export async function caseClosePreview(env:Bindings,a:Actor,input:Value){owner(a);const row=await get(env,'operationalCases',text(input.id,'Case'));need(row.revision===input.revision&&row.value.status!=='closed','Case changed or closed',409);need(row.value.source.kind!=='retainerPeriods','Retainer blockers require separate reconciliation before closure',409);need(!row.value.budgetRisk,'Verified client closure is unavailable for budget-risk cases',409);return {id:row.id,revision:row.revision,...await caseForecast(env,a,row.value)}}

async function recoveryProof(env:Bindings,a:Actor,row:Row,input:Value,tx?:Transaction) {
 need(row.value.source.kind!=='retainerPeriods','Retainer blockers require separate reconciliation before closure',409)
 const ctx=await context(env,row.value)
 need(ctx.engagement && !ctx.opportunityId && row.value.type!=='client-decision','Choose a project-linked internal case for native recovery closure',409)
 tx?.observe(row.value.source.kind,ctx.current)
 if (row.value.source.kind!=='engagements') tx?.observe('engagements',ctx.engagement)
 const scenarioRef=text(input.scenarioRef,'Exact adopted recovery plan',400)
 const [id,revision,...extra]=scenarioRef.split('@')
 need(id&&revision&&!extra.length,'Choose an exact adopted recovery plan')
 const {outcome,targets}=await recoveryClosureOutcome(env,a,{id,revision},ctx.engagement.id,row.value.openedAt,tx)
 const caseRef={id:row.id,revision:row.revision}
 const caseSource={kind:row.value.source.kind,id:ctx.current.id,revision:ctx.current.revision}
 const fingerprint=sha256(canonicalJson({caseRef,caseSource,basisDigest:outcome.basisDigest,observedAsOf:outcome.observedAsOf}))
 return {caseRef,caseSource,caseTitle:row.value.title,engagementId:ctx.engagement.id,scenarioRef,fingerprint,outcome,...targets}
}

export async function caseRecoveryPreview(env:Bindings,a:Actor,input:Value) {
 owner(a)
 const row=await get(env,'operationalCases',text(input.id,'Case'))
 need(row.revision===input.revision&&row.value.status!=='closed','Case changed or closed',409)
 const proof=await recoveryProof(env,a,row,input)
 const current=await get(env,'operationalCases',row.id)
 const ctx=await context(env,current.value)
 const projectRevision=proof.outcome.sources.observed.find(s=>s.kind==='engagements'&&s.id===proof.engagementId)?.revision
 need(current.revision===row.revision&&ctx.current.revision===proof.caseSource.revision&&ctx.engagement?.revision===projectRevision,'Case or project changed; review recovery again',409)
 await fence(env,a)
 return proof
}

export async function caseCommand(env:Bindings,a:Actor,tx:Transaction,action:string,input:Value){
 if(!action.startsWith('case:'))return null
 owner(a)
 if(action==='case:open-recovery'){
  const now=Date.now(),milestone=await get(env,'milestones',text(input.id,'Milestone'))
  need(milestone.revision===input.revision,'Delivery warning changed; reload Review',409)
  const engagement=await get(env,'engagements',milestone.value.engagementId)
  need(engagement.value.type!=='internal','Choose a client milestone')
  const plans=deliveryPlansFor(await all(env,'deliveryPlans'),engagement.id)
  const drift=deliveryDrift(milestone,plans,workDate(now,a.timezone))
  need(drift&&drift.fingerprint===input.driftFingerprint,'Delivery warning changed; reload Review',409)
  tx.observe('milestones',milestone);tx.observe('engagements',engagement)
  for(const plan of plans)tx.observe('deliveryPlans',plan)
  tx.guard("SELECT COUNT(*)=? FROM g_deliveryPlans WHERE json_extract(data,'$.engagementId')=?",plans.length,engagement.id)
  const existing=(await all(env,'operationalCases')).find(r=>r.value.deliveryDrift?.milestone?.id===milestone.id&&r.value.status!=='closed')
  if(existing){tx.observe('operationalCases',existing);return existing}

  tx.guard("NOT EXISTS(SELECT 1 FROM g_operationalCases WHERE json_extract(data,'$.deliveryDrift.milestone.id')=? AND json_extract(data,'$.status')<>'closed')",milestone.id)
  return openCase(env,a,tx,action,{
   type:'scope-risk',title:milestone.value.name,source:{kind:'milestones',...drift.milestone},
   deliveryDrift:{...drift,engagementId:engagement.id},ownerId:null,nextAction:'Compare recovery options with another client project',
   dueAt:now+86400000,
  },drift.reasons.join(' '),now)
 }
 const reason=text(input.reason,'Case decision reason')
 if(action==='case:open'){
  need(['scope-risk','blocked-input','staffing-gap','billing-exception','client-decision'].includes(input.type),'Choose an operational case type')
  const src=await source(env,input.sourceRef,tx)
  return openCase(env,a,tx,action,{type:input.type,title:text(input.title,'Case title',200),source:{kind:src.kind,id:src.row.id,revision:src.row.revision},ownerId:await caseAssignee(env,tx,input.ownerId),nextAction:text(input.nextAction,'Next action'),dueAt:instant(input.dueAt)},reason)
 }
 const row=await get(env,'operationalCases',text(input.id,'Case'));need(row.revision===input.revision,'Case changed; reload',409);need(row.value.status!=='closed','A verified closed case is immutable; open a new case',409);tx.observe('operationalCases',row)
 const v={...row.value}
 if(!['case:reassign','case:escalate'].includes(action))await caseAssignee(env,tx,v.ownerId)
 if(action==='case:edit'){v.nextAction=text(input.nextAction,'Next action');v.dueAt=instant(input.dueAt);await event(tx,row,'edited',reason)}
 else if(action==='case:snooze'){v.snoozeUntil=instant(input.until);need(v.snoozeUntil>Date.now(),'Snooze must end in the future');v.status='snoozed';await event(tx,row,'snoozed',reason,{until:v.snoozeUntil})}
 else if(action==='case:reassign'||action==='case:escalate'){
  const previousOwnerId=v.ownerId;v.ownerId=await caseAssignee(env,tx,input.ownerId);v.nextAction=text(input.nextAction,'Next action');v.dueAt=instant(input.dueAt);v.snoozeUntil=null;v.status=action==='case:escalate'?'escalated':'open';await event(tx,row,action.slice(5),reason,{previousOwnerId,ownerId:v.ownerId,nextAction:v.nextAction,dueAt:v.dueAt})
 }
 else if(action==='case:reply'){
  need(['ambiguous','answered','unverified'].includes(input.replyState),'Choose ambiguous, answered or unverified; a recorded reply is not verified acceptance')
  v.replyState=input.replyState;v.snoozeUntil=null;v.status='open'
  await event(tx,row,'reply',reason,{replyState:v.replyState,externalReference:text(input.externalReference,'External reply reference',500),quotedReply:text(input.quotedReply,'Quoted reply',4000),meaning:'Owner-recorded reply, client identity unverified; quoted text is inert and never completes the case.'})
 }
 else if(action==='case:attempt'){
  const job=await get(env,'providerJobs',text(input.jobId,'Approved request job'));tx.observe('providerJobs',job)
  need(job.value.operation==='email:send'&&job.value.source.kind==='commercialProposals'&&job.value.ownerId===a.session.operator.id&&job.value.attempts>0,'Link an actually attempted owner-approved customer proposal request',409)
  const proposal=await get(env,'commercialProposals',job.value.source.id);tx.observe('commercialProposals',proposal)
  const ctx=await context(env,v);need(ctx.opportunityId&&proposal.value.opportunityId===ctx.opportunityId,'Request belongs to another case source',409)
  const events=(await all(env,'caseEvents')).filter(e=>e.value.caseId===row.id)
  need(!events.some(e=>e.value.jobId===job.id),'This request attempt is already recorded',409)
  tx.guard("NOT EXISTS(SELECT 1 FROM g_caseEvents WHERE json_extract(data,'$.caseId')=? AND json_extract(data,'$.jobId')=?)",row.id,job.id)
  await event(tx,row,'attempt',reason,{jobId:job.id,jobRevision:job.revision,source:job.value.source,status:job.value.status,externalReference:job.value.providerMessageId??null,meaning:'Provider invocation/submission only; delivery, reply and completion remain independent.'})
  v.replyState='awaiting';v.status='open';v.snoozeUntil=null
 }
 else if(action==='case:close-recovery'){
  need(input.confirm==='close-native-recovery','Confirm native recovery closure')
  const proof=await recoveryProof(env,a,row,input,tx)
  need(input.fingerprint===proof.fingerprint,'Recovery records changed; review the current variance again',409)
  need(proof.changed,'No planned change is verified against the case project’s pre-recovery records',409)
  need(proof.eligible,'Recovery targets are unmet or unknown; review the current variance',409)
  const {outcome}=proof
  v.status='closed';v.closedBy=a.session.operator.id;v.closedAt=Date.now();v.snoozeUntil=null
  v.completion={type:'verified-native-recovery',engagementId:proof.engagementId,scenarioId:outcome.id,scenarioRevision:outcome.revision,
   fingerprint:proof.fingerprint,basisDigest:outcome.basisDigest,basis:outcome.basis,asOf:outcome.asOf,from:outcome.from,to:outcome.to,
   observedAsOf:outcome.observedAsOf,caseSource:proof.caseSource,targets:proof.checks,
   dates:outcome.dateVariances,margin:outcome.projects,cash:outcome.months,reason}
  await event(tx,row,'closed',reason,{completion:v.completion})
 }
 else if(action==='case:close'){
  need(!v.budgetRisk,'Verified client closure is unavailable for budget-risk cases',409)
  need(v.source.kind!=='retainerPeriods','Retainer blockers require separate reconciliation before closure',409)
  need(input.confirm==='close-verified-case','Confirm verified closure')
  const accepted=await get(env,'commercialEvents',text(input.acceptanceId,'Verified client acceptance'));tx.observe('commercialEvents',accepted)
  need(accepted.value.type==='accepted'&&accepted.value.at>=v.openedAt,'A current client acceptance after case opening is required',409)
  const proposal=await get(env,'commercialProposals',accepted.value.proposalId);await latestCommercial(env,tx,proposal)
  const ctx=await context(env,v);need(ctx.opportunityId&&proposal.value.opportunityId===ctx.opportunityId&&ctx.engagementId,'Client acceptance must be reflected in this case source and its converted engagement',409)
  need(accepted.value.fingerprint===proposal.value.fingerprint&&accepted.value.proposalRevision===proposal.revision&&proposal.value.status==='released','Acceptance belongs to stale or revoked commercial terms',409)
  const authority="EXISTS(SELECT 1 FROM g_commercial_proposal_authority c JOIN oa_operators recipient ON recipient.id=c.recipient_id JOIN oa_operators owner ON owner.id=c.owner_id WHERE c.proposal_id=? AND c.revision=? AND recipient.id=? AND recipient.status='active' AND recipient.role='member' AND lower(recipient.email)=lower(?) AND owner.status='active' AND owner.role='owner' AND NOT EXISTS(SELECT 1 FROM g_grants g WHERE g.operator_id=recipient.id AND g.enabled=1))"
  const params=[proposal.id,proposal.revision,accepted.value.operatorId,proposal.value.document.recipient.contact]
  need((await env.DB.prepare(`SELECT (${authority}) ok`).bind(...params).first<any>())?.ok===1,'Client acceptance authority is disconnected or revoked; reconnect and review',409);tx.guard(authority,...params)
  const attempts=(await all(env,'caseEvents')).filter(e=>e.value.caseId===row.id&&e.value.type==='attempt'&&e.value.source.id===proposal.id)
  need(attempts.length,'Record the approved request attempt for this exact accepted proposal',409);for(const e of attempts)tx.observe('caseEvents',e)
  const proof=await caseForecast(env,a,v,tx);need(proof.changed,'The native forecast has not changed from the opening baseline',409);need(input.fingerprint===proof.fingerprint,'Forecast changed; review closure again',409)
  v.status='closed';v.replyState='verified-acceptance';v.closedBy=a.session.operator.id;v.closedAt=Date.now();v.snoozeUntil=null;v.completion={acceptanceId:accepted.id,proposalId:proposal.id,fingerprint:proof.fingerprint,economicHash:proof.economicHash,projection:proof.projection,engagementId:proof.engagementId,reason}
  await event(tx,row,'closed',reason,{completion:v.completion})
 }
 else return null
 return tx.record('operationalCases',v,row,undefined,action)
}
