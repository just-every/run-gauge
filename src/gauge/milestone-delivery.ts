import type { Bindings } from '../auth.server'
import { type Value, type Row, need, text, date, uuid, workDate } from './model'
import { type Actor, type Transaction, access, authority, get, finance } from './store'

const deliveryReviewHref=(milestoneId:string,reviewId:string,portal:boolean)=>`/app/client-milestones/${milestoneId}/${reviewId}${portal?'?portal=1':''}`

export async function observeDeliveryNoticeInvitation(env:Bindings,tx:Transaction,engagementId:string,recipientId:string,contact:string) {
 const currentInvitation=`SELECT p.id,p.revision FROM g_client_portal_authority p
  JOIN g_engagements project ON project.id=p.engagement_id
  JOIN oa_operators owner ON owner.id=p.owner_id
  WHERE p.engagement_id=? AND p.recipient_id=? AND p.contact=?
  AND p.client_id=json_extract(project.data,'$.clientId')
  AND p.client_role='sponsor' AND p.review_enabled=1
  AND p.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER)
  AND owner.status='active' AND owner.role='owner' AND owner.version=p.owner_version`
 const params=[engagementId,recipientId,contact]
 const invitation=await env.DB.prepare(currentInvitation).bind(...params).first<{id:string;revision:string}>()
 need(invitation,'Choose a current project sponsor permitted to review deliveries',409)
 tx.guard(`EXISTS(${currentInvitation} AND p.id=? AND p.revision=?)`,...params,invitation.id,invitation.revision)
 return invitation.id
}

export async function portalDeliveryReviews(env:Bindings,a:Actor,engagementId:string,noticesOnly=false) {
 const portal=authority(a)
 const invitation=noticesOnly?'c.portal_invitation_id=?':'(c.portal_invitation_id IS NULL OR c.portal_invitation_id=?)'
 const {results}=await env.DB.prepare(`SELECT m.id AS milestoneId,c.review_id AS reviewId,c.delivery_id AS deliveryId,
  json_extract(r.value,'$.name') AS name,json_extract(r.value,'$.date') AS date,
  c.portal_invitation_id IS NOT NULL AS notified,
  NOT EXISTS(SELECT 1 FROM json_each(m.data,'$.delivery.decisions') d
   WHERE json_extract(d.value,'$.deliveryId')=c.delivery_id) AS pending
  FROM g_milestone_review_authority c
  JOIN g_milestones m ON m.id=c.milestone_id
  JOIN oa_operators owner ON owner.id=c.owner_id
  JOIN json_each(m.data,'$.delivery.clientReviews') r ON json_extract(r.value,'$.id')=c.review_id
  WHERE ${invitation} AND c.recipient_id=? AND c.contact=lower(?)
  AND json_extract(m.data,'$.engagementId')=?
  AND c.delivery_id=json_extract(m.data,'$.delivery.currentDeliveryId')
  AND c.delivery_id=json_extract(r.value,'$.deliveryId')
  AND c.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER)
  AND owner.status='active' AND owner.role='owner'
  AND EXISTS(SELECT 1 FROM g_client_portal_authority p WHERE p.id=?
   AND p.client_role='sponsor' AND p.review_enabled=1)
  AND (${portal.sql})
  ORDER BY json_extract(r.value,'$.releasedAt') DESC,c.review_id`)
  .bind(a.clientPortal!.id,a.session.operator.id,a.session.operator.email,engagementId,a.clientPortal!.id,...portal.params)
  .all<{milestoneId:string;reviewId:string;deliveryId:string;name:string;date:string;pending:number;notified:number}>()
 return results.map(({pending,notified,...notice})=>({...notice,pending:!!pending,href:deliveryReviewHref(notice.milestoneId,notice.reviewId,!!notified)}))
}

export function acceptedDelivery(value:Value) {
 const d=value.delivery, latest=d?.deliveries?.at(-1), decision=d?.decisions?.at(-1)
 return !!latest && d.currentDeliveryId===latest.id && decision?.deliveryId===latest.id && decision.outcome==='accepted'
}
export function authorizedDelivery(value:Value) {
 return acceptedDelivery(value) && value.delivery.authorization?.deliveryId===value.delivery.currentDeliveryId
}
export async function milestoneDeliveryCommand(env:Bindings,a:Actor,tx:Transaction,action:string,input:Value):Promise<Row|null> {
 if(!['milestone:health','milestone:issue','milestone:dependency','milestone:deliver','milestone:decision','milestone:authorize','milestone:respond'].includes(action))return null
 const row=await get(env,'milestones',text(input.id,'Milestone'))
 need(row.revision===input.revision,'Milestone changed; reload before saving',409)
 const direct=action==='milestone:respond'
 need(!direct||(a.role==='client'&&a.clientMilestone?.id===row.id),'Use the invited client delivery review door',403)
 const engagement=direct?await get(env,'engagements',row.value.engagementId):await access(env,a,row.value.engagementId,true);tx.observe('engagements',engagement)
 // A packet reserves an exact source revision; delivery edits cannot silently rewrite it.
 tx.guard("NOT EXISTS(SELECT 1 FROM g_billing_sources WHERE kind='milestones' AND source_id=?)",row.id)
 need(!await env.DB.prepare("SELECT 1 FROM g_billing_sources WHERE kind='milestones' AND source_id=?").bind(row.id).first(),'Milestone is reserved for billing; cancel the draft or use a linked billing correction',409)
 const d:Value=structuredClone(row.value.delivery??{health:'unknown',issues:[],dependencies:[],deliveries:[],decisions:[],currentDeliveryId:null})
 const at=Date.now(),recordedBy=a.session.operator.id,recordedByName=a.session.operator.displayName
 if(action==='milestone:health') {
  need(['healthy','at-risk','blocked'].includes(input.health),'Choose healthy, at-risk or blocked')
  d.health=input.health;d.healthReason=text(input.reason,'Health reason');d.currentDeliveryId=null
 }
 if(action==='milestone:issue'||action==='milestone:dependency') {
  const isIssue=action==='milestone:issue',items:Value[]=isIssue?d.issues:d.dependencies
  need(items.length<100||input.itemId,'At most 100 items per milestone')
  const old=input.itemId?items.find(item=>item.id===input.itemId):undefined
  need(!input.itemId||old,'Item not found',404)
  const item:Value={id:old?.id??uuid(),name:text(input.name,isIssue?'Issue':'Client dependency',200),status:input.status,updatedAt:at,recordedBy}
  if(isIssue){
   need(['open','resolved'].includes(item.status),'Choose open or resolved')
   const owner=await get(env,'people',text(input.ownerId,'Risk owner'));tx.observe('people',owner)
   item.ownerId=owner.id;item.mitigation=text(input.mitigation,'Mitigation');item.reason=text(input.reason,'Issue update reason')
  }else{
   need(['pending','received'].includes(item.status),'Choose pending or received')
   item.contact=text(input.contact,'Named client contact',200);item.due=date(input.due);item.reason=text(input.reason,'Dependency update reason')
  }
  if(old)items[items.indexOf(old)]=item;else items.push(item)
  d.currentDeliveryId=null
 }
 if(action==='milestone:deliver') {
  need(d.deliveries.length<100,'At most 100 deliveries per milestone')
  const deliveredOn=date(input.date),latest=d.deliveries.at(-1)
  need(!latest||deliveredOn>=latest.date,'Delivery date precedes the previous delivery')
  const delivery={id:uuid(),date:deliveredOn,reason:text(input.reason,'Delivered work'),recordedBy,recordedByName,at,snapshot:{name:row.value.name,amountMinor:row.value.amountMinor,currency:row.value.currency,health:d.health,issues:structuredClone(d.issues),dependencies:structuredClone(d.dependencies)}}
  d.deliveries.push(delivery);d.currentDeliveryId=delivery.id
 }
 if(action==='milestone:authorize') {
  need(finance(a),'Finance access required',403)
  need(row.value.status==='approved'&&acceptedDelivery(row.value),'Approve commercial terms and record current client acceptance first',409)
  const decision=d.decisions.at(-1),self=decision.recordedBy===recordedBy
  need(!self||a.role==='owner','The recorder cannot also authorize billing; another finance person must approve',403)
  need(d.authorization?.deliveryId!==d.currentDeliveryId,'Current delivery already authorized',409)
  d.authorization={deliveryId:d.currentDeliveryId,approvedBy:recordedBy,approvedByName:recordedByName,at,notice:self?'One-person approval by owner':'Independent finance approval'}
 }
 if(action==='milestone:decision'||direct) {
  const delivery=d.deliveries.at(-1)
  need(delivery&&d.currentDeliveryId===delivery.id,'Deliver the current work before recording a client decision',409)
  need(input.deliveryId===delivery.id,'Delivered work changed; reload the exact delivery',409)
  need(!d.decisions.some((decision:Value)=>decision.deliveryId===delivery.id),'This delivery already has a decision; record a new delivery',409)
  need(['accepted','rejected'].includes(input.outcome),'Choose accepted or rejected')
  const on=direct?workDate(at,a.timezone):date(input.date);need(on>=delivery.date,'Decision date precedes delivery')
  let issueId:string|undefined
  if(input.outcome==='rejected'){
   need(d.issues.length<100,'At most 100 issues per milestone')
   issueId=uuid();d.issues.push({id:issueId,name:'Client rejected delivered milestone',status:'open',ownerId:engagement.value.leadId,mitigation:'Resolve the recorded rejection before the next delivery',reason:text(input.reason,'Client decision reason'),deliveryId:delivery.id,updatedAt:at,recordedBy})
  }
  d.decisions.push({...(issueId?{issueId}:{}),deliveryId:delivery.id,outcome:input.outcome,contact:direct?a.session.operator.email:text(input.contact,'Named client contact',200),date:on,reason:text(input.reason,'Client decision reason'),recordedBy,recordedByName,at,...(direct?{confirmedByClient:true,reviewId:a.clientMilestone!.reviewId}:{}),notice:direct?`Confirmed by client ${recordedByName} (${a.session.operator.email})`:`recorded by ${recordedByName}, not confirmed by the client`})
 }
 return tx.record('milestones',{...row.value,delivery:d},row,undefined,action)
}
