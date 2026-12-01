import { togglImportCommand } from './toggl-import'
import { togglDestination } from './toggl-report'
import { moveInCommand,moveInSpecs } from './scoro-import'
import { Buffer } from 'node:buffer'
import type { Bindings } from '../auth.server'
import { planD1Import, createD1ImportJob, applyD1ImportBatches, resumeD1Import, rollbackD1Import, undoD1Import, readD1ImportJob, readD1ImportOriginals, type D1ImportContext } from '../modules/import-kit/src/d1/index'
import { type Actor, type Transaction, authority, finance, fence, all } from './store'
import { need, text, type Value } from './model'
import { harvest, type HarvestInput } from './harvest'
import { commitHarvestOpening, harvestCutoverHeld, planHarvestCutover, type HarvestCutoverJob } from './harvest-cutover'
import { targets } from './import-targets'
import { clockifyDestination } from './clockify'
import { clockifyCommand } from './clockify-import'
export function importContext(env: Bindings,a: Actor,namespace:string):D1ImportContext { return {destination:'gauge',namespace,mappingVersion:'gauge-harvest-1',batchSize:10,maxBatches:1,storage:{database:env.DB,targets},authorization:{principalId:a.session.operator.id,predicate:()=>authority(a,true)}} }
export const harvestCutoverPreview='import:harvest:cutover-preview'
export const harvestCutoverAdopt='import:harvest:cutover-adopt'
async function harvestCutover(env:Bindings,a:Actor,input:Value,tx?:Transaction) {
 await fence(env,a)
 const id=text(input.jobId,'Completed Harvest import')
 const job=await env.DB.prepare("SELECT id,namespace,principal_id,fingerprint,fence,state FROM ik_jobs WHERE id=? AND destination='gauge'").bind(id).first<HarvestCutoverJob>()
 need(job?.state==='completed','Complete and reconcile the Harvest import before comparing a month',409)
 // Finance can review any completed Harvest job in this installation. Keep the
 // custody lookup bound to its original principal and the authorization bound
 // to the requesting person's current session and Gauge grant.
 const ctx=importContext(env,a,job.namespace)
 ctx.authorization.principalId=job.principal_id
 const originals=await readD1ImportOriginals(id,ctx)
 const bytes=(name:string)=>originals.find(o=>o.kind==='artifact'&&o.name===name)?.original
 const manifestOriginal=bytes('manifest.json')
 need(manifestOriginal?.status==='retained','The original Harvest manifest is unavailable',409)
 const manifest=JSON.parse(Buffer.from(manifestOriginal.base64,'base64').toString())
 const files:Record<string,string>={}
 for(const name of ['clients.csv','people.csv','projects.csv','time.csv','finance.json','forecast.csv','forecast.json','forecast-metadata.json']){
  const original=bytes(name)
  if(original?.status==='retained')files[name]=Buffer.from(original.base64,'base64').toString()
 }
 const workbook=bytes('time.xlsx')
 const parsed=harvest({manifest,files,...(workbook?.status==='retained'?{workbook:{base64:workbook.base64}}:{})},a.currency)
 need(parsed.namespace===job.namespace&&!parsed.findings.length,'Reconcile retained Harvest coverage and controls before cutover',409)
 const financeRows=(kind:string)=>parsed.bundle.records.filter(r=>r.kind===kind).map(r=>r.payload as Value)
 const plan=await planHarvestCutover(env,a,input,job,manifest,financeRows('finance:invoices'),financeRows('finance:payments'))
 if(tx)return commitHarvestOpening(tx,input,job,plan)
 await fence(env,a)
 const {candidates,...comparison}=plan
 return {...comparison,candidates:candidates.map(c=>c.review),canAdopt:!plan.findings.length&&candidates.some(c=>!c.review.adoptedId&&!c.review.problems.length)}
}
export async function importCommand(env: Bindings,a: Actor,action:string,input:Value,tx?:Transaction) {
 need(finance(a),'Finance access required',403)
 if(action===harvestCutoverPreview||action===harvestCutoverAdopt){
  need(a.session.kind==='native','Use a native session for Harvest cutover',403)
  if(action===harvestCutoverAdopt)need(tx&&a.role==='owner','Only the owner can adopt a Harvest opening balance',403)
  return harvestCutover(env,a,input,tx)
 }
 const sourceAction=/^import:([a-z]+):([a-z-]+)$/.exec(action)
 if(sourceAction?.[1]==='clockify')return clockifyCommand(env,a,sourceAction[2],input)
 if(sourceAction?.[1]==='toggl')return togglImportCommand(env,a,sourceAction[2],input)
 if(sourceAction)return moveInCommand(env,a,sourceAction[1],sourceAction[2],input)
 if(input.id){
  const job=await env.DB.prepare('SELECT destination FROM ik_jobs WHERE id=? AND principal_id=?').bind(input.id,a.session.operator.id).first<{destination:string}>()
  const operation=action.replace(/^import:/,'')
  if(job?.destination===clockifyDestination)return clockifyCommand(env,a,operation,input)
  if(job?.destination===togglDestination)return togglImportCommand(env,a,operation,input)
  const provider=job?.destination.replace(/^gauge-/, '')
  if(provider&&moveInSpecs[provider])return moveInCommand(env,a,provider,operation,input)
 }
 if(action==='import:preview'||action==='import:create') {
  const source=input.package as HarvestInput;need(source?.files,'Upload a Harvest package');const parsed=harvest(source,a.currency),ctx=importContext(env,a,parsed.namespace),plan=await planD1Import(parsed.bundle,parsed.mapping,ctx)
  const required=(await all(env,'customFields')).filter(f=>f.value.required&&!f.value.retired),fieldFindings:Value[]=[]
  for(const entry of plan.entries)for(const effect of entry.effects){const fields=required.filter(f=>f.value.scope===effect.targetKind);if(!fields.length||await targets.read(env.DB,'gauge',effect.targetKind,effect.targetId))continue;for(const f of fields){const value=(effect.value as Value).customFields?.[f.id];if(value===undefined||value===null||value===''||Array.isArray(value)&&!value.length)fieldFindings.push({sourceId:entry.source.sourceId,scope:effect.targetKind,field:f.id,name:f.value.name,reason:'Required custom value has no reviewed mapping in this import format'})}}
  need(action==='import:preview'||!fieldFindings.length,'Map required custom values before creating native import records')
  need(plan.counts.rejected===0,'Resolve rejected source rows')
  if(action==='import:preview')return {canApply:!parsed.findings.length&&!fieldFindings.length,findings:parsed.findings,currency:parsed.currency,agencyCurrency:a.currency,currencyPolicy:parsed.currencyPolicy,customFieldFindings:fieldFindings,fingerprint:plan.fingerprint,counts:plan.counts,totals:parsed.totals,timeControls:parsed.timeControls,financialControls:parsed.financialControls,financialCounts:parsed.financialCounts,timeSources:parsed.bundle.records.filter(r=>r.kind==='time').map(r=>({sourceId:r.sourceId,location:r.location})),schedule:parsed.schedule,memberships:parsed.memberships,omissions:parsed.omissions,package:source}
  need(input.fingerprint===plan.fingerprint,'Preview changed; review it again',409)
  need(!parsed.findings.length,'Resolve source coverage findings before applying: '+parsed.findings.map(f=>f.kind+': '+f.reason).join('; '))
  const job=await createD1ImportJob(plan,{...ctx,reviewedFingerprint:plan.fingerprint,operationKey:text(input.key,'Request key')});return applyD1ImportBatches(job.id,ctx)
 }
 const id=text(input.id,'Import job'),meta=await env.DB.prepare('SELECT namespace FROM ik_jobs WHERE id=? AND principal_id=?').bind(id,a.session.operator.id).first<{namespace:string}>();need(meta,'Import job unavailable',404);const ctx=importContext(env,a,meta.namespace)
 if(action==='import:rollback'||action==='import:undo')need(!await harvestCutoverHeld(env,meta.namespace),'An adopted Harvest opening balance holds this source history',409)
 if(action==='import:resume')return resumeD1Import(id,ctx)
 if(action==='import:rollback')return rollbackD1Import(id,ctx)
 if(action==='import:undo')return undoD1Import(id,ctx)
 if(action==='import:read')return readD1ImportJob(id,ctx)
 if(action==='import:originals')return readD1ImportOriginals(id,ctx)
 need(false,'Unknown import action')
}
