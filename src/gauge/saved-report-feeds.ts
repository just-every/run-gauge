import type { Bindings } from '../auth.server'
import type { Operator } from '../modules/operator-auth/index.mjs'
import { canonicalJson, sha256 } from '../modules/import-kit/src/d1/index'
import { seal } from './audit'
import { savedRead, savedVisible } from './custom-fields'
import { observeDefinitions } from './custom-values'
import { need, text, uuid, type Value } from './model'
import { access, actor, authority, fence, finance, get, Transaction, type Actor } from './store'

export const savedFeedPath = (id: string) => '/api/gauge/v1/saved-reports/' + encodeURIComponent(id) + '/feed'

async function reportPrincipal(env: Bindings, operatorId: string) {
 const operator = await env.DB.prepare(`SELECT id,email,display_name AS displayName,role,status,version,created_at AS createdAt
  FROM oa_operators WHERE id=? AND status='active'`).bind(operatorId).first<Operator>()
 need(operator, 'The saved report author is unavailable', 403)
 // The feed authority is checked by fence. This identity never grants a browser session.
 return actor(env, {id:'saved-report-feed',kind:'native',operatorId,operator,createdAt:0,expiresAt:0})
}

export async function savedFeedCommand(env: Bindings, a: Actor, action: string, input: Value) {
 await fence(env, a)
 need(a.role === 'owner', 'Only the owner manages saved report feeds', 403)
 need(action === 'reportfeed:grant' || action === 'reportfeed:revoke', 'Unknown report feed action')
 const key = text(input.key, 'Unique request key', 200)
 const id = text(input.id, action === 'reportfeed:grant' ? 'Saved report' : 'Feed grant')
 const revision = text(input.revision, 'Report revision')
 const label = action === 'reportfeed:grant' ? text(input.label, 'Feed label', 80) : null
 const digest = sha256(canonicalJson({action,id,revision,label}))
 const receipt = async () => {
  const previous = await env.DB.prepare('SELECT actor,digest,result FROM g_receipts WHERE key=?')
   .bind(key).first<{actor:string;digest:string;result:string}>()
  if (!previous) return null
  need(previous.actor === a.session.operator.id && previous.digest === digest, 'Request key already used for different work', 409)
  await fence(env, a)
  return JSON.parse(previous.result)
 }
 await seal(env)
 const previous = await receipt()
 if (previous) return previous
 try {
  return await writeSavedFeed(env, a, action, {id,revision,label,key,digest})
 } catch (error) {
  const replay = await receipt()
  if (replay) return replay
  throw error
 }
}

async function writeSavedFeed(env: Bindings, a: Actor, action: string,
 {id,revision,label,key,digest}: {id:string;revision:string;label:string|null;key:string;digest:string}) {
 const issuer = a.session.operator
 const tx = new Transaction(env, a)
 tx.key = key
 const at = Date.now()
 let result: Value, token: string | undefined
 if (label !== null) {
  const report = await get(env, 'savedReports', id)
  need(report.revision === revision, 'Saved report changed; reopen it before granting feed access', 409)
  const principal = await reportPrincipal(env, report.value.createdBy)
  need(savedVisible(principal, report.value), 'The author cannot currently read this saved report', 403)
  await observeDefinitions(env, tx)
  tx.observe('savedReports', report)
  if (!finance(principal)) {
   for (const projectId of report.value.projectIds ?? []) tx.observe('engagements', await access(env, principal, projectId))
  }

  const feedId = uuid()
  token = 'gauge_feed_' + Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
  const hash = sha256(token)
  tx.sql(`INSERT INTO g_saved_report_feeds
   (id,hash,label,report_id,report_revision,operator_id,operator_version,grant_version,issued_by,issuer_version,issued_at)
   VALUES(?,?,?,?,?,?,?,?,?,?,?)`, feedId, hash, label, id, revision, principal.session.operator.id,
   principal.session.operator.version, principal.grantVersion, issuer.id, issuer.version, at)
  const live = authority({...principal,savedFeed:{id:feedId,hash}})
  tx.guard(live.sql, ...live.params)
  result = {id:feedId,label,reportId:id,revision,path:savedFeedPath(id),saved:true}
 } else {
  const feed = await env.DB.prepare('SELECT label,report_id,report_revision,revoked_at FROM g_saved_report_feeds WHERE id=?')
   .bind(id).first<{label:string;report_id:string;report_revision:string;revoked_at:number|null}>()
  need(feed, 'Saved report feed grant not found', 404)
  need(feed.report_revision === revision && feed.revoked_at === null, 'Feed grant changed; refresh before revoking', 409)
  tx.guard('EXISTS(SELECT 1 FROM g_saved_report_feeds WHERE id=? AND report_revision=? AND revoked_at IS NULL)', id, revision)
  tx.sql('UPDATE g_saved_report_feeds SET revoked_at=? WHERE id=?', at, id)
  result = {id,label:feed.label,reportId:feed.report_id,revision,revoked:true,saved:true}
 }
 tx.audit(action, 'savedReportFeeds', result.id, {
  label:result.label, reportId:result.reportId, reportRevision:revision, status:result.revoked ? 'revoked' : 'issued',
 }, {revision})
 tx.sql('INSERT INTO g_receipts(key,actor,digest,result) VALUES(?,?,?,?)', key, issuer.id, digest, JSON.stringify(result))
 await tx.commit()
 return token ? {...result,token} : result
}

export async function savedFeedRead(env: Bindings, id: string, authorization: string | null) {
 const token = authorization?.match(/^Bearer (gauge_feed_[0-9a-f]{64})$/i)?.[1]
 need(token, 'Send a saved report feed credential in Authorization', 401)
 const hash = sha256(token)
 const feed = await env.DB.prepare('SELECT id,label,report_id,operator_id FROM g_saved_report_feeds WHERE hash=? AND revoked_at IS NULL')
  .bind(hash).first<{id:string;label:string;report_id:string;operator_id:string}>()
 need(feed, 'Invalid or revoked saved report feed credential', 401)
 need(feed.report_id === id, 'This credential is for another saved report', 403)
 const principal = await reportPrincipal(env, feed.operator_id)
 principal.savedFeed = {id:feed.id,hash}
 await fence(env, principal)
 const {definition,table} = await savedRead(env, principal, id)
 const {name,dataset,from,to} = definition.value
 const report = {id,revision:definition.revision,name,dataset,from,to}
 // A feed consumer can observe changes to the shared table and its metadata.
 const fingerprint = sha256(canonicalJson({report,table}))
 // Record a successful poll only while its credential and report revision are still live.
 const live = authority(principal)
 const audit = await env.DB.prepare(`INSERT INTO g_audit(at,actor,role,person_id,request_key,action,kind,record_id,revision,data)
  SELECT ?,?,?,?,?,'reportfeed:read','savedReportFeeds',?,?,? WHERE (${live.sql})`)
  .bind(Date.now(), principal.session.operator.id, principal.role, principal.personId, uuid(), feed.id, definition.revision,
   JSON.stringify({label:feed.label,reportId:id,reportRevision:definition.revision,fingerprint,status:'read'}), ...live.params).run()
 need(audit.meta.changes === 1, 'Saved report feed access changed', 403)
 // The table is the public projection. The internal result carries record lineage.
 return {
  version:'1',
  report,
  fingerprint,
  table,
 }
}
