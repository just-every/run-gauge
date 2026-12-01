import assert from 'node:assert/strict'
import {getPlatformProxy} from 'wrangler'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {execFileSync,spawnSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {createPortability,readArchive} from '@runeditrun/rer/modules/portability'
import {ArchiveVerifier,makePart} from '@runeditrun/rer/modules/portability/format'
import {portabilityPolicy as policy} from '../scripts/installer/portability-policy.mjs'

async function checkBackupCommand(directory,original,restored) {
 const save=async(name,records)=>{
  const path=join(directory,name)
  await writeFile(path,records.map(record=>JSON.stringify(record)+'\n').join(''),{mode:0o600})
  return path
 }
 const before=await save('original.rer',original)
 const after=await save('restored.rer',restored)
 const verify=(...paths)=>spawnSync(process.execPath,['scripts/installer/verify-backup.mjs',...paths],{encoding:'utf8'})
 const matches=verify(before,after)
 assert.equal(matches.status,0,matches.stderr)
 assert.match(matches.stdout,/match after the expected provider sign-in reset/)
 const truncated=verify(await save('truncated.rer',restored.slice(0,-1)))
 assert.equal(truncated.status,1)
 assert.match(truncated.stderr,/closing_missing/)

 const [manifest,...body]=restored,closing=body.pop(),archive=new ArchiveVerifier(manifest)
 const parts=[]
 let changed=false
 for(const part of body){
  const items=part.items.map(item=>{
   if(item.kind!=='row'||item.table!=='g_assert')return item
   changed=true
   return {...item,rowid:item.rowid+1}
  })
  const rewritten=await makePart(part.index,items)
  archive.add(rewritten)
  parts.push(rewritten)
 }
 assert(changed,'the archive carries an explicit SQLite rowid')
 const different=await save('different.rer',[manifest,...parts,{...closing,archiveHash:archive.digest()}])
 assert.equal(verify(different).status,0,'the rewritten archive still has valid integrity hashes')
 const mismatch=verify(before,different)
 assert.equal(mismatch.status,1)
 assert.match(mismatch.stderr,/Portable row identities differ/)

 const unrelated={...manifest,sourceIdentity:'another-installation'}
 const unrelatedArchive=new ArchiveVerifier(unrelated)
 for(const part of body)unrelatedArchive.add(part)
 const other=await save('unrelated.rer',[unrelated,...body,{...closing,archiveHash:unrelatedArchive.digest()}])
 assert.equal(verify(other).status,0,'the other installation has a valid archive')
 const differentInstallation=verify(before,other)
 assert.equal(differentInstallation.status,1)
 assert.match(differentInstallation.stderr,/Installation identity or erasure history differs/)
}

export async function portability(source,{verifyRestored}={}){
 const proxy=await getPlatformProxy({configPath:resolve('wrangler.jsonc'),persist:{path:join(source,'v3')},remoteBindings:false});let archive,expected
 try{
  // This table has no declared primary key, so the archive must carry its SQLite rowid.
  await proxy.env.DB.prepare('INSERT INTO g_assert(rowid,ok) VALUES(17,1)').run()
  const service=await createPortability({db:proxy.env.DB,policy}),id=await service.exports.create();while((await service.exports.advance(id,{maxParts:16})).phase==='building'){}
  archive=await new Response(await service.exports.download(id)).text();expected=[];for await(const r of readArchive(new Response(archive).body))expected.push(r)
  for(const credential of ['synthetic-gauge-3001','synthetic-gauge-3002','synthetic-gauge-3003','synthetic-gauge-3007','synthetic-gauge-3008','https://hooks.zapier.com/hooks/catch/synthetic-gauge-3005/synthetic-gauge-3006/']){assert(!archive.includes(credential),'Provider credential never appears in the portable archive');assert(!JSON.stringify(expected).includes(credential))}
  for(const name of ['g_provider_installation_key','g_provider_credentials','g_provider_receipts','g_provider_job_authority','g_provider_sync_authority'])assert(!expected[0].tables.some(t=>t.name===name),'Provider authority stays out of archive')
  assert(expected[0].tables.some(t=>t.name==='g_files'&&t.count>0));assert(expected[0].tables.some(t=>t.name==='ik_jobs'&&t.count>0));assert(!expected[0].tables.some(t=>t.name==='oa_sessions'))
  assert((await proxy.env.DB.prepare('SELECT COUNT(*) n FROM g_api_keys').first()).n>0);assert(!expected[0].tables.some(t=>t.name==='g_api_keys'),'utilization keys never leave');assert(expected[0].tables.some(t=>t.name==='g_api_key_audit'&&t.count>0),'key audit history travels')
  assert((await proxy.env.DB.prepare('SELECT COUNT(*) n FROM g_app_keys').first()).n>0);assert(!expected[0].tables.some(t=>t.name==='g_app_keys'),'app credentials never leave')
  await service.exports.abort(id)
  const occupied=await service.imports.create(expected[0]);for(const part of expected.filter(r=>r.kind==='part'))await service.imports.uploadPart(occupied,part.index,part);await assert.rejects(()=>service.imports.finalize(occupied,{contentHash:expected.at(-1).contentHash,archiveHash:expected.at(-1).archiveHash}),/destination|empty|occupied/);await service.imports.abort(occupied)
 }finally{await proxy.env.DB.prepare('DELETE FROM g_assert WHERE rowid=17').run();await proxy.dispose()}
 const destination=await mkdtemp(join(tmpdir(),'gauge-restored-'));let restored
 try{
  execFileSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','d1','migrations','apply','DB','--local','--persist-to',destination,'--config','wrangler.jsonc'],{stdio:'pipe',maxBuffer:8*1024*1024,env:{...process.env,CI:'true',WRANGLER_SEND_METRICS:'false'}})
  restored=await getPlatformProxy({configPath:resolve('wrangler.jsonc'),persist:{path:join(destination,'v3')},remoteBindings:false});const service=await createPortability({db:restored.env.DB,policy}),manifest=expected[0],id=await service.imports.create(manifest)
  for(const part of expected.filter(r=>r.kind==='part'))await service.imports.uploadPart(id,part.index,part)
  await assert.rejects(()=>service.imports.finalize(id,{contentHash:'0'.repeat(64),archiveHash:expected.at(-1).archiveHash}));assert.equal((await restored.env.DB.prepare('SELECT COUNT(*) n FROM g_time').first()).n,0)
  await service.imports.finalize(id,{contentHash:expected.at(-1).contentHash,archiveHash:expected.at(-1).archiveHash})
  for(const table of manifest.tables){const actual=await restored.env.DB.prepare(`SELECT COUNT(*) n FROM "${table.name}"`).first();assert.equal(actual.n,table.count,table.name)}
  assert.equal((await restored.env.DB.prepare('SELECT COUNT(*) n FROM g_api_keys').first()).n,0,'a restored installation holds no utilization key')
  assert.equal((await restored.env.DB.prepare('SELECT COUNT(*) n FROM g_app_keys').first()).n,0,'a restored installation holds no app credential')
  // COST-001's receipt, chosen by its bytes: later journeys add other receipts and row order is not part of restore.
  const file=await restored.env.DB.prepare("SELECT id,expense_id,bytes FROM g_files WHERE CAST(bytes AS TEXT)='private receipt bytes'").first();assert(file,'the COST-001 receipt is restored');assert.equal(Buffer.from(file.bytes).toString(),'private receipt bytes')
  const expense=await restored.env.DB.prepare('SELECT data FROM g_expenses WHERE id=?').bind(file.expense_id).first();assert.equal(JSON.parse(expense.data).status,'approved');assert(JSON.parse(expense.data).attachmentIds.includes(file.id),'restored approved expense retains its receipt link')
  const packets=(await restored.env.DB.prepare("SELECT data FROM g_packets WHERE status='approved'").all()).results;assert(packets.some(p=>JSON.parse(p.data).artifact.includes("'=SUM(1,2)")))
  const exportId=await service.exports.create();while((await service.exports.advance(exportId,{maxParts:16})).phase==='building'){}const after=[];for await(const r of readArchive(await service.exports.download(exportId)))after.push(r)
  const values=records=>records.filter(r=>r.kind==='part').flatMap(r=>r.items)
  // Restore turns provider sign-in off and advances the auth generation, so no pre-restore session survives; every other value round-trips.
  const restoredAuth=item=>item.table==='oa_auth_settings'?{...item,row:{...item.row,idp_sign_in:0,first_setup:0,generation:item.row.generation+1}}:item
  assert.deepEqual(values(after),values(expected).map(restoredAuth));await service.exports.abort(exportId)
  await checkBackupCommand(destination,expected,after)
  await restored.env.DB.prepare('DELETE FROM g_assert WHERE rowid=17').run()
  await restored.dispose();restored=undefined
  if(verifyRestored)await verifyRestored(destination)
 }finally{await restored?.dispose();await rm(destination,{recursive:true,force:true})}
}
