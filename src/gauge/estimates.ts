import { estimateStaffing } from './estimate-staffing'
import { acceptedCommercial, hasSignedScope, verifiedScopeSignature } from './commercial-proposals'
import { approvedScopePlan } from './signed-scope'
import type { Bindings } from '../auth.server'
import { canonicalJson,sha256 } from '../modules/import-kit/src/d1/index'
import { type Row,type Value,type Kind,need,text,integer,money,date,charge,sum,uuid } from './model'
import { type Actor,Transaction,all,get,finance,fence } from './store'
import { explain,activeRates,costCurrencyOf } from './rate-cards'
import { capacity } from './reports'
import { acceptanceNotice,reportedAcceptance,activeAttestation } from './estimate-attestation'
const half=(n:bigint,d:bigint)=>Number((n+d/2n)/d)
const bps=(n:number,b:number)=>half(BigInt(n)*BigInt(b),10000n)
const multiply=(a:number,b:number)=>{const n=BigInt(a)*BigInt(b);need(n<=BigInt(Number.MAX_SAFE_INTEGER),'Estimate amount exceeds exact range');return Number(n)}
const plus=(day:string,n:number)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10)
export function estimatePublic(a:Actor,value:Value):Value {if(finance(a))return value;const clean=(v:any):any=>Array.isArray(v)?v.map(clean):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).filter(([k])=>!/^cost|^margin/i.test(k)).map(([k,v])=>[k,clean(v)])):v;return {...clean(value),privateCosts:'Restricted to finance'}}
export async function estimateAccess(env:Bindings,a:Actor,opportunityId:string,tx?:Transaction){const o=await get(env,'opportunities',opportunityId);need(finance(a)||a.role==='lead'&&o.value.ownerId===a.personId,'Only finance or the opportunity lead may open this estimate',403);tx?.observe('opportunities',o);return o}
async function inputs(env:Bindings,tx?:Transaction){const data:Record<string,Row[]>={};for(const k of ['people','rates','rateWithdrawals','calendars','leave','staffing'] as Kind[]){data[k]=await all(env,k);if(tx){for(const r of data[k])tx.observe(k,r);tx.guard(`(SELECT COUNT(*) FROM g_${k})=?`,data[k].length)}}return data}
function estimateInputFingerprint(data:Record<string,Row[]>,version:number){
 // A restored database can assign new row order to identical staffing and rate records.
 const inputs=version===2
  ? Object.fromEntries(Object.entries(data).map(([kind,rows])=>[kind,Object.fromEntries(rows.map(row=>[row.id,row]))]))
  : data
 return sha256(canonicalJson(inputs))
}
function feasibility(data:Record<string,Row[]>,phases:Value[],lines:Value[]){
 const from=phases.map(p=>p.from).sort()[0],to=plus(phases.map(p=>p.to).sort().at(-1)!,90),cap=capacity(data as any,from,to),used=new Map<string,number>()
 return lines.filter(l=>l.kind!=='expense').map(l=>{const phase=phases.find(p=>p.key===l.phaseKey)!,person=cap.find(p=>p.personId===l.personId);if(!person)return {lineKey:l.key,personId:null,requestedSeconds:l.effortSeconds,deadline:phase.to,feasibleEnd:null,unplacedSeconds:l.effortSeconds,complete:false,reason:'Assign a named person to test feasible dates'}
  let remaining=l.effortSeconds,end:string|null=null,unknown=false;for(const day of person.days.filter(d=>d.date>=phase.from)){if(!remaining)break;if(day.availableSeconds===null){unknown=true;continue}const key=l.personId+':'+day.date,room=Math.max(0,(day.remainingSeconds??0)-(used.get(key)??0)),take=Math.min(remaining,room);if(take){used.set(key,(used.get(key)??0)+take);remaining-=take;end=day.date}}
  return {lineKey:l.key,personId:l.personId,requestedSeconds:l.effortSeconds,deadline:phase.to,feasibleEnd:remaining?null:end,unplacedSeconds:remaining,complete:!remaining&&!unknown,late:!!end&&end>phase.to,reason:remaining?'Capacity is insufficient or unknown':end!>phase.to?'Work finishes after the proposed phase end':'Within proposed dates'}
 })
}
async function priced(env:Bindings,a:Actor,tx:Transaction,input:Value,opportunity:Row,old?:Row){
 const data=await inputs(env,tx),currency=opportunity.value.currency;need(currency===a.currency&&(!input.currency||input.currency===currency),'Estimate currency differs; no implicit FX')
 need(Array.isArray(input.phases)&&input.phases.length>0&&input.phases.length<=30,'Use one to 30 estimate phases');const phases=input.phases.map((p:Value)=>{const from=date(p.from),to=date(p.to);need(to>=from&&Date.parse(to)-Date.parse(from)<=180*86400000,'Estimate phases span at most 180 days');need(['fixed','hourly'].includes(p.mode),'Choose hourly or fixed per phase');return {key:text(p.key,'Phase key',100),name:text(p.name,'Phase name',200),service:text(p.service,'Service',200),mode:p.mode,from,to}})
 need(new Set(phases.map((p:Value)=>p.key)).size===phases.length,'Phase keys must be unique');need(Date.parse(phases.map((p:Value)=>p.to).sort().at(-1))-Date.parse(phases.map((p:Value)=>p.from).sort()[0])<=180*86400000,'The whole estimate spans at most 180 days')
 const contingencyBasisPoints=integer(input.contingencyBasisPoints??0,'Contingency basis points',0,10000),discountBasisPoints=integer(input.discountBasisPoints??0,'Discount basis points',0,10000)
 need(Array.isArray(input.lines)&&input.lines.length>0&&input.lines.length<=100,'Use one to 100 estimate lines')
 const lines:Value[]=input.lines.map((l:Value)=>{const phase=phases.find((p:Value)=>p.key===l.phaseKey);need(phase,'Every line needs a listed phase');need(['labor','subcontractor','expense'].includes(l.kind),'Choose labor, subcontractor or expense');need(finance(a)||l.costRateMinor===undefined&&l.costMinor===undefined,'Only finance supplies private cost assumptions',403)
  const person=l.personId?data.people.find(p=>p.id===l.personId):undefined;need(!l.personId||person,'Choose a saved person');need(l.kind!=='subcontractor'||!person||person.value.employmentType==='contractor'||person.value.contractor,'A named subcontractor must be a recorded contractor')
  const effortSeconds=l.kind==='expense'?0:integer(l.effortSeconds,'Estimated work seconds',1,86400*180),quantity=l.kind==='expense'?integer(l.quantity??1,'Expense quantity',1,100000):1,billRateMinor=l.kind==='expense'?null:money(l.billRateMinor),baseMinor=l.kind==='expense'?multiply(quantity,money(l.unitBillMinor)):charge(effortSeconds,billRateMinor!)
  let costMinor:number|null=null,costSource:Value|null=null,costCurrency=currency,costRateMinor:number|null=null
  if(l.kind==='expense'){if(l.costMinor!==undefined){costMinor=money(l.costMinor);costSource={type:'finance assumption',reference:text(l.costReference,'Expense cost reference')}}}
  else if(l.costRateMinor!==undefined){costRateMinor=money(l.costRateMinor);costSource={type:'finance assumption',reference:text(l.costReference,'Cost rate reference')};costMinor=charge(effortSeconds,costRateMinor)}
  else if(person){const chosen=explain(activeRates(data.rates,data.rateWithdrawals),person,{id:'',revision:'',value:{type:'client',clientId:opportunity.value.clientId,currency}},phase.service,phase.from).cost?.chosen;if(chosen){costRateMinor=chosen.value.costMinor;costCurrency=costCurrencyOf(chosen);costSource={type:'native effective rate',row:chosen,asOf:phase.from};if(costRateMinor!==null&&costRateMinor!==undefined&&costCurrency===currency)costMinor=charge(effortSeconds,costRateMinor)}}
  return {key:text(l.key,'Line key',100),name:text(l.name,'Line name',200),kind:l.kind,phaseKey:phase.key,service:phase.service,role:l.kind==='expense'?null:text(l.role,'Role',200),personId:person?.id??null,personName:person?.value.name??null,effortSeconds,quantity,billRateMinor,baseMinor,costMinor,costRateMinor,costCurrency,costSource}
 })
 need(new Set(lines.map(l=>l.key)).size===lines.length,'Line keys must be unique');const baseMinor=sum(lines.map(l=>l.baseMinor)),grossMinor=sum([baseMinor,bps(baseMinor,contingencyBasisPoints)]),discountMinor=bps(grossMinor,discountBasisPoints),totalMinor=grossMinor-discountMinor,knownCostBaseMinor=sum(lines.map(l=>l.costMinor??0)),costKnownMinor=sum([knownCostBaseMinor,bps(knownCostBaseMinor,contingencyBasisPoints)]),costComplete=lines.every(l=>l.costMinor!==null)
 let baseThrough=0,allocated=0;for(const l of lines){baseThrough+=l.baseMinor;const cumulative=baseMinor?half(BigInt(totalMinor)*BigInt(baseThrough),BigInt(baseMinor)):0;l.amountMinor=cumulative-allocated;allocated=cumulative}
 const commercialPhases=phases.map((p:Value)=>{const mine=lines.filter(l=>l.phaseKey===p.key);return {...p,hourBudgetSeconds:sum(mine.map(l=>l.effortSeconds)),feeBudgetMinor:sum(mine.filter(l=>l.kind!=='expense').map(l=>l.amountMinor)),expenseBudgetMinor:sum(mine.filter(l=>l.kind==='expense').map(l=>l.amountMinor)),marginBasisPoints:0}})
 const feeMinor=sum(commercialPhases.map((p:Value)=>p.feeBudgetMinor)),expenseMinor=sum(commercialPhases.map((p:Value)=>p.expenseBudgetMinor)),effortSeconds=sum(lines.map(l=>l.effortSeconds)),milestones=commercialPhases.filter((p:Value)=>p.mode==='fixed'&&p.feeBudgetMinor>0).map((p:Value)=>({phaseKey:p.key,name:p.name+' completion',due:p.to,amountMinor:p.feeBudgetMinor}))
 return {currency,phases:commercialPhases,lines,contingencyBasisPoints,discountBasisPoints,baseMinor,grossMinor,discountMinor,totalMinor,feeMinor,expenseMinor,effortSeconds,costKnownMinor,costMinor:costComplete?costKnownMinor:null,costComplete,marginMinor:costComplete?totalMinor-costKnownMinor:null,marginBasisPoints:costComplete&&totalMinor?Math.round((totalMinor-costKnownMinor)/totalMinor*10000):null,milestones,feasibility:feasibility(data,phases,lines),inputsFingerprintVersion:2,inputsFingerprint:estimateInputFingerprint(data,2)}
}
export async function estimateCompare(env:Bindings,a:Actor,input:Value){const before=await get(env,'estimates',text(input.beforeId,'Earlier estimate')),after=await get(env,'estimates',text(input.afterId,'Later estimate'));need(before.value.rootId===after.value.rootId,'Compare versions of one estimate');await estimateAccess(env,a,before.value.opportunityId);const b=before.value,v=after.value;await fence(env,a);return estimatePublic(a,{before,after,delta:{totalMinor:v.totalMinor-b.totalMinor,effortSeconds:v.effortSeconds-b.effortSeconds,costMinor:v.costMinor===null||b.costMinor===null?null:v.costMinor-b.costMinor,marginMinor:v.marginMinor===null||b.marginMinor===null?null:v.marginMinor-b.marginMinor},feasibleDates:{before:b.feasibility,after:v.feasibility}})}
export async function estimateCommand(env:Bindings,a:Actor,tx:Transaction,action:string,input:Value):Promise<Row|null>{
 if(!action.startsWith('estimate:'))return null
 if(action==='estimate:save'){
  const opportunity=await estimateAccess(env,a,text(input.opportunityId,'Opportunity'),tx);need(!opportunity.value.engagementId,'Converted work changes through a new commercial change order',409)
  const rows=(await all(env,'estimates')).filter(r=>r.value.opportunityId===opportunity.id).sort((a,b)=>a.value.number-b.value.number),previous=input.previousId?rows.find(r=>r.id===input.previousId):undefined;need(!input.previousId||previous,'Earlier estimate unavailable',404)
  if(rows.length)need(previous&&previous.id===rows.at(-1)!.id,'Revise the latest estimate version',409);if(previous)tx.observe('estimates',previous)
  tx.guard("(SELECT COUNT(*) FROM g_estimates WHERE json_extract(data,'$.opportunityId')=?)=?",opportunity.id,rows.length)
  const id=uuid(),value=await priced(env,a,tx,input,opportunity,previous)
  return tx.record('estimates',{...value,acceptanceNotice,opportunityId:opportunity.id,opportunityRevision:opportunity.revision,clientId:opportunity.value.clientId,leadId:opportunity.value.ownerId,name:text(input.name,'Estimate name'),rootId:previous?.value.rootId??id,previousId:previous?.id??null,number:(previous?.value.number??0)+1,reason:text(input.reason,'Version reason'),preparedBy:a.session.operator.id,preparedAt:Date.now()},undefined,id,action)
 }
 const row=await get(env,'estimates',text(input.id,'Estimate'));need(row.revision===input.revision,'Estimate revision changed',409);tx.observe('estimates',row)
 const opportunity=await estimateAccess(env,a,row.value.opportunityId,tx),rows=(await all(env,'estimates')).filter(r=>r.value.rootId===row.value.rootId).sort((a,b)=>a.value.number-b.value.number);need(row.id===rows.at(-1)?.id||action==='estimate:convert'||action==='estimate:withdraw','A newer estimate version needs review',409)
 tx.guard("(SELECT COUNT(*) FROM g_estimates WHERE json_extract(data,'$.rootId')=?)=?",row.value.rootId,rows.length)
 need(finance(a),'Finance or the owner converts an owner-attested estimate',403)
 const approvals=(await all(env,'estimateApprovals')).filter(r=>r.value.estimateId===row.id&&r.value.estimateRevision===row.revision)
 if(action==='estimate:withdraw'){
  need(a.role==='owner','Only the owner withdraws an acceptance attestation',403)
  need(!opportunity.value.engagementId,'Converted work changes through a change order; its attestation cannot be withdrawn',409)
  const approval=approvals.find(r=>r.id===input.approvalId);need(approval&&approval.revision===input.approvalRevision,'Attestation changed; reload before withdrawing',409)
  need(approval.value.status!=='withdrawn','Attestation already withdrawn',409)
  return tx.record('estimateApprovals',{...approval.value,status:'withdrawn',withdrawalReason:text(input.reason,'Withdrawal reason'),withdrawnBy:a.session.operator.id,withdrawnAt:Date.now()},approval,undefined,action)
 }
 if(action==='estimate:approve'){
  need(a.role==='owner','Only the owner records reported external acceptance',403)
  const currentInputs=await inputs(env,tx);need(estimateInputFingerprint(currentInputs,row.value.inputsFingerprintVersion??1)===row.value.inputsFingerprint,'Rate or calendar assumptions changed; prepare and review a fresh version',409)
  need(opportunity.revision===row.value.opportunityRevision&&!opportunity.value.engagementId,'Opportunity changed; prepare a new estimate version',409)
  need(row.value.costComplete&&row.value.feasibility.every((f:Value)=>f.complete&&!f.late),'Resolve unknown cost and infeasible dates before recording acceptance',409)
  need(input.attest==='owner-recorded-external-acceptance','Explicit owner attestation is required')
  need(!approvals.some(r=>r.value.status!=='withdrawn'),'Withdraw the existing attestation before recording another',409)
  tx.guard("(SELECT COUNT(*) FROM g_estimateApprovals WHERE json_extract(data,'$.estimateId')=?)=?",row.id,approvals.length)
  return tx.record('estimateApprovals',{...reportedAcceptance(input),estimateId:row.id,estimateRevision:row.revision,opportunityId:opportunity.id,reason:text(input.reason,'Acceptance attestation reason'),status:'recorded',approvedBy:a.session.operator.id,approvedAt:Date.now()},approvals[0],undefined,action)
 }
 if(action!=='estimate:convert')return null
 const existing=(await all(env,'estimateConversions')).find(c=>c.value.opportunityId===opportunity.id)
 if(existing){
  need(existing.value.estimateId===row.id,'An earlier estimate already converted; use a change order',409)
  need(!existing.value.signedScopePlan||input.scopeDigest===existing.value.signedScopePlan.digest,
   'This estimate already converted with a different signed scope plan',409)
  return get(env,'engagements',existing.value.engagementId)
 }
 need(row.id===rows.at(-1)?.id,'A newer version needs fresh acceptance before conversion',409)
 need(!opportunity.value.engagementId,'This opportunity already converted through another carrier',409);need(opportunity.revision===row.value.opportunityRevision,'Opportunity changed; prepare a new estimate',409)
 const clientAcceptance=await acceptedCommercial(env,tx,row),approval=clientAcceptance?.decision??approvals.find(r=>activeAttestation(r.value))
 const signedProposal=clientAcceptance?.proposal.value.document.statementOfWork ? clientAcceptance : null
 need(signedProposal || !await hasSignedScope(env,tx,opportunity.id),'Accept the current proposal with its signed statement of work before conversion',409)
 const released=(await all(env,'commercialProposals')).some(p=>p.value.estimateRootId===row.value.rootId&&p.value.status==='released')
 need(!released||clientAcceptance,'Released client proposals require current direct acceptance before conversion',409)
 need(approval,'Record current client acceptance or a structured offline owner attestation of this exact estimate first',409)
 if(!clientAcceptance)tx.observe('estimateApprovals',approval)
 const conversionNotice=clientAcceptance?.notice??acceptanceNotice
 const scope=signedProposal?await approvedScopePlan(env,tx,row,signedProposal.proposal,signedProposal.decision):null
 if(scope)need(input.scopeDigest===scope.digest,'Review the approved signed scope plan before creating drafts',409)
 const signature=signedProposal?await verifiedScopeSignature(env,tx,signedProposal.proposal,signedProposal.decision):null
 const signedScopePlan=scope?{...scope,signature}:null
 const currentInputs=await inputs(env,tx);need(estimateInputFingerprint(currentInputs,row.value.inputsFingerprintVersion??1)===row.value.inputsFingerprint,'Staffing or rate assumptions changed; prepare a fresh accepted version',409)
 const v=row.value,feeMinor=scope?.feeMinor??v.feeMinor,lead=await get(env,'people',v.leadId);tx.observe('people',lead)
 const members=[...new Set(v.lines.map((l:Value)=>l.personId).filter(Boolean))],priorWrite=tx.customWrite;tx.customWrite={scope:'engagements',values:input.customFields}
 const carrier={estimateId:row.id,estimateRevision:row.revision,approvalId:approval.id,acceptanceNotice:conversionNotice,...(clientAcceptance?{commercialProposalId:clientAcceptance.proposal.id,commercialFingerprint:clientAcceptance.proposal.value.fingerprint}:{} ),...(scope?{signedScopeDigest:scope.digest,signedScopeResolution:scope.resolution}:{})}
 const engagement=await tx.record('engagements',{...carrier,type:'client',clientId:v.clientId,leadId:v.leadId,name:v.name,scope:scope?.scope.quote??`Estimate ${v.name} version ${v.number}; ${conversionNotice}`,currency:v.currency,timezone:a.timezone,members,opportunityId:opportunity.id})
 const budget=await tx.record('budgets',{...carrier,engagementId:engagement.id,currency:v.currency,mode:v.phases.some((p:Value)=>p.mode==='fixed')?'fixed':'hourly',amountMinor:feeMinor,expenseBudgetMinor:v.expenseMinor,effortSeconds:v.effortSeconds,roundingSeconds:60,phases:v.phases.map(({from,to,...p}:Value)=>scope?{...p,feeBudgetMinor:feeMinor}:p),status:'draft',reason:scope?'Reviewed signed scope; separately approve native terms':`${clientAcceptance?'Client-accepted':'Owner-attested'} estimate ${v.number}; separately approve native terms`,createdAt:Date.now()})
 const tasks=[],milestones=[];for(const line of v.lines.filter((l:Value)=>l.kind!=='expense')){const phase=v.phases.find((p:Value)=>p.key===line.phaseKey);tx.customWrite={scope:'tasks',values:input.taskCustomFields?.[line.key]??input.taskCustomFieldsDefault};tasks.push(await tx.record('tasks',{engagementId:engagement.id,phaseKey:phase.key,name:line.name,assigneeId:line.personId,parentId:null,priority:'normal',from:phase.from,to:phase.to,estimateSeconds:line.effortSeconds,remainingSeconds:line.effortSeconds,status:'todo',billable:true,checklist:[],repeatEveryDays:0,repeatUntil:null,estimateId:row.id,estimateLineKey:line.key}))}
 tx.customWrite=priorWrite
 const staffing=scope?.staffingDrafts??estimateStaffing(v)
 const requests:Row[]=[]
 for(const request of staffing.requests)requests.push(await tx.record('resourceRequests',{
  ...request,engagementId:engagement.id,opportunityId:opportunity.id,estimateId:row.id,
 }))
 const draftMilestones=scope
  ? scope.billing.trigger==='approved-delivery' ? [{phaseKey:v.phases[0].key,name:scope.billing.name,due:scope.billing.deliveryDue,paymentDue:scope.billing.due,amountMinor:scope.billing.amountMinor}] : []
  : v.milestones
 for(const milestone of draftMilestones)milestones.push(await tx.record('milestones',{...milestone,...carrier,engagementId:engagement.id,currency:v.currency,status:'draft'}))
 await tx.record('opportunities',{...opportunity.value,stage:'won',probability:100,amountMinor:feeMinor,demandSeconds:v.effortSeconds,engagementId:engagement.id,conversion:{engagementId:engagement.id,budgetId:budget.id,resourceRequestIds:requests.map(r=>r.id),unplacedSeconds:staffing.unplacedSeconds,estimateId:row.id,approvalId:approval.id},updatedAt:Date.now(),updatedBy:a.session.operator.id},opportunity,undefined,action)
 await tx.record('estimateConversions',{...carrier,acceptanceNotice:conversionNotice,estimateId:row.id,estimateRevision:row.revision,approvalId:approval.id,opportunityId:opportunity.id,engagementId:engagement.id,budgetId:budget.id,taskIds:tasks.map(t=>t.id),resourceRequestIds:requests.map(r=>r.id),unplacedSeconds:staffing.unplacedSeconds,milestoneIds:milestones.map(m=>m.id),...(signedScopePlan?{signedScopePlan}:{}),convertedBy:a.session.operator.id,convertedAt:Date.now()})
 return engagement
}
