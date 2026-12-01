import type { Bindings } from '../auth.server'
import { canonicalJson, sha256 } from '../modules/import-kit/src/d1/index'
import { actor, type Actor, Transaction, fence, get, access } from './store'
import { need, text, uuid, date, decode, type RecordRow, type Row } from './model'
import { visible } from './reports'
import { command, publicResult } from './commands'
import { browserTimerOptions, browserTimerScope, permittedIssue, permittedIssueHosts } from './browser-timer'
import { desktopTimerScope } from './time'

export const appScopes=['projects:read','projects:read time:write','projects:read time:read','projects:read time:read time:write',browserTimerScope,desktopTimerScope]

const encode = (value:unknown) => btoa(unescape(encodeURIComponent(JSON.stringify(value)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
const decodeCursor = (value:string):{fingerprint:string;after:string} => {
 try {
  need(value.length<=2048,'Invalid page cursor')
  const cursor=JSON.parse(decodeURIComponent(escape(atob(value.replace(/-/g,'+').replace(/_/g,'/')))))
  need(cursor&&typeof cursor==='object'&&!Array.isArray(cursor)&&typeof cursor.fingerprint==='string'&&typeof cursor.after==='string','Invalid page cursor')
  return cursor
 }catch{need(false,'Invalid page cursor',400)}
}
function paginated(rows:Row[],url:URL,binding:Record<string,unknown>) {
 const limit=Number(url.searchParams.get('limit')??50);need(Number.isInteger(limit)&&limit>=1&&limit<=100,'Page size must be 1 to 100')
 const fingerprint=sha256(canonicalJson({...binding,rows})),cursor=url.searchParams.get('cursor');let start=0
 if(cursor){const c=decodeCursor(cursor);need(c.fingerprint===fingerprint,'List or filters changed; restart pagination',409);const index=rows.findIndex(r=>r.id===c.after);need(index>=0,'Invalid page cursor');start=index+1}
 const page=rows.slice(start,start+limit)
 return {page,nextCursor:start+limit<rows.length?encode({fingerprint,after:page.at(-1)!.id}):null}
}

export async function appKeyCommand(env:Bindings,a:Actor,action:string,input:Record<string,any>) {
 await fence(env,a);need(a.role==='owner'&&a.session.kind==='native','Only the native owner manages app credentials',403)
 need(['appkey:create','appkey:revoke'].includes(action),'Unknown app credential action')
 const issueHosts=input.scope===browserTimerScope?permittedIssueHosts(input.issueHosts):[]
 need(issueHosts.length>0||input.issueHosts==null||input.issueHosts==='','Issue hosts require the browser timer scope')
 const key=text(input.key,'Unique request key',200),digest=sha256(canonicalJson({action,label:input.label??null,operatorId:input.operatorId??null,scope:input.scope??null,engagementIds:input.engagementIds??null,expiryDays:input.expiryDays??null,id:input.id??null,...(issueHosts.length?{issueHosts}:{})}))
 const previous=await env.DB.prepare('SELECT actor,digest,result FROM g_receipts WHERE key=?').bind(key).first<any>()
 if(previous){need(previous.actor===a.session.operator.id&&previous.digest===digest,'Request key already used for different work',409);return JSON.parse(previous.result)}
 const tx=new Transaction(env,a);tx.key=key
 let result:any,token:string|undefined
 if(action==='appkey:create'){
  const label=text(input.label,'App label',80),operatorId=text(input.operatorId,'Staff operator'),scope=text(input.scope,'App scope')
  need(appScopes.includes(scope),'Choose a supported app scope')
  const grant=await env.DB.prepare("SELECT o.version AS operatorVersion,g.version AS grantVersion,g.person_id AS personId FROM oa_operators o JOIN g_grants g ON g.operator_id=o.id WHERE o.id=? AND o.status='active' AND o.role='member' AND g.enabled=1 AND g.role='staff'").bind(operatorId).first<any>()
  need(grant?.personId,'Choose an active staff operator with a person',403)
  const person=await get(env,'people',grant.personId);tx.observe('people',person)
  tx.guard("EXISTS(SELECT 1 FROM oa_operators o JOIN g_grants g ON g.operator_id=o.id WHERE o.id=? AND o.status='active' AND o.role='member' AND o.version=? AND g.enabled=1 AND g.role='staff' AND g.version=? AND g.person_id=?)",operatorId,grant.operatorVersion,grant.grantVersion,grant.personId)
  const expiryDays=Number(input.expiryDays);need(Number.isInteger(expiryDays)&&expiryDays>=1&&expiryDays<=365,'Expiry must be 1 to 365 days')
  need(Array.isArray(input.engagementIds)&&input.engagementIds.length>0&&input.engagementIds.length<=100,'Choose 1 to 100 exact assigned projects')
  const engagementIds=[...new Set(input.engagementIds.map((id:unknown)=>text(id,'Project identity')))].sort()
  for(const id of engagementIds){const project=await get(env,'engagements',id);need(project.value.members?.includes(grant.personId),'Project is not assigned to this staff member',403);tx.observe('engagements',project)}
  const createdAt=Date.now(),expiresAt=createdAt+expiryDays*86400000
  token='gauge_app_'+encode(Array.from(crypto.getRandomValues(new Uint8Array(32))))
  const hostScope=issueHosts.length?{issueHosts}:{}
  result={id:uuid(),label,scope,engagementIds,expiresAt,credentialVersion:1,saved:true,...hostScope}
  tx.sql('INSERT INTO g_app_keys(id,label,hash,operator_id,operator_version,grant_version,scope,created_by,created_at,expires_at,engagement_ids,person_id,issue_hosts) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',result.id,label,sha256(token),operatorId,grant.operatorVersion,grant.grantVersion,scope,a.session.operator.id,createdAt,expiresAt,JSON.stringify(engagementIds),grant.personId,JSON.stringify(issueHosts))
  tx.audit(action,'appKeys',result.id,{label,operatorId,personId:grant.personId,scope,engagementIds,operatorVersion:grant.operatorVersion,grantVersion:grant.grantVersion,credentialVersion:1,createdAt,expiresAt,...hostScope})
 }else{
  const id=text(input.id,'App credential'),row=await env.DB.prepare('SELECT label,scope FROM g_app_keys WHERE id=? AND revoked_at IS NULL').bind(id).first<any>();need(row,'Active app credential not found',404)
  tx.guard('EXISTS(SELECT 1 FROM g_app_keys WHERE id=? AND revoked_at IS NULL)',id)
  tx.sql('UPDATE g_app_keys SET revoked_at=? WHERE id=?',Date.now(),id)
  result={id,label:row.label,scope:row.scope,revoked:true,saved:true};tx.audit(action,'appKeys',id,{label:row.label,scope:row.scope})
 }
 tx.sql('INSERT INTO g_receipts(key,actor,digest,result) VALUES(?,?,?,?)',key,a.session.operator.id,digest,JSON.stringify(result))
 await tx.commit();return {...result,...(token?{token}:{})}
}

async function appInput(request:Request) {
 need(Number(request.headers.get('content-length')??0)<=16384,'Request too large',413)
 const reader=request.body?.getReader();const chunks:Uint8Array[]=[];let size=0;if(reader){for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384){await reader.cancel();need(false,'Request too large',413)}chunks.push(value)}}const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
 let input:any;try{input=JSON.parse(new TextDecoder().decode(bytes))}catch{need(false,'Use a JSON object')}
 need(input&&typeof input==='object'&&!Array.isArray(input),'Use a JSON object')
 return input
}

export async function appKeyRequest(env:Bindings,request:Request,url:URL,headers:Record<string,string>) {
 const token=request.headers.get('authorization')?.match(/^Bearer (\S{1,300})$/)?.[1];need(token,'Send Authorization: Bearer <app credential>',401)
 const key=await env.DB.prepare("SELECT * FROM g_app_keys WHERE hash=? AND revoked_at IS NULL AND expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER)").bind(sha256(token)).first<any>();need(key,'Invalid or revoked app credential',401)
 const operator=await env.DB.prepare('SELECT * FROM oa_operators WHERE id=?').bind(key.operator_id).first<any>();need(operator,'Invalid app principal',401)
 const a=await actor(env,{id:'app:'+key.id,kind:'native',operatorId:operator.id,createdAt:0,expiresAt:0,operator:{id:operator.id,email:operator.email,displayName:operator.display_name,role:operator.role,status:operator.status,version:operator.version,createdAt:operator.created_at}})
 a.appKey={id:key.id,hash:key.hash,ownerId:key.created_by,scope:key.scope,engagementIds:JSON.parse(key.engagement_ids),issueHosts:JSON.parse(key.issue_hosts)}
 await fence(env,a)
 const audit=new Transaction(env,a);audit.audit('appkey:use','appKeys',key.id,{label:key.label,scope:key.scope,method:request.method,path:url.pathname,personId:key.person_id,engagementIds:a.appKey.engagementIds,credentialVersion:key.credential_version,operatorVersion:key.operator_version,grantVersion:key.grant_version,expiresAt:key.expires_at});audit.sql('UPDATE g_app_keys SET last_used_at=? WHERE id=?',Date.now(),key.id);await audit.commit()
 const responseHeaders={...headers,'gauge-api-version':'1'}
 const browserRoute=url.pathname.match(/^\/api\/gauge\/v1\/browser-timer(?:\/(options|start))?$/)
 if(browserRoute){
  need(a.appKey.scope===browserTimerScope,'Browser timer scope required',403)
  const action=browserRoute[1]
  if(!action){
   need(request.method==='GET','Use GET for browser timer setup',405)
   return Response.json({version:'1',issueHosts:a.appKey.issueHosts},{headers:responseHeaders})
  }
  need(request.method==='POST','Use POST for browser timer requests',405)
  const origin=request.headers.get('origin')
  need(origin===null||/^chrome-extension:\/\/[a-p]{32}$/.test(origin),'Use the browser timer extension origin',403)
  const input=await appInput(request)
  if(action==='options')return Response.json(await browserTimerOptions(env,a,input.issueUrl,input),{headers:responseHeaders})
  const issueUrl=permittedIssue(input.issueUrl,a.appKey.issueHosts)
  const engagementId=text(input.engagementId,'Project')
  await access(env,a,engagementId)
  const result=await command(env,a,'timer:start',{
   key:'app:'+key.id+':'+text(input.key,'Unique request key',120),personId:a.personId,engagementId,issueUrl,
   taskId:text(input.taskId,'Task'),projectRevision:text(input.projectRevision,'Project revision'),taskRevision:text(input.taskRevision,'Task revision'),
  })
  return Response.json(publicResult(result),{headers:responseHeaders})
 }
 const projectRoute=url.pathname.match(/^\/api\/gauge\/v1\/projects(?:\/([^/%]+)(\/tasks)?(?:\/([^/%]+))?)?$/)
 if(projectRoute){
  need(request.method==='GET','Use GET for projects',405);need(key.scope.includes('projects:read'),'Project read scope required',403)
  const projectId=projectRoute[1],tasks=!!projectRoute[2],taskId=projectRoute[3]
  need(!taskId||tasks,'App credential cannot open this route',403)
  if(projectId)await access(env,a,projectId)
  const data=await visible(env,a),clientId=url.searchParams.get('clientId')??'',q=url.searchParams.get('q')??''
  if(taskId){
   const task=data.tasks.find(r=>r.id===taskId&&r.value.engagementId===projectId);need(task,'Task not found',404)
   await access(env,a,projectId);await fence(env,a);return Response.json({version:'1',task},{headers:responseHeaders})
  }
  if(projectId&&!tasks){
   const project=data.engagements.find(r=>r.id===projectId);need(project,'Project not found',404)
   await fence(env,a);return Response.json({version:'1',project},{headers:responseHeaders})
  }
  const rows=(tasks?data.tasks.filter(r=>r.value.engagementId===projectId):data.engagements.filter(r=>a.appKey!.engagementIds.includes(r.id)&&(!clientId||r.value.clientId===clientId))).filter(r=>r.value.name.toLowerCase().includes(q.toLowerCase())).sort((x,y)=>x.id.localeCompare(y.id))
  const {page,nextCursor}=paginated(rows,url,{key:key.id,resource:tasks?'tasks':'projects',projectId:projectId??null,clientId,q})
  await fence(env,a);return Response.json({version:'1',...(tasks?{tasks:page}:{projects:page}),nextCursor},{headers:responseHeaders})
 }
 const timerRoute=url.pathname==='/api/gauge/v1/timer'
 if(timerRoute&&request.method==='GET'){
  need(key.scope===desktopTimerScope,'Desktop timer scope required',403)
  const row=await env.DB.prepare(`SELECT t.id,t.revision,t.data,json_extract(e.data,'$.name') AS projectName,
   json_extract(task.data,'$.name') AS taskName FROM g_time t JOIN g_engagements e ON e.id=t.engagement_id
   LEFT JOIN g_tasks task ON task.id=json_extract(t.data,'$.taskId') AND task.engagement_id=e.id
   WHERE t.person_id=? AND t.start_ms IS NOT NULL AND t.end_ms IS NULL AND t.status='draft'
   AND t.engagement_id IN (SELECT value FROM json_each(?))
   AND EXISTS(SELECT 1 FROM json_each(e.data,'$.members') WHERE value=t.person_id)`).bind(a.personId,key.engagement_ids).first<RecordRow & {projectName:string;taskName:string|null}>()
  await fence(env,a)
  const timer=row?decode(row):null
  return Response.json({version:'1',serverNow:Date.now(),timer:row&&timer?{
   id:timer.id,revision:timer.revision,projectId:timer.value.engagementId,taskId:timer.value.taskId,
   projectName:row.projectName,taskName:row.taskName,start:timer.value.start,timezone:timer.value.timezone,
  }:null},{headers:responseHeaders})
 }
 const timeRoute=url.pathname.match(/^\/api\/gauge\/v1\/time(?:\/([^/%]+))?$/)
 if(timeRoute&&request.method==='GET'){
  need(key.scope.split(' ').includes('time:read'),'Draft time read scope required',403)
  const projectId=url.searchParams.get('projectId')??'',taskId=url.searchParams.get('taskId')??''
  const from=url.searchParams.has('from')?date(url.searchParams.get('from')):'',to=url.searchParams.has('to')?date(url.searchParams.get('to')):''
  need(!from||!to||from<=to,'End date must not precede start date')
  if(projectId)await access(env,a,projectId)
  const data=await visible(env,a)
  const rows=data.time.filter(r=>a.appKey!.engagementIds.includes(r.value.engagementId)&&r.value.personId===a.personId&&r.value.status==='draft').sort((x,y)=>x.id.localeCompare(y.id))
  const id=timeRoute[1]
  if(id){
   const entry=rows.find(r=>r.id===id);need(entry,'Draft time not found',404)
   await access(env,a,entry.value.engagementId);await fence(env,a)
   return Response.json({version:'1',time:entry},{headers:responseHeaders})
  }
  const filtered=rows.filter(r=>(!projectId||r.value.engagementId===projectId)&&(!taskId||r.value.taskId===taskId)&&(!from||r.value.workDate>=from)&&(!to||r.value.workDate<=to))
  const {page,nextCursor}=paginated(filtered,url,{key:key.id,resource:'draft-time',projectId,taskId,from,to})
  await fence(env,a);return Response.json({version:'1',time:page,nextCursor},{headers:responseHeaders})
 }
 need(timerRoute||url.pathname==='/api/gauge/v1/time','App credential cannot open this route',403)
 need(request.method==='POST',timerRoute?'Use GET or POST for the desktop timer':'Use POST for draft time',405)
 if(timerRoute)need(key.scope===desktopTimerScope,'Desktop timer scope required',403)
 else need(key.scope.includes('time:write'),'Draft time scope required',403)
 const input=await appInput(request)
 const requestKey='app:'+key.id+':'+text(input.key,'Unique request key',120)
 if(timerRoute){
  const {action}=input
  need(action==='timer:start'||action==='timer:stop','App credentials can only start and stop this timer',403)
  if(action==='timer:start'){
   need(!input.id&&!input.revision,'Start a new timer')
   need(input.personId===undefined||input.personId===a.personId,'App credentials write only their named person',403)
   await access(env,a,text(input.engagementId,'Engagement'))
  }else{
   const id=text(input.id,'Timer')
   const row=await env.DB.prepare('SELECT person_id,engagement_id FROM g_time WHERE id=?').bind(id).first<{person_id:string;engagement_id:string}>()
   need(row&&row.person_id===a.personId&&a.appKey.engagementIds.includes(row.engagement_id),'Timer not found',404)
   await access(env,a,row.engagement_id)
  }
  const result=await command(env,a,action,{...input,key:requestKey,personId:a.personId})
  return Response.json(publicResult(result),{headers:responseHeaders})
 }
 need(!input.action||input.action==='time:save','App credentials save draft time only',403)
 need(input.personId===a.personId,'App credentials write only their named person',403)
 await access(env,a,text(input.engagementId,'Engagement'))
 // Namespace receipts by credential, so another app cannot receive its outcome.
 const result=await command(env,a,'time:save',{...input,key:requestKey})
 return Response.json(publicResult(result),{headers:responseHeaders})
}
