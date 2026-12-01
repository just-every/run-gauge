import type { Bindings } from '../auth.server'
import { canonicalJson, sha256 } from '../modules/import-kit/src/d1/index'
import { timeBillingHeld, type Row, type Value, need } from './model'
import type { Transaction } from './store'
import { retainerCandidates } from './retainer-sources'
import { retainerConsumption } from './retainer-consumption'

const sourceKinds=['retainers','retainerPeriods','time','retainerCloses','retainerAdjustments'] as const
export type OverageInputs = Record<typeof sourceKinds[number],Row[]>

export async function overageInputs(env:Bindings,engagementId:string,tx?:Transaction) {
 const groups=await Promise.all(sourceKinds.map(async kind=>{
  const result=await env.DB.prepare(`SELECT id,revision,data FROM g_${kind} WHERE json_extract(data,'$.engagementId')=? ORDER BY rowid`).bind(engagementId).all<{id:string;revision:string;data:string}>()
  return {kind,rows:result.results.map(r=>({id:r.id,revision:r.revision,value:JSON.parse(r.data)}))}
 }))
 if(tx)for(const {kind,rows} of groups){
  for(const row of rows)tx.observe(kind,row)
  tx.guard(`(SELECT COUNT(*) FROM g_${kind} WHERE json_extract(data,'$.engagementId')=?)=?`,engagementId,rows.length)
 }
 return Object.fromEntries(groups.map(g=>[g.kind,g.rows])) as OverageInputs
}

/** A whole-period overage is one reserved billing source, bound to all inputs.
 * Included work stays held; later corrections use a linked reviewed adjustment. */
export function overageLine(data:OverageInputs,period:Row,portableFingerprint=false) {
 const balances=retainerConsumption(data)
 const balance=balances.find(b=>b.periodId===period.id)
 need(balance&&balance.overagePolicy==='bill'&&balance.overageMinor>0,'This period has no complete, contractually billable overage',409)
 need(!data.time.some(t=>{
  if(!(t.value.durationSeconds>0)||t.value.retainerRootId)return false
  const candidates=retainerCandidates(data,t.value)
  return candidates.length>1&&candidates.some(p=>p.id===period.id)
 }),'Unallocated ambiguous work holds retainer overage billing',409)
 const used=new Set(balance.sources)
 need(!balances.some(b=>b.periodId!==period.id&&b.sources.some((id:string)=>used.has(id))),'Work matches multiple retainers; resolve its commercial allocation before billing an overage',409)
 const earlier=new Set(data.retainerPeriods.filter(p=>p.value.rootId===period.value.rootId&&p.value.periodStart<=period.value.periodStart).map(p=>p.id))
 const sourceIds=[...new Set(balances.filter(b=>earlier.has(b.periodId)).flatMap(b=>b.sources as string[]))]
 const terms=data.retainers.find(t=>t.id===period.value.retainerId)!
 const work=data.time.filter(t=>t.value.workDate<=period.value.activeEnd)
 const priorPeriods=data.retainerPeriods.filter(p=>balance.priorPeriodIds.includes(p.id))
 const byId=(a:Row,b:Row)=>a.id.localeCompare(b.id)
 // Archives preserve declared keys and revisions. Keep new reviews independent
 // of physical row order while existing packet fingerprints remain verifiable.
 const inputs=portableFingerprint?{
  period,terms,balance:{...balance,adjustmentIds:[...(balance.adjustmentIds??[])].sort()},
  priorPeriods:priorPeriods.sort(byId),work:work.sort(byId),
  priorTerms:data.retainers.filter(t=>priorPeriods.some(p=>p.value.retainerId===t.id)).sort(byId),
  closes:data.retainerCloses.filter(c=>earlier.has(c.value.periodId)).sort(byId),
  adjustments:data.retainerAdjustments.filter(r=>r.value.status==='approved'&&earlier.has(r.value.periodId)).sort(byId),
 }:{period,terms,balance,priorPeriods,work}
 const line:Value={kind:'retainerPeriods',sourceId:period.id,sourceRevision:period.revision,description:`${terms.value.terms.name}: ${period.value.periodStart}–${period.value.periodEnd} overage`,amountMinor:balance.overageMinor,currency:balance.currency,durationSeconds:balance.unit==='hours'?balance.overage:null,billRateMinor:balance.unit==='hours'?terms.value.terms.rules.overageRate:null,roundingPolicy:'Retainer FIFO excess only; exact seconds or value × agreed rate, half up to cents',rateId:terms.id,budgetId:null,retainerFingerprint:sha256(canonicalJson(inputs)),retainerBalance:balance}
 return {line,sourceIds}
}
export async function retainerOverage(env:Bindings,tx:Transaction,period:Row,data?:OverageInputs,portableFingerprint=false) {
 data??=await overageInputs(env,period.value.engagementId,tx)
 const {line,sourceIds}=overageLine(data,period,portableFingerprint)
 for(const id of sourceIds){
  const time=data.time.find(t=>t.id===id)
  need(!time || !timeBillingHeld(time.value),'Historical time that was billed or has unknown billing status cannot produce a retainer charge',409)
  need(!await env.DB.prepare("SELECT 1 FROM g_billing_sources WHERE kind='time' AND source_id=?").bind(id).first(),'Retainer work is already reserved or billed elsewhere',409)
  tx.guard("NOT EXISTS(SELECT 1 FROM g_billing_sources WHERE kind='time' AND source_id=?)",id)
 }
 return line
}
