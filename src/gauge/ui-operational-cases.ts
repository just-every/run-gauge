import type { Actor } from './store'
import type { Kind, Value, Row } from './model'
import type { Report } from './ui-describe'
import { form,input as i,select as s,choices as c,area,escape as e,check } from './ui-forms'
import { nameOf,when,chip,hours,money } from './ui-format'
import { type BudgetRiskMetric, budgetRiskMetrics } from './budget-risk-rules'
import { recoveryCaseDecision } from './ui-recovery-outcomes'
export function casesSection(a:Actor,report:Report,options:Value){
 if(a.role!=='owner')return ''
 const d=report.data,people=d.people.filter(p=>!p.value.privacyErased&&!d.privacyExits.some(x=>x.value.personId===p.id)),sources:Row[]=[]
 for(const kind of ['opportunities','engagements','milestones','resourceRequests','budgetAlerts','packets'] as const)for(const r of d[kind])sources.push({id:`${kind}:${r.id}@${r.revision}`,revision:'',value:{name:`${kind}: ${r.value.name??r.value.title??r.id}`}})
 const due=new Date(Date.now()+86400000).toISOString(),responsible=(selected?:unknown)=>s('ownerId','Responsible person',people,selected,'Owner (default)'),fields=(r:Row)=>responsible(r.value.ownerId)+area('nextAction','Next action',r.value.nextAction)+i('dueAt','Due time (ISO with UTC offset)',new Date(r.value.dueAt).toISOString())+i('reason','Decision reason')
 const planned=d.engagements.filter(p=>p.value.type!=='internal'&&d.deliveryPlans.some(plan=>plan.value.engagementId===p.id))
 let html='<section id="operational-cases"><h2>Owned operational cases</h2><p class="g-note">Review an adopted recovery plan for a project-linked internal case. Client-linked cases require verified acceptance and an updated forecast.</p>'
 html+=form('case:open','Open operational case',c('type','Case type',['scope-risk','blocked-input','staffing-gap','billing-exception','client-decision'])+i('title','Case title')+s('sourceRef','Exact current source',sources)+responsible()+area('nextAction','Next action')+i('dueAt','Due time (ISO with UTC offset)',due)+i('reason','Opening reason'),undefined,'Open case')
 for(const r of d.operationalCases){const v=r.value,events=d.caseEvents.filter(x=>x.value.caseId===r.id)
  html+=`<section class="g-card" id="case-${e(r.id)}"><h3>${e(v.title)} ${chip(v.status)}</h3><p>${e(v.ownerId?nameOf(d.people,v.ownerId):'Owner')} · due ${e(when(v.dueAt,a.timezone))}</p><p>${e(v.nextAction)}</p><p class="g-note">Reply: ${e(v.replyState)}${v.snoozeUntil?` · snoozed until ${e(when(v.snoozeUntil,a.timezone))}`:''}</p><details><summary>Case history (${events.length})</summary><ol>${events.map(x=>`<li>${e(x.value.type)} · ${e(when(x.value.at,a.timezone))}: ${e(x.value.reason)}${x.value.quotedReply?`<blockquote>${e(x.value.quotedReply)}</blockquote>`:''}${x.value.externalReference?`<span class="g-sub">Reference: ${e(x.value.externalReference)}</span>`:''}${x.value.meaning?`<span class="g-sub">${e(x.value.meaning)}</span>`:''}</li>`).join('')}</ol></details>`
  if(v.budgetRisk){
   const risk=v.budgetRisk
   const format=(amount:number)=>risk.metric==='hours'?hours(amount):money(amount,risk.currency)
   html+=`<p>${e(budgetRiskMetrics[risk.metric as BudgetRiskMetric])} crossed ${e(risk.threshold)}% at ${e(format(risk.actual))} of ${e(format(risk.limit))}. <a href="/api/gauge/history/budgets/${e(v.source.id)}">Approved budget record</a></p>`
  }
  if(v.status==='closed')html+=v.completion.type==='verified-native-recovery'
   ? `<p class="g-note">Native recovery verified and closed ${e(when(v.closedAt,a.timezone))}. ${e(v.completion.reason)}</p>`
   : `<p class="g-note">Verified acceptance ${e(v.completion.acceptanceId)}; updated forecast ${String(v.completion.economicHash).match(/.{1,12}/g)?.map(e).join("<wbr>")}.</p>`
  else{
   if(v.deliveryDrift){
    const projectId=v.deliveryDrift.engagementId,others=planned.filter(p=>p.id!==projectId)
    html+=`<p><a href="/app/engagements?edit=${e(v.source.id)}">Review milestone</a> · ${e(v.deliveryDrift.reasons.join(' '))}</p>`
    html+=planned.some(p=>p.id===projectId)&&others.length
     ? form('recovery:baseline','Compare recovery from this case',`<input type="hidden" name="caseId" value="${e(r.id)}"><input type="hidden" name="caseRevision" value="${e(r.revision)}"><input type="hidden" name="projectIds" value="${e(projectId)}">`+
       i('asOf','Forecast as of',report.forecast?.asOf??report.to,'date')+s('projectIds','Second project',others),undefined,'Capture case comparison','g-bare')
     : '<p>Approve a delivery baseline for this project and one other client project to compare recovery options.</p>'
   }
   html+=`<details><summary>Update, reassign or escalate</summary>${form('case:edit','Update next action',area('nextAction','Next action',v.nextAction)+i('dueAt','Due time (ISO with UTC offset)',new Date(v.dueAt).toISOString())+i('reason','Decision reason'),r,'Update action')}${form('case:reassign','Reassign case',fields(r),r,'Reassign')}${form('case:escalate','Escalate case',fields(r),r,'Escalate')}${form('case:snooze','Snooze case',i('until','Snooze until (ISO with UTC offset)',due)+i('reason','Snooze reason'),r,'Snooze')}</details>`
   if(v.source.kind==='retainerPeriods'){
    const period=d.retainerPeriods.find(p=>p.id===v.source.id)
    if(period)html+=`<p><a href="/app/engagements?edit=${e(period.value.engagementId)}#overage-${e(period.id)}">Open retainer overage review</a></p>`
    html+=`<p><a href="/api/gauge/history/operationalCases/${e(r.id)}">Review record revisions</a></p></section>`
    continue
   }
   html+=`<details><summary>Record request or reply</summary>${form('case:attempt','Link approved request attempt',s('jobId','Actually attempted proposal email',d.providerJobs.filter(j=>j.value.operation==='email:send'&&j.value.attempts>0).map(j=>({...j,value:{name:`${j.value.status} · ${j.value.providerMessageId??j.id}`}})))+i('reason','Request attempt reason'),r,'Record attempt')}${form('case:reply','Record external reply',c('replyState','Reply state',['ambiguous','answered','unverified'])+area('quotedReply','Quoted reply')+i('externalReference','External reply reference')+i('reason','Reply interpretation reason'),r,'Record reply')}</details>`
   if(!v.budgetRisk)html+=form('case:preview-close','Review verified closure','<p class="g-note">An ambiguous reply or successful provider invocation is insufficient.</p>',r,'Review closure forecast')
   const proof=options.caseClosePreview
   if(proof?.id===r.id){html+=`<p class="g-note">${proof.changed?'Native forecast changed from the opening baseline.':'Native forecast has not changed: closure is held.'}</p>`;if(proof.changed)html+=form('case:close','Confirm verified closure',`<input type="hidden" name="fingerprint" value="${e(proof.fingerprint)}">`+s('acceptanceId','Exact client acceptance',d.commercialEvents.filter(x=>x.value.type==='accepted').map(x=>({...x,value:{name:`${x.value.name} · ${x.value.proposalId}`}})))+check('confirm','Close only with verified acceptance and this exact forecast.',false,'close-verified-case')+i('reason','Closure reason'),r,'Close verified case')}
   const kind=v.source.kind as Kind, caseSource=d[kind].find(x=>x.id===v.source.id)
   const project=kind==='engagements' ? caseSource : d.engagements.find(x=>x.id===caseSource?.value.engagementId)
   if(kind!=='opportunities' && project && !project.value.opportunityId && v.type!=='client-decision'){
    const plans=d.projectScenarios.filter(p=>p.value.status==='adopted' && !p.value.changeOrder && p.value.adoptedAt>=v.openedAt &&
     p.value.approvedComparison?.observation?.projectIds.includes(project.id))
    if(plans.length)html+=form('case:preview-recovery','Review native recovery',s('scenarioRef','Adopted recovery plan',plans.map(p=>({...p,id:`${p.id}@${p.revision}` }))),r,'Review recovery targets')
    html+=recoveryCaseDecision(r,report,options.recoveryCasePreview)
   }
  }
  html+=`<p><a href="/api/gauge/history/operationalCases/${e(r.id)}">Review record revisions</a></p></section>`
 }
 return html+'</section>'
}
