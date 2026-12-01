import { assertVendorSource } from './vendor-commitments'
import type { Bindings } from '../auth.server'
import { type AgentScope, liveAgentSql } from './agent-grants'
import { normalizeCustom,definitionStamp } from './custom-values'
import { assertPeriodWritable } from './period-locks'
import { agency } from './agency'
import type { Session } from '../modules/operator-auth/index.mjs'
import { decode, type Kind, type Row, type Value, need, uuid } from './model'
export interface Actor { clientScope?:{releaseId:string}; clientChange?:{id:string;reviewId:string;tokenHash:string|null}; clientPortal?:{id:string;revision:string}; appKey?: {id:string;hash:string;ownerId:string;scope:string;engagementIds:string[];issueHosts:string[]}; session: Session; role: string; personId: string | null; grantVersion: number | null; resourceScope?:{engagementIds:string[];personIds:string[];grantedBy:string}; currency: string; timezone: string; customDefinitions?:Row[];customHistory?:Row[];customStamp?:string;agentScope?: AgentScope; clientMilestone?: {id:string;reviewId:string;tokenHash:string;portal?:{id:string;revision:string}}; clientInvoice?: {id:string;revision:string}; clientProposal?: {id:string;revision:string}; scheduled?: {id:string;revision:string} }
export async function actor(env: Bindings, session: Session): Promise<Actor> {
 const grant = await env.DB.prepare('SELECT * FROM g_grants WHERE operator_id=? AND enabled=1').bind(session.operator.id).first<{ role: string; person_id: string; version: number; purpose: string; engagement_ids: string; planning_people:string; granted_by: string }>()
 const customDefinitions=await all(env,'customFields'),customHistory=(await env.DB.prepare("SELECT record_id AS id,revision,data FROM g_history WHERE kind='customFields'").all<any>()).results.map(decode)
 return {customDefinitions,customHistory,customStamp:definitionStamp(customDefinitions), ...await agency(env), session, role: session.operator.role === 'owner' ? 'owner' : grant?.role ?? 'none', personId: grant?.person_id ?? null, grantVersion: grant?.version ?? null, ...(grant?.role==='resource-manager'?{resourceScope:{engagementIds:JSON.parse(grant.engagement_ids),personIds:JSON.parse(grant.planning_people),grantedBy:grant.granted_by}}:{}), ...(grant?.role==='agent'?{agentScope:{purpose:grant.purpose,engagementIds:JSON.parse(grant.engagement_ids),grantedBy:grant.granted_by}}:{}) }
}
const portalTables=`FROM g_client_portal_authority portal
 JOIN g_engagements project ON project.id=portal.engagement_id
 JOIN oa_operators recipient ON recipient.id=portal.recipient_id
 JOIN oa_operators issuer ON issuer.id=portal.owner_id`
const portalCurrent=`recipient.status='active' AND recipient.role='member' AND lower(recipient.email)=portal.contact
 AND portal.client_id=json_extract(project.data,'$.clientId') AND portal.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER)
 AND issuer.status='active' AND issuer.role='owner' AND issuer.version=portal.owner_version
 AND NOT EXISTS(SELECT 1 FROM g_grants g WHERE g.operator_id=recipient.id AND g.enabled=1)`
const sponsorPermission="portal.client_role='sponsor' AND portal.review_enabled=1"
export const sponsorGrantSql=`SELECT portal.id,portal.revision,portal.contact,recipient.id AS recipient_id,recipient.version AS recipient_version
 ${portalTables} WHERE ${portalCurrent} AND ${sponsorPermission}`

// Both the standalone invoice door and the project portal use the exact invoice release.
export function invoiceRecipientScope(a: Actor) {
 const portal = a.clientPortal ? authority({...a,clientInvoice:undefined}) : null
 return {
  sql: `FROM oa_sessions s
   JOIN oa_operators o ON o.id=s.operator_id
   JOIN g_invoice_access_authority c ON c.recipient_id=o.id
   JOIN g_invoiceAccess r ON r.id=c.access_id
   JOIN g_invoices i ON i.id=json_extract(r.data,'$.invoiceId')
   JOIN oa_operators owner ON owner.id=c.owner_id
   WHERE s.id=? AND o.id=? AND s.operator_version=o.version AND o.status='active' AND o.role='member'
    AND s.revoked_at IS NULL AND s.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER)
    AND c.revision=r.revision AND json_extract(r.data,'$.status')='released'
    AND json_extract(r.data,'$.expiresAt')>CAST(unixepoch('subsec')*1000 AS INTEGER)
    AND i.revision=json_extract(r.data,'$.invoiceRevision')
    AND json_extract(i.data,'$.pdf.sha256')=json_extract(r.data,'$.pdfSha256')
    AND lower(o.email)=lower(json_extract(r.data,'$.contact'))
    AND owner.status='active' AND owner.role='owner'
    AND NOT EXISTS(SELECT 1 FROM g_grants g WHERE g.operator_id=o.id AND g.enabled=1)
    AND NOT EXISTS(SELECT 1 FROM g_client_portal_authority p WHERE p.client_id=i.client_id AND p.recipient_id=o.id AND p.client_role='collaborator')
    ${portal ? `AND (${portal.sql}) AND EXISTS(
     SELECT 1 FROM g_client_portal_authority p WHERE p.id=? AND p.client_role='sponsor' AND p.client_id=i.client_id
      AND (p.engagement_id=i.engagement_id OR p.engagement_id IN (SELECT value FROM json_each(i.data,'$.engagementIds')))
    )` : ''}`,
  params: [a.session.id,a.session.operator.id,...(portal ? [...portal.params,a.clientPortal!.id] : [])],
 }
}
export function authority(a: Actor, privileged = false):{sql:string;params:any[]} {
 if(a.clientInvoice){
  const scope=invoiceRecipientScope(a)
  return {sql:`EXISTS(SELECT 1 ${scope.sql} AND r.id=? AND r.revision=?)`,params:[...scope.params,a.clientInvoice.id,a.clientInvoice.revision]}
 }
 if(a.clientPortal){
  const params:any[]=[a.session.id,a.session.operator.id,a.clientPortal.id,a.clientPortal.revision]
  let review=''
  if(a.clientScope){
   review=`AND ${sponsorPermission} AND EXISTS(SELECT 1 FROM g_scopeReviews review
    JOIN oa_operators owner ON owner.id=json_extract(review.data,'$.ownerId')
    WHERE review.id=portal.id AND json_extract(review.data,'$.releaseId')=?
    AND json_extract(review.data,'$.recipientId')=recipient.id AND json_extract(review.data,'$.recipientVersion')=recipient.version
    AND json_extract(review.data,'$.document.engagementId')=project.id AND json_extract(review.data,'$.document.engagementRevision')=project.revision
    AND json_extract(review.data,'$.document.clientId')=portal.client_id
    AND json_extract(review.data,'$.expiresAt')>CAST(unixepoch('subsec')*1000 AS INTEGER)
    AND owner.status='active' AND owner.role='owner' AND owner.version=json_extract(review.data,'$.ownerVersion'))`
   params.push(a.clientScope.releaseId)
  }
  if(a.clientChange){
   review=`AND ${sponsorPermission} AND EXISTS(SELECT 1 FROM g_change_review_authority change
    JOIN g_projectScenarios scenario ON scenario.id=change.change_id JOIN oa_operators owner ON owner.id=change.owner_id
    WHERE scenario.id=? AND change.review_id=? AND change.recipient_id=recipient.id
    AND project.id=json_extract(scenario.data,'$.engagementId')
    AND portal.id=change.portal_id
    AND change.review_id=json_extract(scenario.data,'$.clientReview.id') AND lower(recipient.email)=change.contact
    AND change.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER)
    AND owner.status='active' AND owner.role='owner' AND owner.version=change.owner_version
    AND recipient.version=change.recipient_version${a.clientChange.tokenHash===null?'':' AND change.token_hash=?'})`
   params.push(a.clientChange.id,a.clientChange.reviewId)
   if(a.clientChange.tokenHash!==null)params.push(a.clientChange.tokenHash)
  }
  return {sql:`EXISTS(SELECT 1 ${portalTables} JOIN oa_sessions s ON s.operator_id=recipient.id
   WHERE s.id=? AND recipient.id=? AND s.operator_version=recipient.version AND s.revoked_at IS NULL
   AND s.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER) AND portal.id=? AND portal.revision=?
   AND ${portalCurrent} ${review})`,params}
 }
 if(a.clientScope||a.clientChange)return {sql:'0',params:[]}
 if(a.clientMilestone){
  const review=a.clientMilestone
  const portal=review.portal?authority({...a,clientMilestone:undefined,clientPortal:review.portal}):null
  const proof=portal?'(c.portal_invitation_id IS NULL OR c.portal_invitation_id=?) AND ('+portal.sql+')':'c.portal_invitation_id IS NULL AND c.token_hash=?'
  return {sql:`EXISTS(SELECT 1 FROM oa_sessions s
   JOIN oa_operators o ON o.id=s.operator_id
   JOIN g_milestone_review_authority c ON c.recipient_id=o.id
   JOIN g_milestones m ON m.id=c.milestone_id
   JOIN oa_operators owner ON owner.id=c.owner_id
   WHERE s.id=? AND o.id=? AND s.operator_version=o.version AND o.status='active'
   AND s.revoked_at IS NULL AND s.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER)
   AND NOT EXISTS(SELECT 1 FROM g_client_portal_authority portal
    WHERE portal.engagement_id=json_extract(m.data,'$.engagementId') AND portal.recipient_id=o.id
    AND (portal.client_role='collaborator' OR portal.review_enabled=0 OR portal.expires_at<=CAST(unixepoch('subsec')*1000 AS INTEGER)))
   AND m.id=? AND c.review_id=? AND ${proof}
   AND lower(o.email)=c.contact AND c.delivery_id=json_extract(m.data,'$.delivery.currentDeliveryId')
   AND c.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER)
   AND owner.status='active' AND owner.role='owner' AND o.role='member'
   AND NOT EXISTS(SELECT 1 FROM g_grants g WHERE g.operator_id=o.id AND g.enabled=1))`,
   params:[a.session.id,a.session.operator.id,review.id,review.reviewId,...(review.portal&&portal?[review.portal.id,...portal.params]:[review.tokenHash])]}
 }
 if(a.clientProposal)return {sql:`EXISTS(SELECT 1 FROM oa_sessions s JOIN oa_operators o ON o.id=s.operator_id JOIN g_commercial_proposal_authority c ON c.recipient_id=o.id JOIN g_commercialProposals p ON p.id=c.proposal_id JOIN oa_operators owner ON owner.id=c.owner_id WHERE s.id=? AND o.id=? AND s.operator_version=o.version AND o.status='active' AND s.revoked_at IS NULL AND s.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER) AND NOT EXISTS(SELECT 1 FROM g_client_portal_authority portal WHERE portal.client_id=json_extract(p.data,'$.clientId') AND portal.recipient_id=o.id AND portal.client_role='collaborator') AND p.id=? AND p.revision=? AND c.revision=p.revision AND json_extract(p.data,'$.status')='released' AND lower(o.email)=lower(json_extract(p.data,'$.document.recipient.contact')) AND owner.status='active' AND owner.role='owner' AND o.role='member' AND NOT EXISTS(SELECT 1 FROM g_grants g WHERE g.operator_id=o.id AND g.enabled=1))`,params:[a.session.id,a.session.operator.id,a.clientProposal.id,a.clientProposal.revision]}
 if(a.scheduled)return {sql:`EXISTS(SELECT 1 FROM g_retainer_schedule_authority c JOIN g_retainerSchedules s ON s.id=c.schedule_id JOIN oa_operators o ON o.id=c.operator_id WHERE c.schedule_id=? AND c.revision=? AND s.revision=c.revision AND json_extract(s.data,'$.enabled')=1 AND o.id=? AND o.status='active' AND (o.role='owner' OR EXISTS(SELECT 1 FROM g_grants g WHERE g.operator_id=o.id AND g.enabled=1 AND g.role='finance' AND g.version=?)))`,params:[a.scheduled.id,a.scheduled.revision,a.session.operator.id,a.grantVersion]}
 if(a.appKey)return {sql:`EXISTS(SELECT 1 FROM g_app_keys k JOIN oa_operators o ON o.id=k.operator_id JOIN g_grants g ON g.operator_id=o.id JOIN g_people p ON p.id=g.person_id JOIN oa_operators owner ON owner.id=k.created_by WHERE k.id=? AND k.hash=? AND k.revoked_at IS NULL AND k.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER) AND k.person_id=g.person_id AND k.scope=? AND k.issue_hosts=? AND k.engagement_ids=? AND o.id=? AND o.status='active' AND o.version=k.operator_version AND o.role='member' AND g.enabled=1 AND g.role='staff' AND g.version=k.grant_version AND g.person_id=? AND COALESCE(json_extract(p.data,'$.privacyErased'),0)=0 AND owner.id=? AND owner.status='active' AND owner.role='owner')${privileged?' AND 0':''}`,params:[a.appKey.id,a.appKey.hash,a.appKey.scope,JSON.stringify(a.appKey.issueHosts),JSON.stringify(a.appKey.engagementIds),a.session.operator.id,a.personId,a.appKey.ownerId]}
 const owner = a.role === 'owner'
 return { sql: `EXISTS(SELECT 1 FROM oa_sessions s JOIN oa_operators o ON o.id=s.operator_id WHERE s.id=? AND o.id=? AND s.operator_version=o.version AND o.status='active' AND s.revoked_at IS NULL AND s.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER) AND ${owner ? "o.role='owner'" : "EXISTS(SELECT 1 FROM g_grants g WHERE g.operator_id=o.id AND g.enabled=1 AND g.version=? AND g.role=? AND g.person_id IS ?)"})${a.role==='agent'?` AND EXISTS(${liveAgentSql} AND g.version=?)`:''}${a.role==='resource-manager'?" AND EXISTS(SELECT 1 FROM oa_operators owner WHERE owner.id=? AND owner.status='active' AND owner.role='owner')":''}${a.personId?" AND NOT EXISTS(SELECT 1 FROM g_people WHERE id=? AND json_extract(data,'$.privacyErased')=1)":''}${privileged && !['owner','finance'].includes(a.role) ? ' AND 0' : ''}`, params: [a.session.id, a.session.operator.id, ...(owner ? [] : [a.grantVersion, a.role, a.personId]), ...(a.role==='agent'?[a.session.operator.id,a.grantVersion]:[]),...(a.role==='resource-manager'?[a.resourceScope?.grantedBy??'']:[]),...(a.personId?[a.personId]:[])] }
}
export async function fence(env: Bindings, a: Actor) { if(a.personId)need(!(await env.DB.prepare("SELECT 1 FROM g_people WHERE id=? AND json_extract(data,'$.privacyErased')=1").bind(a.personId).first()),'This person was erased; ask the owner',403); if(a.customStamp!==undefined)need(a.customStamp===definitionStamp(await all(env,'customFields')),'Custom field policy changed; refresh before continuing',409); const p = authority(a); need((await env.DB.prepare(`SELECT (${p.sql}) AS ok`).bind(...p.params).first<{ok:number}>())?.ok === 1, 'Access changed; sign in again or ask the owner for a grant', 403) }
export const finance = (a: Actor) => ['owner','finance'].includes(a.role)
export async function get(env: Bindings, k: Kind, id: string): Promise<Row> { const r = await env.DB.prepare(`SELECT id,revision,data FROM g_${k} WHERE id=?`).bind(id).first<{id:string;revision:string;data:string}>(); need(r, 'Record not found', 404); const row=decode(r);if(k==='people')need(!row.value.privacyErased,'This worker was erased',410);return row }
export async function all(env: Bindings, k: Kind): Promise<Row[]> {
 // Portable restores need not retain SQLite rowids. Commercial latest-version and
 // provider/case history and native adoption inputs follow stable business ordering.
 const field=['estimates','commercialProposals'].includes(k)?'number':['commercialEvents','providerUses','caseEvents','privacyExits','privacyErasures','kantataAdoptions'].includes(k)?'at':k==='operationalCases'?'openedAt':k==='staffingRecoveries'?'offeredAt':['providerConnections','providerJobs'].includes(k)?'createdAt':null
 const order=k==='kantataRecords'?'id':field?`json_extract(data,'$.${field}'),id`:'rowid'
 return (await env.DB.prepare(`SELECT id,revision,data FROM g_${k} ORDER BY ${order}`).all<{id:string;revision:string;data:string}>()).results.map(decode)
}
export async function access(env: Bindings, a: Actor, engagementId: string, manage = false): Promise<Row> {
 if(a.appKey)need(a.appKey.engagementIds.includes(engagementId),'Project is outside this app credential',403)
 const e = await get(env, 'engagements', engagementId)
 if(a.role==='resource-manager')need(a.resourceScope?.engagementIds.includes(engagementId),'Engagement is outside the planning grant',403)
 need(finance(a) || (a.role==='resource-manager'&&!!a.resourceScope?.engagementIds.includes(engagementId)) || (a.role === 'lead' && e.value.leadId === a.personId) || (!manage && (e.value.members ?? []).includes(a.personId)), 'This engagement is not assigned to you', 403)
 return e
}
export class Transaction {
 statements: D1PreparedStatement[] = []
 /** The command's request key and action, kept on each GOVERN-005 audit row. */
 key: string | null = null
 action: string | null = null
 customPendingPeople?:Map<string,string>
 customWrite?:{scope:string;id?:string;values:any};customObserved=false;customOverlay?:Row[];customImport?:Value
 reopeningCloseId?:string
 constructor(public env: Bindings, public actor: Actor) {}
 /** GOVERN-005: an append-only audit row in the committing batch; src/gauge/audit.ts seals it into the chain. */
 audit(action: string, k: string, recordId: string, data: Value, link: { previousRevision?: string | null, revision?: string | null } = {}) {
  this.sql('INSERT INTO g_audit(at,actor,role,person_id,request_key,action,kind,record_id,previous_revision,revision,data) VALUES(?,?,?,?,?,?,?,?,?,?,?)', Date.now(), this.actor.session.operator.id, this.actor.role, this.actor.personId, this.key, action, k, recordId, link.previousRevision ?? null, link.revision ?? null, JSON.stringify(data))
 }
 sql(sql: string, ...params: any[]) { this.statements.push(this.env.DB.prepare(sql).bind(...params)) }
 guard(sql: string, ...params: any[]) { this.sql(`INSERT INTO g_assert(ok) VALUES(CASE WHEN (${sql}) THEN 1 ELSE 0 END)`, ...params); this.sql('DELETE FROM g_assert') }
 observe(k: Kind, row: Row) { this.guard(`EXISTS(SELECT 1 FROM g_${k} WHERE id=? AND revision=? AND data=?)`, row.id, row.revision, JSON.stringify(row.value)) }
 async record(k: Kind, value: Value, previous?: Row, id: string = uuid(), action = 'create', inherited?:Value): Promise<Row> {
  value=await normalizeCustom(this.env,this,k,value,previous,inherited)
  await assertPeriodWritable(this.env,this,k,value,previous?.value)
  await assertVendorSource(this.env,this,k,value,previous)
  if (previous) { this.observe(k, previous); this.sql('INSERT INTO g_history(kind,record_id,revision,data,actor,action,at) VALUES(?,?,?,?,?,?,?)', k, previous.id, previous.revision, JSON.stringify(previous.value), this.actor.session.operator.id, action, Date.now()) }
  const row = { id: previous?.id ?? id, revision: uuid(), value }
  if (previous) this.sql(`UPDATE g_${k} SET revision=?,data=? WHERE id=?`, row.revision, JSON.stringify(value), row.id)
  else this.sql(`INSERT INTO g_${k}(id,revision,data) VALUES(?,?,?)`, row.id, row.revision, JSON.stringify(value))
  this.audit(action !== 'create' ? action : this.action ?? (previous ? 'update' : 'create'), k, row.id, value, { previousRevision: previous?.revision ?? null, revision: row.revision })
  return row
 }
 async commit() { const p = authority(this.actor); const check = () => this.env.DB.prepare(`INSERT INTO g_assert(ok) VALUES(CASE WHEN (${p.sql}) THEN 1 ELSE 0 END)`).bind(...p.params); await this.env.DB.batch([check(), ...this.statements, check(), this.env.DB.prepare('DELETE FROM g_assert')]) }
}
