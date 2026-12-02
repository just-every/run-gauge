import assert from 'node:assert/strict'
import {getPlatformProxy} from 'wrangler'
import {mkdtemp,rm} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {createPortability,readArchive} from '@runeditrun/rer/modules/portability'
import {portabilityPolicy as policy} from '../scripts/installer/portability-policy.mjs'
export async function portability(source,{verifyRestored}={}){
 const proxy=await getPlatformProxy({configPath:resolve('wrangler.jsonc'),persist:{path:join(source,'v3')},remoteBindings:false});let archive,expected
 try{
  const service=await createPortability({db:proxy.env.DB,policy}),id=await service.exports.create();while((await service.exports.advance(id,{maxParts:16})).phase==='building'){}
  archive=await new Response(await service.exports.download(id)).text();expected=[];for await(const r of readArchive(new Response(archive).body))expected.push(r)
  for(const credential of ['synthetic-gauge-3001','synthetic-gauge-3002','synthetic-gauge-3003','synthetic-gauge-3007','synthetic-gauge-3008','https://hooks.zapier.com/hooks/catch/synthetic-gauge-3005/synthetic-gauge-3006/']){assert(!archive.includes(credential),'Provider credential never appears in the portable archive');assert(!JSON.stringify(expected).includes(credential))}
  for(const name of ['g_provider_installation_key','g_provider_credentials','g_provider_receipts','g_provider_job_authority','g_provider_sync_authority'])assert(!expected[0].tables.some(t=>t.name===name),'Provider authority stays out of archive')
  assert(expected[0].tables.some(t=>t.name==='g_files'&&t.count>0));assert(expected[0].tables.some(t=>t.name==='ik_jobs'&&t.count>0));assert(!expected[0].tables.some(t=>t.name==='oa_sessions'))
  assert((await proxy.env.DB.prepare('SELECT COUNT(*) n FROM g_api_keys').first()).n>0);assert(!expected[0].tables.some(t=>t.name==='g_api_keys'),'utilization keys never leave');assert(expected[0].tables.some(t=>t.name==='g_api_key_audit'&&t.count>0),'key audit history travels')
  assert((await proxy.env.DB.prepare('SELECT COUNT(*) n FROM g_app_keys').first()).n>0);assert(!expected[0].tables.some(t=>t.name==='g_app_keys'),'app credentials never leave')
  await service.exports.abort(id)
  const occupied=await service.imports.create(expected[0]);for(const part of expected.filter(r=>r.kind==='part'))await service.imports.uploadPart(occupied,part.index,part);await assert.rejects(()=>service.imports.finalize(occupied,{contentHash:expected.at(-1).contentHash,archiveHash:expected.at(-1).archiveHash}),/destination|empty|occupied/);await service.imports.abort(occupied)
 }finally{await proxy.dispose()}
 const destination=await mkdtemp(join(tmpdir(),'gauge-restored-'));let restored
 try{
  execFileSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','d1','migrations','apply','DB','--local','--persist-to',destination,'--config','wrangler.jsonc'],{stdio:'pipe',maxBuffer:8*1024*1024,env:{...process.env,CI:'true',WRANGLER_SEND_METRICS:'false'}})
  restored=await getPlatformProxy({configPath:resolve('wrangler.jsonc'),persist:{path:join(destination,'v3')},remoteBindings:false});const service=await createPortability({db:restored.env.DB,policy}),manifest=expected[0],id=await service.imports.create(manifest)
  for(const part of expected.filter(r=>r.kind==='part'))await service.imports.uploadPart(id,part.index,part)
  await assert.rejects(()=>service.imports.finalize(id,{contentHash:'0'.repeat(64),archiveHash:expected.at(-1).archiveHash}));assert.equal((await restored.env.DB.prepare('SELECT COUNT(*) n FROM g_time').first()).n,0)
  await service.imports.finalize(id,{contentHash:expected.at(-1).contentHash,archiveHash:expected.at(-1).archiveHash})
  const values=records=>records.filter(r=>r.kind==='part').flatMap(r=>r.items)
  const archived=values(expected)
  const rows=(items,table)=>items.filter(item=>item.table===table).map(item=>item.row)
  const [claim]=rows(archived,'oa_bootstrap'),operators=rows(archived,'oa_operators')
  assert(operators.some(o=>o.id===claim.claim_id&&o.role==='owner'&&o.status==='active'))
  const held=new Map(operators.filter(o=>o.id!==claim.claim_id&&!o.email.toLowerCase().endsWith('@dev.localhost'))
   // The native status-change trigger fences links issued before the hold.
   .map(o=>[o.id,{...o,status:'inactive',version:o.version+Number(o.status!=='inactive')}]))
  assert(held.size>0,'The archive contains accounts that need fresh invitations')
  const cancellations=new Map(rows(archived,'oa_invitation_cancellations').map(row=>[row.operator_id,row]))
  for(const {id,version} of held.values())cancellations.set(id,{operator_id:id,operator_version:version})
  const restoredRow=(table,row)=>table==='oa_auth_settings'?{...row,idp_sign_in:0,first_setup:0,generation:row.generation+1}
   :table==='oa_operators'?held.get(row.id)??row:row
  for(const table of manifest.tables){const actual=await restored.env.DB.prepare(`SELECT COUNT(*) n FROM "${table.name}"`).first();assert.equal(actual.n,table.name==='oa_invitation_cancellations'?cancellations.size:table.count,table.name)}
  assert.equal((await restored.env.DB.prepare('SELECT COUNT(*) n FROM g_api_keys').first()).n,0,'a restored installation holds no utilization key')
  assert.equal((await restored.env.DB.prepare('SELECT COUNT(*) n FROM g_app_keys').first()).n,0,'a restored installation holds no app credential')
  // COST-001's receipt, chosen by its bytes: later journeys add other receipts and row order is not part of restore.
  const file=await restored.env.DB.prepare("SELECT id,expense_id,bytes FROM g_files WHERE CAST(bytes AS TEXT)='private receipt bytes'").first();assert(file,'the COST-001 receipt is restored');assert.equal(Buffer.from(file.bytes).toString(),'private receipt bytes')
  const expense=await restored.env.DB.prepare('SELECT data FROM g_expenses WHERE id=?').bind(file.expense_id).first();assert.equal(JSON.parse(expense.data).status,'approved');assert(JSON.parse(expense.data).attachmentIds.includes(file.id),'restored approved expense retains its receipt link')
  const packets=(await restored.env.DB.prepare("SELECT data FROM g_packets WHERE status='approved'").all()).results;assert(packets.some(p=>JSON.parse(p.data).artifact.includes("'=SUM(1,2)")))
  const exportId=await service.exports.create();while((await service.exports.advance(exportId,{maxParts:16})).phase==='building'){}const after=[];for await(const r of readArchive(await service.exports.download(exportId)))after.push(r)
  // The restored owner can sign in. Every other native account keeps its identity
  // and requires a fresh invitation. Business records must still round-trip exactly.
  const orderCancellations=list=>[...list].sort((a,b)=>a.operator_id.localeCompare(b.operator_id))
  assert.deepEqual(orderCancellations(rows(values(after),'oa_invitation_cancellations')),orderCancellations(cancellations.values()))
  const ordinary=items=>items.filter(item=>item.table!=='oa_invitation_cancellations')
  assert.deepEqual(ordinary(values(after)),ordinary(archived).map(item=>({...item,row:restoredRow(item.table,item.row)})))
  await service.exports.abort(exportId)
  await restored.dispose();restored=undefined
  if(verifyRestored)await verifyRestored(destination)
 }finally{await restored?.dispose();await rm(destination,{recursive:true,force:true})}
}
