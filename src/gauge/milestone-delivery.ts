import type { Bindings } from '../auth.server'
import { JpegEmbedder } from 'pdf-lib'
import { type Value, type Row, decode, integer, need, text, date, uuid, workDate } from './model'
import { type Actor, type Transaction, access, authority, get, finance } from './store'

export type PortalDeliveryReview={milestoneId:string;reviewId:string;deliveryId:string;name:string;date:string;href:string}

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

export function portalDeliveryReviews(env:Bindings,a:Actor,engagementId:string,noticesOnly=false) {
 const portal=authority(a)
 const reviewFilter=noticesOnly?`c.portal_invitation_id=p.id
  AND NOT EXISTS(SELECT 1 FROM json_each(m.data,'$.delivery.decisions') d
   WHERE json_extract(d.value,'$.deliveryId')=c.delivery_id)`:'(c.portal_invitation_id IS NULL OR c.portal_invitation_id=p.id)'
 return env.DB.prepare(`SELECT m.id AS milestoneId,c.review_id AS reviewId,c.delivery_id AS deliveryId,
  json_extract(r.value,'$.name') AS name,json_extract(r.value,'$.date') AS date,
  '/app/client-milestones/'||m.id||'/'||c.review_id||CASE WHEN c.portal_invitation_id IS NOT NULL THEN '?portal=1' ELSE '' END AS href
  FROM g_milestone_review_authority c
  JOIN g_milestones m ON m.id=c.milestone_id
  JOIN oa_operators owner ON owner.id=c.owner_id
  JOIN g_client_portal_authority p ON p.id=? AND p.recipient_id=c.recipient_id
   AND p.engagement_id=json_extract(m.data,'$.engagementId')
  JOIN json_each(m.data,'$.delivery.clientReviews') r ON json_extract(r.value,'$.id')=c.review_id
  WHERE ${reviewFilter} AND c.contact=p.contact AND p.engagement_id=?
  AND c.delivery_id=json_extract(m.data,'$.delivery.currentDeliveryId')
  AND c.delivery_id=json_extract(r.value,'$.deliveryId')
  AND c.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER)
  AND owner.status='active' AND owner.role='owner'
  AND p.client_role='sponsor' AND p.review_enabled=1
  AND (${portal.sql})
  ORDER BY ${noticesOnly?"json_extract(r.value,'$.releasedAt') DESC,c.review_id":'r.key'}`)
  .bind(a.clientPortal!.id,engagementId,...portal.params)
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

type ProofImage = {id:string;number:number;name:string;mediaType:'image/png'|'image/jpeg';at:number;by:string}
type ProofRegion = {x:number;y:number;width:number;height:number}
type ProofAnnotation = {id:string;imageId:string;region:ProofRegion;note:string;at:number;by:string}
type ProofRelease = {imageId:string;clientId:string;reason:string;at:number;by:string}
type ProofValue = {engagementId:string;images:ProofImage[];annotations:ProofAnnotation[];release:ProofRelease|null}
type ProofRow = Omit<Row,'value'>&{value:ProofValue}
type ProofSource = {milestone:Row;project:Row}

export const proofImageLimit=512*1024
export const proofActions=['proof:upload','proof:annotate','proof:release']
export const proofMember=(a:Actor,project:Row)=>a.session.kind==='native'&&!a.appKey&&(
 finance(a)||['lead','staff'].includes(a.role)&&(a.role==='lead'&&project.value.leadId===a.personId||project.value.members?.includes(a.personId)))
export const proofPublisher=(a:Actor,project:Row)=>a.role==='owner'||a.role==='lead'&&project.value.leadId===a.personId

export async function proofSource(env:Bindings,a:Actor,action:string,input:Value):Promise<ProofSource|null>{
 if(!proofActions.includes(action))return null
 const project=await get(env,'engagements',text(input.engagementId,'Project'))
 need(proofMember(a,project),'Project membership required',403)
 const milestone=await get(env,'milestones',text(input.milestoneId,'Milestone'))
 need(milestone.value.engagementId===project.id,'Milestone is outside this project',403)
 if(action==='proof:release')need(proofPublisher(a,project),'Only the owner or assigned project lead releases a revision',403)
 return {milestone,project}
}

export async function proofRows(env:Bindings,engagementId:string):Promise<ProofRow[]>{
 const rows=await env.DB.prepare("SELECT id,revision,data FROM g_deliverableProofs WHERE json_extract(data,'$.engagementId')=?").bind(engagementId).all<{id:string;revision:string;data:string}>()
 return rows.results.map(row=>decode(row) as ProofRow)
}

export function releasedProof(row:ProofRow,project:Row){
 const release=row.value.release
 return release&&release.clientId===project.value.clientId?row.value.images.find(image=>image.id===release.imageId):undefined
}

async function proofMediaType(bytes:Uint8Array):Promise<ProofImage['mediaType']|null>{
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
 const pngSignature=[137,80,78,71,13,10,26,10]
 if(bytes.length>=45&&pngSignature.every((byte,index)=>bytes[index]===byte)&&
  view.getUint32(8)===13&&view.getUint32(12)===0x49484452&& // IHDR
  view.getUint32(16)>0&&view.getUint32(20)>0&&
  view.getUint32(bytes.length-12)===0&&view.getUint32(bytes.length-8)===0x49454e44) return 'image/png' // IEND
 if(bytes.length<4||view.getUint16(0)!==0xffd8||view.getUint16(bytes.length-2)!==0xffd9)return null
 try{
  const jpeg=await JpegEmbedder.for(bytes)
  return jpeg.width>0&&jpeg.height>0?'image/jpeg':null
 }catch{return null}
}

export async function proofCommand(tx:Transaction,{milestone,project}:ProofSource,action:string,input:Value){
 const {env,actor:a}=tx
 need(project.revision===input.projectRevision,'Project changed; reload before saving',409)
 need(milestone.revision===input.milestoneRevision,'Milestone changed; reload before saving',409)
 tx.observe('milestones',milestone)
 tx.observe('engagements',project)
 const saved=await env.DB.prepare('SELECT id,revision,data FROM g_deliverableProofs WHERE id=?').bind(milestone.id).first<{id:string;revision:string;data:string}>()
 const previous=saved?decode(saved) as ProofRow:undefined
 need((previous?.revision??null)===(input.revision||null),'Proof changed; reload before saving',409)
 const proof:ProofValue=previous?structuredClone(previous.value):{engagementId:project.id,images:[],annotations:[],release:null}
 const attribution={at:Date.now(),by:a.session.operator.id}
 if(action==='proof:upload'){
  need(proof.images.length<30,'At most 30 image revisions per milestone',409)
  const file=input.file
  need(file instanceof File&&file.size>0,'Choose an image')
  need(file.size<=proofImageLimit,'Use an image up to 512 KiB',413)
  const bytes=new Uint8Array(await file.arrayBuffer())
  const mediaType=await proofMediaType(bytes)
  need(mediaType,'Upload a PNG or JPEG image')
  const image:ProofImage={id:uuid(),number:proof.images.length+1,name:text(file.name,'Filename',200),mediaType,...attribution}
  proof.images.push(image)
  const row=await tx.record('deliverableProofs',proof,previous,milestone.id,action)
  tx.sql('INSERT INTO g_deliverable_proof_images(id,proof_id,bytes) VALUES(?,?,?)',image.id,row.id,bytes)
  return row
 }
 const image=proof.images.find(image=>image.id===input.imageId)
 need(image,'Image revision not found on this milestone',404)
 if(action==='proof:annotate'){
  need(proof.annotations.length<100,'At most 100 annotations per milestone',409)
  const region={x:integer(input.x,'Left (%)',0,99),y:integer(input.y,'Top (%)',0,99),width:integer(input.width,'Width (%)',1,100),height:integer(input.height,'Height (%)',1,100)}
  need(region.x+region.width<=100&&region.y+region.height<=100,'The annotation region must fit inside the image')
  proof.annotations.push({id:uuid(),imageId:image.id,region,note:text(input.note,'Annotation',1000),...attribution})
 }else{
  need(project.value.clientId,'Only client projects can release images',409)
  proof.release={imageId:image.id,clientId:project.value.clientId,reason:text(input.reason,'Release reason'),...attribution}
 }
 return tx.record('deliverableProofs',proof,previous,milestone.id,action)
}
