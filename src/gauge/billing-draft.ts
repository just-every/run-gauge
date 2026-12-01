import { type Row, type Value, sum } from './model'
import type { Transaction } from './store'

export async function billingDraft(tx:Transaction,project:Row,engagementIds:string[],title:string,lines:Value[]){
 const packet=await tx.record('packets',{engagementId:project.id,engagementIds,clientId:project.value.clientId,title,status:'draft',currency:project.value.currency,lines,totalMinor:sum(lines.map(l=>l.amountMinor)),createdAt:Date.now(),createdBy:tx.actor.session.operator.id})
 for(const line of lines)tx.sql('INSERT INTO g_billing_sources(kind,source_id,packet_id,source_revision) VALUES(?,?,?,?)',line.kind,line.sourceId,packet.id,line.sourceRevision)
 return packet
}
