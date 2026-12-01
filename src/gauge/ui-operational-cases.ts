import type { Actor } from './store'
import type { Value, Row } from './model'
import type { Report } from './ui-describe'
import { form,input as i,select as s,choices as c,area,escape as e,check } from './ui-forms'
import { nameOf,when,chip } from './ui-format'
import { isInvoiceCase } from './operational-cases'
const invoiceLink=(evidence:Value)=>`<a href="/app/billing#invoice-${e(evidence.invoiceId)}">Invoice ${e(evidence.invoiceNumber)}</a>`
export function casesSection(a:Actor,report:Report,options:Value){
 if(a.role!=='owner')return ''
 const d=report.data,people=d.people.filter(p=>!p.value.privacyErased&&!d.privacyExits.some(x=>x.value.personId===p.id)),sources:Row[]=[]
 for(const kind of ['opportunities','engagements','milestones','resourceRequests','budgetAlerts','packets'] as const)for(const r of d[kind])sources.push({id:`${kind}:${r.id}@${r.revision}`,revision:'',value:{name:kind==='packets'?`Billing packet: ${r.value.title} (${r.value.status})`:`${kind}: ${r.value.name??r.value.title??r.id}`}})
 const due=new Date(Date.now()+86400000).toISOString(),responsible=(selected?:unknown)=>s('ownerId','Responsible person',people,selected,'Owner (default)'),fields=(r:Row)=>responsible(r.value.ownerId)+area('nextAction','Next action',r.value.nextAction)+i('dueAt','Due time (ISO with UTC offset)',new Date(r.value.dueAt).toISOString())+i('reason','Decision reason')
 let html='<section id="operational-cases"><h2>Owned operational cases</h2><p class="g-note">For a billing case awaiting an invoice, choose Billing-exception and its approved packet. Other cases use verified client acceptance and a changed native forecast.</p>'
 html+=form('case:open','Open operational case',c('type','Case type',['scope-risk','blocked-input','staffing-gap','billing-exception','client-decision'])+i('title','Case title')+s('sourceRef','Exact current source',sources)+responsible()+area('nextAction','Next action')+i('dueAt','Due time (ISO with UTC offset)',due)+i('reason','Opening reason'),undefined,'Open case')
 for(const r of d.operationalCases){const v=r.value,events=d.caseEvents.filter(x=>x.value.caseId===r.id),billing=isInvoiceCase(v)
  const packet=billing?d.packets.find(p=>p.id===v.source.id):undefined
  html+=`<section class="g-card" id="case-${e(r.id)}"><h3>${e(v.title)} ${chip(v.status)}</h3><p>${e(v.ownerId?nameOf(d.people,v.ownerId):'Owner')} · due ${e(when(v.dueAt,a.timezone))}</p><p>${e(v.nextAction)}</p>${packet?`<p class="g-note">Billing packet: ${e(packet.value.title)}</p>`:''}<p class="g-note">Reply: ${e(v.replyState)}${v.snoozeUntil?` · snoozed until ${e(when(v.snoozeUntil,a.timezone))}`:''}</p><details><summary>Case history (${events.length})</summary><ol>${events.map(x=>`<li>${e(x.value.type)} · ${e(when(x.value.at,a.timezone))}: ${e(x.value.reason)}${x.value.quotedReply?`<blockquote>${e(x.value.quotedReply)}</blockquote>`:''}${x.value.externalReference?`<span class="g-sub">Reference: ${e(x.value.externalReference)}</span>`:''}${x.value.meaning?`<span class="g-sub">${e(x.value.meaning)}</span>`:''}${x.value.completion?.invoiceId?`<span class="g-sub">Closed with ${invoiceLink(x.value.completion)}</span>`:''}</li>`).join('')}</ol></details>`
  if(v.status==='closed'){
   if(!v.completion.invoiceId)html+=`<p class="g-note">Verified acceptance ${e(v.completion.acceptanceId)}; updated forecast ${String(v.completion.economicHash).match(/.{1,12}/g)?.map(e).join("<wbr>")}.</p>`
  }
  else{
   html+=`<details><summary>Update, reassign or escalate</summary>${form('case:edit','Update next action',area('nextAction','Next action',v.nextAction)+i('dueAt','Due time (ISO with UTC offset)',new Date(v.dueAt).toISOString())+i('reason','Decision reason'),r,'Update action')}${form('case:reassign','Reassign case',fields(r),r,'Reassign')}${form('case:escalate','Escalate case',fields(r),r,'Escalate')}${form('case:snooze','Snooze case',i('until','Snooze until (ISO with UTC offset)',due)+i('reason','Snooze reason'),r,'Snooze')}</details>`
   html+=`<details><summary>Record request or reply</summary>${form('case:attempt','Link approved request attempt',s('jobId','Actually attempted proposal email',d.providerJobs.filter(j=>j.value.operation==='email:send'&&j.value.attempts>0).map(j=>({...j,value:{name:`${j.value.status} · ${j.value.providerMessageId??j.id}`}})))+i('reason','Request attempt reason'),r,'Record attempt')}${form('case:reply','Record external reply',c('replyState','Reply state',['ambiguous','answered','unverified'])+area('quotedReply','Quoted reply')+i('externalReference','External reply reference')+i('reason','Reply interpretation reason'),r,'Record reply')}</details>`
   const preview=options.caseClosePreview,proof=preview?.id===r.id&&preview.revision===r.revision?preview:null
   if(billing){
    html+=form('case:preview-close','Review billing case closure','',r,'Review invoice evidence')
    if(proof?.hold)html+=`<p class="g-note">${e(proof.hold)}</p>`
    if(proof?.evidence)html+=form('case:close','Confirm billing case closure',`<p>${invoiceLink(proof.evidence)} was issued from this approved billing packet.</p><input type="hidden" name="fingerprint" value="${e(proof.fingerprint)}">`+check('confirm','Close with this issued invoice.',false,'close-with-issued-invoice')+i('reason','Closure reason'),r,'Close billing case')
   }else{
    html+=form('case:preview-close','Review verified closure','<p class="g-note">An ambiguous reply or successful provider invocation is insufficient.</p>',r,'Review closure forecast')
    if(proof){html+=`<p class="g-note">${proof.changed?'Native forecast changed from the opening baseline.':'Native forecast has not changed: closure is held.'}</p>`;if(proof.changed)html+=form('case:close','Confirm verified closure',`<input type="hidden" name="fingerprint" value="${e(proof.fingerprint)}">`+s('acceptanceId','Exact client acceptance',d.commercialEvents.filter(x=>x.value.type==='accepted').map(x=>({...x,value:{name:`${x.value.name} · ${x.value.proposalId}`}})))+check('confirm','Close only with verified acceptance and this exact forecast.',false,'close-verified-case')+i('reason','Closure reason'),r,'Close verified case')}
   }
  }
  html+=`<p><a href="/api/gauge/history/operationalCases/${e(r.id)}">Review record revisions</a></p></section>`
 }
 return html+'</section>'
}
