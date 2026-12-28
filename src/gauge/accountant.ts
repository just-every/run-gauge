import type { Bindings } from '../auth.server'
import { type Actor, all, fence } from './store'
import { need, type Value } from './model'
import { escape as e } from './ui-forms'
import { money, when } from './ui-format'
import { handoffDownloads, handoffHeading } from './ui-handoff-download'

// This closed read list does not confer the finance role or its mutations.
async function reviewedInputs(env:Bindings,a:Actor,forPage=false){
 need(a.role==='accountant','Read-only accountant access required',403)
 await fence(env,a)
 const handoffs=(await all(env,'specialistHandoffs')).filter(r=>r.value.purpose==='accounting')
 const packets=forPage&&handoffs.some(r=>r.value.sources.some((s:Value)=>s.kind==='packets'))?await all(env,'packets'):[]
 const closes=(await all(env,'periodCloses')).map(r=>({id:r.id,revision:r.revision,month:r.value.month}))
 await fence(env,a)
 return {handoffs,packets,closes,notice:'Read-only reviewed accounting inputs and operational close evidence. No authority to edit time, approve journals, issue invoices or change access.'}
}
export async function accountantInputs(env:Bindings,a:Actor){
 const {handoffs:rows,closes,notice}=await reviewedInputs(env,a)
 const handoffs=rows.map(r=>({id:r.id,revision:r.revision,recipient:r.value.recipient,approvedAt:r.value.approvedAt,controlTotals:r.value.controlTotals,status:r.value.status,result:r.value.result?{verification:r.value.result.verification,acceptedTotals:r.value.result.acceptedTotals,rejectedTotals:r.value.result.rejectedTotals}:null}))
 return {handoffs,closes,notice}
}
export async function accountantBody(env:Bindings,a:Actor){
 const data=await reviewedInputs(env,a,true)
 const download=handoffDownloads(data.handoffs,data.packets)
 const cards=data.handoffs.map(r=>{
  const v=r.value
  const status=v.status==='awaiting-result'?'Awaiting user-recorded receiver result':v.status==='recorded-with-rejections'?'User-recorded result with unresolved rejections':'User-recorded result: all inputs accepted'
  const totals=v.controlTotals.map((t:Value)=>`<p>${e(({labor:'Approved labor',expense:'Approved expenses','revenue-input':'Billing preparation',invoice:'Issued invoice inputs',payment:'User-recorded receipts',recognition:'Operational revenue journals'} as Record<string,string>)[t.category]??'Accounting inputs')} · ${e(t.currency)} ${t.amountMinor===null?'Unknown total':money(t.amountMinor,t.currency)}</p>`).join('')
  return `<article id="handoff-${e(r.id)}" class="g-card g-handoff" tabindex="-1">${handoffHeading(r)}<p>Prepared ${e(when(v.approvedAt,a.timezone))} · ${e(status)}</p>${totals}${download(r)}</article>`
 }).join('')
 return `<div class="g-titlebar"><h1>Accountant inputs</h1></div><p class="g-lede">${e(data.notice)}</p><section class="g-block"><h2>Reviewed accounting exports</h2>${cards||'<p>No reviewed accounting exports.</p>'}</section><section class="g-card"><h2>Operational close evidence</h2><ul class="g-lines">${data.closes.map(r=>`<li><a href="/api/gauge/closes/${e(r.id)}">${e(r.month)} · Download close evidence</a></li>`).join('')||'<li>No completed operational closes.</li>'}</ul></section>`
}
