import { canonicalJson, sha256 } from '../modules/import-kit/src/d1/index'
import { type Row, type Value, sum } from './model'
import { escape as e } from './ui-forms'
import { money, nameOf } from './ui-format'

// The previous exporter used the packet header on every row. Establish direction
// from the approved line projects, never from preparation time or record order.
function allocation(v:Value, packets:Map<string,Row>) {
 const lines=new Map<string,Value>(v.lines.map((l:Value)=>[l.id,l]))
 let matchesHeader=true, matchesLines=true
 for(const source of v.sources){
  if(source.kind!=='packets')continue
  const packet=packets.get(source.id), p=packet?.value
  if(!p||p.status!=='approved'||packet.revision!==source.revision||!Array.isArray(p.lines)||!p.lines.length)return 'unknown'
  const projects=p.engagementIds??[p.engagementId]
  if(!Array.isArray(projects)||!projects.includes(p.engagementId))return 'unknown'
  for(const [index,item] of p.lines.entries()){
   const line=lines.get(`packets:${source.id}:${index}`)
   const project=item.engagementId??(projects.length===1?p.engagementId:null)
   if(!line||!project||!projects.includes(project)||line.category!=='revenue-input'||
    line.sourceKind!=='packets'||line.sourceId!==source.id||line.sourceRevision!==source.revision||
    line.currency!==p.currency||item.currency!==p.currency||line.amountMinor!==item.amountMinor||
    !item.kind||!item.sourceId||!item.sourceRevision||!line.details||
    line.details.kind!==item.kind||line.details.sourceId!==item.sourceId||line.details.sourceRevision!==item.sourceRevision||
    line.details.correctsPacketId!==(p.correctsPacketId??null))return 'unknown'
   matchesHeader &&= line.engagementId===p.engagementId
   matchesLines &&= line.engagementId===project
   lines.delete(line.id)
  }
 }
 if([...lines.values()].some(l=>l.sourceKind==='packets'))return 'unknown'
 return matchesLines?'aligned':matchesHeader?'original':'unknown'
}

// Within this installation, exact packet revisions bind the client and project
// scope. Ignore only packet attribution and selection order. Keep every other
// line field, including the work revision, currency, signed amount and parent.
function coverage(v:Value) {
 const sources=v.sources.map(canonicalJson).sort()
 const lines=v.lines.map((l:Value)=>canonicalJson(l.sourceKind==='packets'?{...l,engagementId:null}:l)).sort()
 return sha256(canonicalJson([v.purpose,v.recipient,sources,lines]))
}

const link=(r:Row)=>`<a href="#handoff-${e(r.id)}">${e(r.id)}</a>`
const packetKey=(s:Value)=>canonicalJson([s.id,s.revision])

function evidence(row:Row,engagements:Row[],byPacket:Map<string,Row[][]>) {
 const v=row.value
 if(v.purpose==='reimbursement')return ''
 const projects=new Map<string,{id:string,currency:string,amounts:number[]}>()
 for(const l of v.lines){
  if(l.category!=='revenue-input')continue
  const key=canonicalJson([l.engagementId,l.currency])
  const group=projects.get(key)??{id:l.engagementId,currency:l.currency,amounts:[] as number[]}
  group.amounts.push(l.amountMinor)
  projects.set(key,group)
 }
 const split=[...projects.values()].map(({id,currency,amounts})=>
  `<li><strong>${e(currency)} ${money(sum(amounts),currency)}</strong> · ${e(nameOf(engagements,id,id))}</li>`).join('')
 const adjustments=new Map<string,Value>(v.lines.filter((l:Value)=>l.details?.correctsPacketId).map((l:Value)=>[l.sourceId,l]))
 let shared=0
 const sources=v.sources.map((s:Value)=>{
  const packet=s.kind==='packets', adjustment=packet&&adjustments.get(s.id)
  const kind=packet?(adjustment?'Packet adjustment':'Billing packet'):s.kind
  const groups=packet?byPacket.get(packetKey(s))??[]:[]
  const own=groups.find(files=>files.includes(row))
  const peers=own?groups.filter(files=>files!==own).flat():[]
  if(peers.length)shared++
  const amount=adjustment&&peers.length?` · ${e(adjustment.currency)} ${adjustment.amountMinor>0?'+':''}${money(adjustment.amountMinor,adjustment.currency)}`:''
  const overlap=peers.length?`<br>Also in · ${peers.map(link).join(', ')}`:''
  return `<li>${e(kind)}${amount} · ${e(s.id)}<br>Revision ${e(s.revision)}${overlap}</li>`
 }).join('')
 return (split?`<div>Billing preparation by project<ul class="g-lines">${split}</ul></div>`:'')+
  (shared?`<p><strong>${shared} packet revision${shared===1?' also appears':'s also appear'} in other handoffs.</strong> Check your books to avoid importing the same work twice.</p>`:'')+
  `<details><summary>Compare approved sources (${v.sources.length})${shared?' and handoff IDs':''}</summary><ul class="g-lines">${sources}</ul></details>`
}

export function handoffHeading(r:Row) {
 return `<h3>${e(r.value.recipient)} · ${e(r.value.purpose)}<span>Handoff ID ${e(r.id)}</span></h3>`
}

export function handoffDownloads(rows:Row[],packets:Row[],engagements:Row[]=[]) {
 const approved=new Map(packets.map(p=>[p.id,p]))
 const groups=new Map<string,Row[]>()
 const guidance=new Map<string,{tone:'original'|'corrected'|'compare',message:string}>()
 for(const row of rows){
  const v=row.value
  // Reimbursement successors are signed changes, never replacement files.
  if(v.purpose==='reimbursement')continue
  const key=coverage(v), group=groups.get(key)??[]
  group.push(row)
  groups.set(key,group)
 }
 const byPacket=new Map<string,Row[][]>()
 const recovery='Already imported the original? Match its ID and correct the project split on the existing entries in your books. Do not import both files.'
 for(const group of groups.values()){
  const aligned:Row[]=[], originals:Row[]=[]
  for(const row of group){
   const status=allocation(row.value,approved)
   if(status==='unknown'||sha256(row.value.artifact)!==row.value.artifactHash){
    guidance.set(row.id,{tone:'compare',message:'Check with finance before importing. Gauge could not verify this file against the approved inputs.'})
   }else if(status==='original')originals.push(row)
   else aligned.push(row)
  }
  // Index only verified files visible here. Within each exact selection the
  // existing replacement or copy instructions already account for every file.
  const verified=[...aligned,...originals]
  for(const source of verified[0]?.value.sources??[]){
   if(source.kind!=='packets')continue
   const key=packetKey(source), selections=byPacket.get(key)??[]
   selections.push(verified)
   byPacket.set(key,selections)
  }
  for(const row of originals){
   const next=aligned.length?`Use the corrected CSV for ${aligned.map(link).join(' or ')}.`:'Ask finance to prepare the same approved sources again in Billing.'
   guidance.set(row.id,{tone:'original',message:`<strong>Original · Do not import</strong>This file groups work under the packet’s main project. ${next} ${recovery}`})
  }
  for(const row of aligned){
   if(originals.length){
    guidance.set(row.id,{tone:'corrected',message:`<strong>Replacement · Corrected projects</strong>Same approved inputs and amounts as ${originals.map(link).join(', ')}. Import only one corrected file. ${recovery}`})
   }else if(aligned.length>1){
    const copies=aligned.filter(r=>r!==row).map(link)
    guidance.set(row.id,{tone:'compare',message:`<strong>Same approved inputs</strong>Also in ${copies.join(', ')}. Check the handoff ID in your records and import only once.`})
   }
  }
 }
 return (r:Row)=>{
  const advice=guidance.get(r.id)
  const label=advice?.tone==='corrected'?'Download corrected CSV':advice?.tone==='original'?'Download original CSV for reference':'Download prepared inputs CSV'
  return (advice?`<p class="g-handoff-advice ${advice.tone}">${advice.message}</p>`:'')+evidence(r,engagements,byPacket)+
   `<div class="g-actions"><a class="g-btn g-btn--${advice?.tone==='corrected'?'primary':'secondary'}" href="/api/gauge/handoffs/${e(r.id)}">${label}<span class="g-hide"> · ${e(r.value.recipient)} · ${e(r.id)}</span></a></div>`
 }
}
