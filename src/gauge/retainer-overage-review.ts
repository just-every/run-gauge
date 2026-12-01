import type { Bindings } from '../auth.server'
import { type Row, type Value, Fault, need, text, workDate } from './model'
import { type Actor, type Transaction, all, fence, finance, get } from './store'
import { activeClient } from './clients'
import { retainerCandidates } from './retainer-sources'
import { retainerStatements } from './retainer-statements'
import { type OverageInputs, overageInputs, overageLine, retainerOverage } from './retainer-overages'
import { billingDraft } from './billing-draft'
import { assignRetainerBlocker } from './operational-cases'

interface Invitation {id:string;revision:string;recipientId:string;recipientVersion:number}
interface Sponsor extends Invitation {contact:string}
const sponsorsSql=`SELECT p.id,p.revision,p.recipient_id AS recipientId,recipient.version AS recipientVersion,p.contact
 FROM g_client_portal_authority p JOIN oa_operators recipient ON recipient.id=p.recipient_id
 JOIN oa_operators issuer ON issuer.id=p.owner_id
 JOIN g_engagements project ON project.id=p.engagement_id
 WHERE p.engagement_id=? AND p.client_id=json_extract(project.data,'$.clientId') AND p.client_role='sponsor' AND p.review_enabled=1
 AND p.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER)
 AND recipient.status='active' AND recipient.role='member' AND lower(recipient.email)=p.contact
 AND issuer.status='active' AND issuer.role='owner' AND issuer.version=p.owner_version
 AND NOT EXISTS(SELECT 1 FROM g_grants g WHERE g.operator_id=recipient.id AND g.enabled=1)`

async function sponsors(env:Bindings,project:Row){
 return (await env.DB.prepare(sponsorsSql+' ORDER BY p.contact').bind(project.id).all<Sponsor>()).results
}
export const sponsorRef=(sponsor:Invitation)=>[sponsor.id,sponsor.revision,sponsor.recipientVersion].join('@')
function sponsorIsCurrent(sponsor:Invitation,invitation:Value|undefined){
 return !!invitation&&sponsor.id===invitation.id&&sponsor.revision===invitation.revision&&sponsor.recipientId===invitation.recipientId&&sponsor.recipientVersion===invitation.recipientVersion
}
async function exactSponsor(env:Bindings,tx:Transaction,project:Row,invitation:Value){
 const params=[project.id,invitation.id,invitation.revision,invitation.recipientId,invitation.recipientVersion]
 const query=sponsorsSql+' AND p.id=? AND p.revision=? AND recipient.id=? AND recipient.version=?'
 need(await env.DB.prepare(query).bind(...params).first(),'Client invitation changed; request a new decision',409)
 tx.guard(`EXISTS(${query})`,...params)
}
async function reviewFor(env:Bindings,periodId:string):Promise<Row|undefined>{
 const row=await env.DB.prepare('SELECT id,revision,data FROM g_retainerOverageReviews WHERE period_id=?').bind(periodId).first<{id:string;revision:string;data:string}>()
 if(row)return {id:row.id,revision:row.revision,value:JSON.parse(row.data)}
}

// A current sponsor enables the review workflow. Once released, that period
// keeps requiring review even if the invitation expires, is revoked or is restored disconnected.
export async function needsOverageReview(env:Bindings,period:Row,tx?:Transaction){
 if(period.value.unit!=='hours')return false
 const sql=`EXISTS(SELECT 1 FROM g_retainerOverageReviews WHERE period_id=?)
 OR EXISTS(${sponsorsSql})`
 const params=[period.id,period.value.engagementId]
 const required=(await env.DB.prepare(`SELECT (${sql}) AS required`).bind(...params).first<{required:number}>())?.required===1
 if(!required)tx?.guard(`NOT (${sql})`,...params)
 return required
}

function periodWork(data:OverageInputs,period:Row){
 const family=new Set(data.retainerPeriods.filter(p=>p.value.rootId===period.value.rootId&&p.value.periodStart<=period.value.periodStart).map(p=>p.id))
 const pending:Row[]=[],unallocated:Row[]=[],late:Row[]=[]
 for(const row of data.time){
  const work=row.value
  if(!(work.durationSeconds>0))continue
  const matches=retainerCandidates(data,work)
  const source=matches.find(p=>family.has(p.id)&&(!work.retainerRootId||p.value.rootId===work.retainerRootId))
  if(!source)continue
  if(matches.length>1&&!work.retainerRootId)unallocated.push(row)
  if(work.status!=='approved')pending.push(row)
  else{
   const close=data.retainerCloses.find(c=>c.value.periodId===source.id)
   if(close&&!close.value.statement.sources.includes(row.id)&&!data.retainerAdjustments.some(r=>r.value.status==='approved'&&r.value.kind==='late'&&r.value.closeId===close.id&&r.value.sourceId===row.id))late.push(row)
  }
 }
 return {pending,unallocated,late}
}
function reviewBlocker(data:OverageInputs,period:Row,today:string,work=periodWork(data,period)){
 if(work.pending.length)return 'Pending time needs approval'
 if(work.unallocated.length)return 'Allocate ambiguous work to the correct retainer'
 if(work.late.length)return 'Post a late-work correction for the closed period'
 if(today<=period.value.periodEnd)return 'Wait until the period ends'
 if(data.retainerAdjustments.some(r=>(r.value.periodId===period.id||r.value.originPeriodId===period.id)&&
  (r.value.status==='prepared'||r.value.status==='approved'&&r.value.kind==='waiver')))return 'Review the period’s retainer corrections before billing'
 return null
}
async function scheduleHold(env:Bindings,period:Row,tx?:Transaction){
 const hold="EXISTS(SELECT 1 FROM g_retainerSchedules s, json_each(s.data,'$.heldPeriodIds') h WHERE json_extract(s.data,'$.rootId')=? AND h.value=?)"
 const args=[period.value.rootId,period.id]
 const held=(await env.DB.prepare(`SELECT (${hold}) AS held`).bind(...args).first<{held:number}>())?.held===1
 if(!held)tx?.guard(`NOT ${hold}`,...args)
 return held
}
async function reviewedLine(env:Bindings,tx:Transaction,period:Row,portableFingerprint=true){
 const data=await overageInputs(env,period.value.engagementId,tx)
 const blocker=reviewBlocker(data,period,workDate(Date.now(),tx.actor.timezone))
 need(!blocker,blocker??'',409)
 need(!await scheduleHold(env,period,tx),'The billing schedule holds this overage',409)
 return retainerOverage(env,tx,period,data,portableFingerprint)
}
function sameQuote(review:Row|undefined,line:Value,project:Row){
 const q=review?.value.quote
 return q?.fingerprint===line.retainerFingerprint&&q.clientId===project.value.clientId&&q.currency===project.value.currency&&
  q.durationSeconds===line.durationSeconds&&q.billRateMinor===line.billRateMinor&&q.amountMinor===line.amountMinor
}
function approved(review:Row){
 return review.value.approval?.by===review.value.invitation.recipientId&&review.value.approval?.fingerprint===review.value.quote.fingerprint
}

export async function overageForPacketApproval(env:Bindings,tx:Transaction,period:Row,project:Row,line:Value){
 if(!line.overageApproval){
  need(!await needsOverageReview(env,period,tx),'Prepare this overage from the retainer review queue',409)
  return retainerOverage(env,tx,period)
 }
 const current=await reviewedLine(env,tx,period,line.overageApproval.version===2)
 const review=await reviewFor(env,period.id)
 need(review&&review.id===line.overageApproval.id&&review.revision===line.overageApproval.revision&&approved(review)&&sameQuote(review,current,project),'Current client overage approval is required',409)
 tx.observe('retainerOverageReviews',review)
 tx.observe('clients',await activeClient(env,project.value.clientId))
 await exactSponsor(env,tx,project,review.value.invitation)
 return current
}

export async function retainerReviewCommand(env:Bindings,a:Actor,tx:Transaction,action:string,input:Value){
 if(!['retainer:request-overage','retainer:approve-overage','retainer:draft-overage','retainer:assign-blocker'].includes(action))return null
 const clientDecision=action==='retainer:approve-overage'
 need(a.session.kind==='native'&&(clientDecision?!!a.clientPortal:finance(a)&&!a.scheduled),'Native finance or the invited client must make this decision',403)
 if(action==='retainer:assign-blocker')need(a.role==='owner','Only the native owner assigns operational cases',403)
 const periodId=text(input.id,'Retainer period')
 const review=await reviewFor(env,periodId)
 if(clientDecision){
  const invitation={...a.clientPortal!,recipientId:a.session.operator.id,recipientVersion:a.session.operator.version}
  need(review&&review.value.engagementId===input.engagementId&&sponsorIsCurrent(invitation,review.value.invitation),'This overage review is outside your invitation',403)
 }
 const period=await get(env,'retainerPeriods',periodId)
 const project=await get(env,'engagements',period.value.engagementId)
 need(project.id===input.engagementId&&project.value.type!=='internal'&&period.value.unit==='hours','Choose an hourly period for this client project',403)
 need(period.revision===input.revision,'Retainer period changed; reload',409)
 tx.observe('retainerPeriods',period);tx.observe('engagements',project)
 if(action==='retainer:assign-blocker')return assignRetainerBlocker(env,a,tx,period,input)
 const client=await activeClient(env,project.value.clientId)
 tx.observe('clients',client)
 const reserved=await env.DB.prepare("SELECT packet_id FROM g_billing_sources WHERE kind='retainerPeriods' AND source_id=?").bind(period.id).first<{packet_id:string}>()
 if(reserved&&action==='retainer:draft-overage'){
  const packet=await get(env,'packets',reserved.packet_id)
  need(review&&review.revision===input.reviewRevision&&packet.value.lines.some((line:Value)=>line.kind==='retainerPeriods'&&line.sourceId===period.id&&line.overageApproval?.id===review.id&&line.overageApproval?.revision===review.revision)&&packet.value.engagementId===project.id,'This period already has a billing packet',409)
  tx.observe('retainerOverageReviews',review)
  tx.observe('packets',packet)
  tx.guard("EXISTS(SELECT 1 FROM g_billing_sources WHERE kind='retainerPeriods' AND source_id=? AND source_revision=? AND packet_id=?)",period.id,period.revision,packet.id)
  return packet
 }
 need(!reserved,'This period already has a billing packet',409)
 tx.guard("NOT EXISTS(SELECT 1 FROM g_billing_sources WHERE kind='retainerPeriods' AND source_id=?)",period.id)
 const line=await reviewedLine(env,tx,period)
 need(line.currency===project.value.currency,'Overage currency differs from the project',409)
 need((review?.revision??'')===(input.reviewRevision??''),'Overage review changed; reload',409)
 if(action==='retainer:request-overage'){
  need(input.fingerprint===line.retainerFingerprint,'Overage changed; review the exact amount again',409)
  const sponsor=(await sponsors(env,project)).find(g=>sponsorRef(g)===input.invitationRef)
  need(sponsor,'Select a current project sponsor with review permission',409)
  await exactSponsor(env,tx,project,sponsor)
  const {id,revision,recipientId,recipientVersion}=sponsor
  const quote={clientId:client.id,description:line.description,durationSeconds:line.durationSeconds,billRateMinor:line.billRateMinor,amountMinor:line.amountMinor,currency:line.currency,fingerprint:line.retainerFingerprint}
  return tx.record('retainerOverageReviews',{engagementId:project.id,periodId:period.id,invitation:{id,revision,recipientId,recipientVersion},quote,requestedBy:a.session.operator.id,requestedAt:Date.now(),approval:null},review)
 }
 need(review&&sameQuote(review,line,project),'Overage changed; request a new client decision',409)
 await exactSponsor(env,tx,project,review.value.invitation)
 if(clientDecision){
  if(approved(review)){tx.observe('retainerOverageReviews',review);return review}
  return tx.record('retainerOverageReviews',{...review.value,approval:{by:a.session.operator.id,at:Date.now(),fingerprint:line.retainerFingerprint}},review)
 }
 need(approved(review),'Current client overage approval is required',409)
 tx.observe('retainerOverageReviews',review)
 return billingDraft(tx,project,[project.id],line.description,[{...line,engagementId:project.id,projectName:project.value.name,overageApproval:{id:review.id,revision:review.revision,version:2}}])
}

export async function retainerReviewQueue(env:Bindings,a:Actor,project:Row){
 need(finance(a)&&a.session.kind==='native','Native finance authority required',403)
 await fence(env,a)
 const data=await overageInputs(env,project.id)
 const periods=data.retainerPeriods.filter(p=>p.value.unit==='hours')
 if(!periods.length)return []
 const [contacts,cases,reviews,packets]=await Promise.all([sponsors(env,project),all(env,'operationalCases'),all(env,'retainerOverageReviews'),all(env,'packets')])
 const balances=retainerStatements(data),today=workDate(Date.now(),a.timezone)
 const queue=await Promise.all(periods.map(async period=>{
  const statement=balances.find(b=>b.periodId===period.id)!
  const review=reviews.find(r=>r.value.periodId===period.id)
  const work=periodWork(data,period)
  const exception=cases.find(c=>c.value.source.kind==='retainerPeriods'&&c.value.source.id===period.id&&c.value.status!=='closed')
  if(!review&&!exception&&!work.unallocated.length&&!work.late.length&&!(statement.overage>0)&&!(statement.projectedRemaining<0))return null
  let blocker=reviewBlocker(data,period,today,work),line:Value|undefined
  if(!blocker&&await scheduleHold(env,period))blocker='The billing schedule holds this overage'
  if(!blocker)try{line=overageLine(data,period,true).line}catch(error){if(!(error instanceof Fault))throw error;blocker=error.message}
  const packet=packets.find(p=>p.value.status!=='cancelled'&&p.value.lines.some((l:Value)=>l.kind==='retainerPeriods'&&l.sourceId===period.id))
  const current=!!line&&sameQuote(review,line,project)&&contacts.some(g=>sponsorIsCurrent(g,review?.value.invitation))
  const status=blocker??(current?(approved(review!)?'Ready to prepare invoice draft':'Awaiting client overage approval'):review?'Client review is stale. Request a new decision.':contacts.length?'Request client overage approval':'Invite a project sponsor with review permission')
  return {period,pending:work.pending,statement,line,review,packet,exception,contacts,current,status,required:await needsOverageReview(env,period)}
 }))
 await fence(env,a)
 return queue.filter(row=>row!==null)
}

export async function clientOverageReviews(env:Bindings,a:Actor,project:Row,data:OverageInputs){
 const invitation=a.clientPortal
 if(!invitation)return []
 const recipient={...invitation,recipientId:a.session.operator.id,recipientVersion:a.session.operator.version}
 const reviews=(await all(env,'retainerOverageReviews')).filter(r=>r.value.engagementId===project.id&&r.value.quote.clientId===project.value.clientId&&sponsorIsCurrent(recipient,r.value.invitation))
 const today=workDate(Date.now(),a.timezone)
 return Promise.all(reviews.map(async review=>{
  const period=data.retainerPeriods.find(p=>p.id===review.value.periodId)!
  let current=false
  if(!reviewBlocker(data,period,today)&&!await scheduleHold(env,period)){
   try{current=sameQuote(review,overageLine(data,period,true).line,project)}catch(error){if(!(error instanceof Fault))throw error}
  }
  const {description,durationSeconds,billRateMinor,amountMinor,currency}=review.value.quote
  return {id:period.id,revision:period.revision,reviewRevision:review.revision,description,durationSeconds,billRateMinor,amountMinor,currency,status:!current?'stale':approved(review)?'approved':'awaiting-approval'}
 }))
}
