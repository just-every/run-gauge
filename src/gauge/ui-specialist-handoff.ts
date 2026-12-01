import type { Actor } from './store'
import { finance } from './store'
import type { Row, Value } from './model'
import type { Report } from './ui-describe'
import { amount, area, check, choices, decision, escape as e, form, input } from './ui-forms'
import { hours, money, nameOf, when } from './ui-format'
import { handoffNotice, receiverNotice } from './specialist-handoff'
import { latestBudget } from './budget-caps'
import { fixedRevenuePhases, recognitionNotice } from './revenue-schedules'

const label=(category:string)=>category==='reimbursement'?'Employee reimbursement inputs':category==='recognition'?'Operational revenue journals':category==='labor'?'Approved labor':category==='expense'?'Approved expenses':category==='invoice'?'Issued invoices (pre-tax)':category==='payment'?'Receipts and processor adjustments':'Revenue inputs (billing preparation)'
const controlTotals=(totals:Value[])=>`<ul class="g-lines">${totals.map(t=>`<li>${e(label(t.category))}${t.expenseCategory?' · '+e(t.expenseCategory):''}${t.unit?' · '+e(t.quantity)+' '+e(t.unit):''} · ${e(t.currency)} · ${e(t.count)} lines · ${t.amountMinor===null?`Unknown total; known subtotal ${money(t.knownAmountMinor,t.currency)} (${e(t.unknownAmountCount)} unknown)`:money(t.amountMinor,t.currency)} · ${hours(t.durationSeconds)}</li>`).join('')}</ul>`

const hiddenFields=(fields:Record<string,string>)=>Object.entries(fields).map(([name,value])=>`<input type="hidden" name="${name}" value="${e(value)}">`).join('')
const balanceSummary=(v:Value)=>`Billed ${money(v.balances.billedMinor,v.currency)} · Recognized ${money(v.balances.recognizedMinor,v.currency)} · Deferred ${money(v.balances.deferredMinor,v.currency)} · Unbilled ${money(v.balances.unbilledMinor,v.currency)}`
const journalLabel=(v:Value)=>v.journalType==='reconciliation'?'Invoice reconciliation':v.journalType==='correction'?'Delivery correction':'Service delivery'

function phaseRevenueSection(a:Actor,report:Report):string {
 const d=report.data
 const projects=d.engagements.filter(engagement=>engagement.value.type!=='internal').map(engagement=>{
  const schedule=d.revenueSchedules.find(r=>r.value.engagementId===engagement.id)
  const budget=schedule?d.budgets.find(r=>r.id===schedule.value.budgetId):latestBudget(d.budgets,engagement.id)
  if(!budget)return ''
  const phases=fixedRevenuePhases(budget)
  if(!phases.length)return ''
  const projectName=engagement.value.name
  if(!schedule){
   if(a.role!=='owner')return `<article class="g-card"><h3>${e(projectName)}</h3><p>Awaiting the owner’s accountant policy.</p></article>`
   const scope=hiddenFields({engagementId:engagement.id,budgetId:budget.id,budgetRevision:budget.revision,mode:'service-delivery'})
   return `<details class="g-reveal"><summary>Set up phase revenue for ${e(projectName)}</summary>${form('revenue:schedule','Accountant policy',
    scope+input('accountant','Appointed accountant')+input('policy','Policy reference')+
    input('receivable','Receivable account')+input('deferred','Deferred account')+
    input('unbilled','Unbilled account')+input('revenue','Revenue account')+area('reason','Policy recording reason'),undefined,'Record accountant policy','g-bare')}</details>`
  }
  const journalRows=d.revenueRecognitions.filter(r=>r.value.scheduleId===schedule.id)
  const cards=phases.map(phase=>{
   const rows=journalRows.filter(r=>r.value.phaseKey===phase.key)
   const latest=rows.filter(r=>r.value.status==='approved').sort((a,b)=>b.value.sequence-a.value.sequence)[0]
   const scope=hiddenFields({scheduleId:schedule.id,scheduleRevision:schedule.revision,phaseKey:phase.key})
   const dateEvidence=input('date','Journal date','','date')+area('evidence','Reviewed evidence')
   const drafts=rows.filter(r=>r.value.status==='draft').map(r=>{
    const v=r.value
    const movements=(v.journal as Value[]).map(line=>`<li>${e(line.account)} · Debit ${money(line.debitMinor,v.currency)} · Credit ${money(line.creditMinor,v.currency)}</li>`).join('')
    return `<details class="g-reveal"><summary>Review ${e(journalLabel(v))} draft · ${e(v.date)} · ${money(v.amountMinor,v.currency)}</summary>
     <p>Accountant policy ${e(v.policy)}</p><p>${e(v.evidence)}</p><p>${balanceSummary(v)}</p><ul class="g-lines">${movements}</ul>
     <div class="g-actions">${decision('revenue:approve','Approve journal',r,true)}${decision('revenue:withdraw','Withdraw draft',r,true,'quiet')}</div></details>`
   }).join('')
   return `<article class="g-card"><h4>${e(phase.name)}</h4><p>Approved fee ${money(phase.feeBudgetMinor,schedule.value.currency)}</p>
    ${latest?`<p>Reviewed through <time datetime="${e(latest.value.date)}">${e(latest.value.date)}</time> · ${balanceSummary(latest.value)}</p>`:'<p>No reviewed balance.</p>'}${drafts}
    <details class="g-reveal"><summary>Prepare phase journal</summary>
    ${form('revenue:prepare','Monthly service delivery',scope+amount('amountDollars','Delivered amount ('+schedule.value.currency+')','')+dateEvidence,undefined,'Prepare delivery journal','g-bare')}
    ${form('revenue:prepare','Invoice reconciliation',scope+hiddenFields({journalType:'reconciliation'})+dateEvidence,undefined,'Prepare invoice reconciliation','g-bare')}</details></article>`
  }).join('')
  return `<div><h3>${e(projectName)}</h3><p>${e(schedule.value.accountant)} · ${e(schedule.value.policy)}</p>${cards}</div>`
 }).join('')
 return projects?`<section class="g-block" id="phase-revenue"><h2>Phase revenue schedules</h2><p>${e(recognitionNotice)}</p>${projects}</section>`:''
}

export function specialistHandoffSection(a:Actor,report:Report):string {
 if(!finance(a))return ''
 const d=report.data,selected:string[]=[]
 for(const kind of ['time','expenses','packets','invoices','invoiceCorrections','payments','revenueRecognitions'] as const)for(const r of d[kind].filter(r=>kind==='invoices'||kind==='payments'||(kind==='invoiceCorrections'?r.value.status==='issued':r.value.status==='approved'))){
  const v=r.value,kindLabel=kind==='revenueRecognitions'?'Reviewed operational revenue journal':kind==='time'?'Labor':kind==='expenses'?'Expense':kind==='invoices'?'Issued invoice (pre-tax)':kind==='invoiceCorrections'?(v.type==='void'?'Issued void':'Issued credit note'):kind==='payments'?(v.source==='stripe'?'Stripe settlement or reversal':'User-recorded receipt'):'Billing-preparation revenue input'
  const detail=kind==='revenueRecognitions'?`${v.date} · ${money(v.amountMinor,v.currency)} · deferred ${money(v.balances.deferredMinor,v.currency)} · unbilled ${money(v.balances.unbilledMinor,v.currency)}`:kind==='time'?`${nameOf(d.people,v.personId)} · ${v.workDate} · ${hours(v.durationSeconds)}`:kind==='expenses'?`${v.date} · ${money(v.amountMinor,v.currency)}`:kind==='invoices'?`${v.number} · ${v.issueDate} · ${money(v.totalMinor,v.currency)}`:kind==='invoiceCorrections'?`${v.number??'Void'} of ${v.invoiceNumber} · ${v.date} · −${money(v.amountMinor,v.currency)}`:kind==='payments'?`${d.invoices.find(invoice=>invoice.id===v.invoiceId)?.value.number??v.invoiceId} · ${v.date} · ${money(v.amountMinor,v.currency)} · ${v.reference}`:`${v.title} · ${money(v.totalMinor,v.currency)}`
  const phase=kind==='revenueRecognitions'&&v.phaseKey?` · ${v.phaseName} · ${journalLabel(v)}`:''
  selected.push(check('handoffSources',`${kindLabel} · ${nameOf(d.engagements,v.engagementId)}${phase} · ${detail}`,false,JSON.stringify({kind,id:r.id,revision:r.revision})))
 }
 const fields='<input type="hidden" name="page" value="billing">'+input('recipient','Accountant or payroll recipient')+
  choices('purpose','Specialist purpose',['accounting','payroll','reimbursement'])+area('reason','Preparation and approval reason')+
  `<fieldset class="g-checklist g-checks"><legend>Approved input revisions</legend>${selected.join('')||'<p class="g-empty">Approve time, expenses or billing packets, issue an invoice or record a receipt to prepare inputs.</p>'}</fieldset>`
 const handoffs=d.specialistHandoffs
 const cards=handoffs.map(r=>{
  const v=r.value,result=v.result
  const rejected=result?.lines.filter((l:Value)=>l.status==='rejected')??[]
  const status=!result?'Awaiting user-recorded receiver result':rejected.length?'User-recorded result with unresolved rejections':'User-recorded result: all inputs accepted'
  const adjustments=v.purpose==='reimbursement'&&result?v.lines.map((line:Value)=>form('handoff:adjust-reimbursement','Adjust reimbursement',`<input type="hidden" name="sourceId" value="${e(line.id)}"><p>${e(line.details.expenseCategory)} · current ${money(line.details.currentReimbursementMinor??line.amountMinor,line.currency)}</p>`+input('correctedMinor','Corrected employee reimbursement (cents)',line.details.currentReimbursementMinor??line.amountMinor,'number')+area('reason','Adjustment reason'),r,'Prepare signed adjustment','g-bare')).join(''):''
  return `<article class="g-card"><h3>${e(v.recipient)} · ${e(v.purpose)}</h3><p>${e(status)}</p><p>Prepared by finance ${e(when(v.approvedAt,a.timezone))}. ${e(v.reason)}</p>${controlTotals(v.controlTotals)}<div class="g-actions"><a class="g-link" href="/api/gauge/handoffs/${e(r.id)}">Download prepared inputs CSV</a><a class="g-link" href="/api/gauge/history/specialistHandoffs/${e(r.id)}">Review handoff history</a></div>`+
   (result?`<p>${e(receiverNotice)} Recorded ${e(when(result.recordedAt,a.timezone))}.</p><h4>Accepted inputs (${e(result.acceptedCount)})</h4>${controlTotals(result.acceptedTotals)}${rejected.length?`<h4>Unresolved rejected inputs (${e(result.rejectedCount)})</h4>${controlTotals(result.rejectedTotals)}<ul class="g-lines">${rejected.map((l:Value)=>`<li>${e(label(v.lines.find((source:Value)=>source.id===l.id)?.category??''))} · ${e(l.reason)}</li>`).join('')}</ul>`:''}`:
    form('handoff:record-result','Record receiver result','<input type="hidden" name="page" value="billing">'+input('file','Receiver JSON result','','file').replace('type="file"','type="file" accept="application/json,.json"'),r,'Record result','g-bare'))+adjustments+'</article>'
 }).join('')
 return phaseRevenueSection(a,report)+`<section class="g-block" id="specialist-handoffs"><h2>Accountant and payroll handoffs</h2><p>${e(handoffNotice)}</p><p>Download and transfer the reviewed file yourself. Import the receiver’s JSON result to reconcile each accepted or rejected line. ${e(receiverNotice)} Labor, expense, revenue-input, invoice and payment totals remain separate by category and currency; they are never added into one amount.</p>`+
  form('handoff:prepare','Approve and prepare specialist inputs',fields,undefined,'Prepare approved inputs','g-card--form')+
  `<details class="g-reveal"><summary>Receiver result format</summary><p>The JSON object names handoffId, artifactHash and lines. Use the SHA-256 of the CSV the receiver used, including the accountant’s limited view when applicable. Every exported line must appear once with id, status (accepted or rejected), currency, amountMinor and durationSeconds copied exactly. Unknown amounts and absent durations use JSON null. Reimbursement results also copy quantity and unit exactly from each line’s details. Rejected lines require reason. The result records the receiver’s report; it does not verify the provider or perform payroll, bookkeeping or tax filing.</p></details>${cards}</section>`
}
