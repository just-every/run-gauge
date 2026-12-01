import type { Row, Value } from './model'
import { amount, escape as e, form, input, select, table } from './ui-forms'
import { hours, money } from './ui-format'
import { harvestPeriodMetrics } from './harvest-finance'
import type { harvestCutoverJobs, planHarvestCutover } from './harvest-cutover'
type CutoverPreview = Omit<Awaited<ReturnType<typeof planHarvestCutover>>, 'candidates'> & {
 candidates: Awaited<ReturnType<typeof planHarvestCutover>>['candidates'][number]['review'][]
}

export function harvestCutoverSection(jobs:Awaited<ReturnType<typeof harvestCutoverJobs>>,preview:CutoverPreview|undefined,owner:boolean,invoices:Row[]) {
 if(!jobs.length)return ''
 const fields=select('jobId','Completed Harvest import',jobs.map(job=>({id:job.id,revision:'',value:{name:`${job.namespace} · ${job.id}`}})),preview?.jobId)
  +input('cutoverDate','Cutover date (first day after the comparison month)',preview?.cutoverDate,'date')
  +input('invoiceCount','Shadow invoice count',preview?.comparison.invoiceCount,'number')
  +amount('invoiceDollars','Shadow invoice total (USD)',preview?.comparison.invoiceMinor)
  +input('paymentCount','Shadow payment count',preview?.comparison.paymentCount,'number')
  +amount('paymentDollars','Shadow payment total (USD)',preview?.comparison.paymentMinor)
 let body=form('import:harvest:cutover-preview','Harvest invoice cutover',
  '<p>Enter the independent shadow-run totals for one complete month. Count invoices by invoice date and payments by receipt date, including signed credits and refunds in their respective totals.</p>'+fields,
  undefined,'Compare month')
 if(preview){
  const {totals,comparison,findings}=preview
  const measures=Object.entries(harvestPeriodMetrics).map(([key,label])=>{
   const metric=key as keyof typeof harvestPeriodMetrics
   return {id:'harvest-'+key,revision:'',value:{label,source:totals[metric],shadow:comparison[metric],dollars:key.endsWith('Minor')}}
  })
  const display=(n:number,dollars:boolean)=>dollars?money(n,'USD'):e(n)
  body+=`<p>Comparison month ${e(preview.month)} · Cutover ${e(preview.cutoverDate)}</p>`+table('Invoice and payment comparison',measures,[
   {label:'Measure',cell:r=>e(r.value.label)},
   {label:'Harvest capture',num:true,cell:r=>display(r.value.source,r.value.dollars)},
   {label:'Shadow run',num:true,cell:r=>display(r.value.shadow,r.value.dollars)},
   {label:'Result',cell:r=>r.value.source===r.value.shadow?'Matches':'Differs'},
  ])
  body+=findings.length?`<ul class="g-lines" role="alert">${findings.map(f=>`<li>${e(f)}</li>`).join('')}</ul>`:'<p>The month reconciles. Gauge takes responsibility for receipts dated at or after cutover on each invoice the owner adopts.</p>'
  if(!preview.candidates.length)body+='<p>No open Harvest invoices at this cutover.</p>'
  for(const c of preview.candidates){
   const label=c.reference?`Harvest invoice ${e(c.reference)}`:`Harvest source ID ${e(c.invoiceId)}`
   const detail=`<p>${label} · Opening balance ${money(c.openingMinor,'USD')} · Originally issued ${e(c.sourceIssueDate)} · Original due date ${e(c.dueDate??'unavailable')}</p>`
   if(owner&&!findings.length&&!c.adoptedId&&!c.problems.length){
    const hidden=Object.entries({jobId:preview.jobId,cutoverDate:preview.cutoverDate,...comparison,invoiceId:c.invoiceId,fingerprint:c.fingerprint,confirm:'adopt-harvest-opening'})
     .map(([key,value])=>`<input type="hidden" name="${e(key)}" value="${e(value)}">`).join('')
    body+=form('import:harvest:cutover-adopt','Adopt open invoice',detail+hidden+input('reason','Cutover reason'),undefined,'Adopt opening balance')
   }else{
    body+=`<article class="g-card">${detail}${c.adoptedId?`<a href="/app/billing#invoice-${e(c.adoptedId)}">View adopted invoice</a>`:c.problems.length?`<ul>${c.problems.map(p=>`<li>${e(p)}</li>`).join('')}</ul>`:''}</article>`
   }
  }
 }
 const adopted=invoices.filter(row=>row.value.harvestOpening)
 if(adopted.length&&!preview)body+=`<div class="g-card"><h3>Adopted Harvest invoices</h3><ul>${adopted.map(row=>{
  const opening=row.value.harvestOpening
  return `<li><a href="/app/billing#invoice-${e(row.id)}">Harvest ${e(opening.reference)}</a> · ${e(opening.cutoverDate)} · ${money(opening.openingMinor,'USD')} opening balance</li>`
 }).join('')}</ul></div>`
 return `<section id="harvest-cutover" class="g-block">${body}</section>`
}

export function harvestControls(preview: Value) {
 const controls = Object.entries(preview.timeControls ?? {}) as [string, Value][]
 if (!controls.length) return ''
 return `<h3>Source time controls</h3><p>Raw time and exported billing rounding stay separate. Unknown source quantities remain unknown; approval and lock flags do not grant native approval.</p><div class="g-table"><table><thead><tr><th scope="col">Client / month</th><th scope="col">Raw time</th><th scope="col">Rounded billing time</th><th scope="col">Already billed raw time</th><th scope="col">Unbilled raw time</th><th scope="col">Source cost</th><th scope="col">Source billable value</th></tr></thead><tbody>${controls.map(([key, t]) => `<tr><th scope="row">${e(key)}</th><td data-label="Raw time">${hours(t.rawSeconds)}</td><td data-label="Rounded billing time">${t.billingSeconds === null ? 'Not supplied' : hours(t.billingSeconds)}</td><td data-label="Already billed raw time">${hours(t.billedSeconds)}</td><td data-label="Unbilled raw time">${hours(t.unbilledSeconds)}</td><td data-label="Source cost">${t.costMinor === null ? 'Unknown' : money(t.costMinor, preview.package.manifest.currency)}</td><td data-label="Source billable value">${money(t.billMinor, preview.package.manifest.currency)}</td></tr>`).join('')}</tbody></table></div>`
}

export function harvestTimeNote(source?: Value) {
 if (!source || source.rawSeconds === undefined) return ''
 return `<span class="g-sub">Harvest source: ${e(hours(source.rawSeconds))} raw; ${source.billingSeconds === null ? 'billing rounding not supplied' : `${e(hours(source.billingSeconds))} rounded billing`}${source.invoiceId ? `; invoice ${e(source.invoiceId)}` : ''}; ${source.billed ? 'already billed' : 'unbilled'}${source.approved === null ? '' : `; source ${source.approved ? 'approved' : 'unapproved'}`}${source.locked === null ? '' : `; source ${source.locked ? 'locked' : 'unlocked'}`}. Source evidence only.</span>`
}
