import { lateFeeControls } from './ui-late-fees'
import { invoiceSettingsSection, presentationFields } from './ui-invoice-presentation'
import { presentationDefaults } from './invoice-presentation'
import type { Report } from './ui-describe'
import type { Row, Value } from './model'
import { escape as e, form, input, area, amount, select, choices, decision } from './ui-forms'
import { correctionLabels } from './invoice-corrections'
import { currencies } from './agency'
import { bankPaymentMethods, bankStatementSource } from './receipts'
import { money, nameOf } from './ui-format'
import { sum } from './model'

/** What a native invoice still owes: total less receipts and issued credit notes; a void owes nothing. */
function openOf(d: Report['data'], invoice: Row) {
 const live = d.invoiceCorrections.filter(c => c.value.invoiceId === invoice.id && c.value.status === 'issued')
 if (live.some(c => c.value.type === 'void')) return 0
 return invoice.value.totalMinor - sum(d.payments.filter(p => p.value.invoiceId === invoice.id).map(p => p.value.amountMinor)) - sum(live.map(c => c.value.amountMinor))
}
const outcomeLabels: Record<string, string> = { rejected: 'Rejected', withdrawn: 'Withdrawn by the client', credited: 'Credited (name the credit note)' }

/** INVOICE-006: money received from a client under one reference, allocated across that client's invoices. */
function receiptsBlock(d: Report['data'], today: string) {
 const clients = d.clients.filter(c => !c.value.mergedInto)
 const record = form('receipt:record', 'Record money received from a client', `<p>Records one receipt under a unique external reference. Allocate it to one or more of the client's invoices below; what is not allocated stays unapplied. This does not contact a bank or processor and does not verify settlement.</p>` + select('clientId', 'Client', clients) + input('currency', 'Currency', d.invoices.at(-1)?.value.currency ?? 'USD') + input('date', 'Receipt date', today, 'date') + amount('amountDollars', 'Amount received', '') + input('reference', 'Unique external reference'), undefined, 'Record client receipt', 'g-bare')
 const cards = d.clientReceipts.filter(r => r.value.source !== bankStatementSource).map(r => {
  const v = r.value, allocations = d.payments.filter(p => p.value.receiptId === r.id), unapplied = v.amountMinor - sum(allocations.map(p => p.value.amountMinor))
  const targets = d.invoices.filter(i => i.value.clientId === v.clientId && i.value.currency === v.currency && !allocations.some(p => p.value.invoiceId === i.id) && openOf(d, i) > 0)
  const rows = targets.map(i => ({ id: i.id, revision: '', value: { name: `${i.value.number} · open ${money(openOf(d, i), i.value.currency)}` } }))
  const allocate = unapplied > 0 && rows.length ? `<details><summary>Allocate to an invoice</summary>${form('receipt:allocate', 'Allocate this receipt', select('invoiceId', 'Invoice', rows) + input('date', 'Allocation date', today > v.date ? today : v.date, 'date') + amount('amountDollars', `Allocated amount (${v.currency})`, unapplied), r, 'Allocate receipt', 'g-bare')}</details>` : ''
  return `<article class="g-card" id="receipt-${e(r.id)}"><h3>Receipt ${e(v.reference)} · ${e(v.clientName)}</h3><p>${e(v.date)} · ${money(v.amountMinor, v.currency)} received · Allocated ${money(sum(allocations.map(p => p.value.amountMinor)), v.currency)} · Unapplied ${money(unapplied, v.currency)} · user-recorded, not provider verified</p>${allocations.length ? `<ul>${allocations.map(p => `<li>${e(p.value.date)} · ${money(p.value.amountMinor, p.value.currency)} to invoice ${e(d.invoices.find(i => i.id === p.value.invoiceId)?.value.number ?? '')}</li>`).join('')}</ul>` : ''}${allocate}</article>`
 }).join('')
 return `<section class="g-block" id="client-receipts"><h2>Client receipts and unapplied balances</h2>${record}${cards || '<p>No client receipts recorded.</p>'}</section>`
}

function bankStatements(d: Report['data'], today: string, currency: string) {
 const clients = d.clients.filter(c => !c.value.mergedInto)
 const record = form('receipt:bank-record', 'Enter a bank statement payment',
  select('clientId', 'Client', clients, undefined, 'Choose a client', true) + choices('method', 'Payment method', bankPaymentMethods)
  + choices('currency', 'Currency', [...currencies], currency) + input('date', 'Statement date', today, 'date')
  + amount('amountDollars', 'Statement amount', '') + input('reference', 'Unique statement reference'),
  undefined, 'Record statement payment', 'g-bare')
 const payments = d.payments.filter(p => p.value.source === bankStatementSource)
 const cards = d.clientReceipts.filter(r => r.value.source === bankStatementSource).map(r => {
  const v = r.value
  const allocation = payments.find(p => p.value.receiptId === r.id && p.value.amountMinor > 0)
  const reversal = allocation && payments.find(p => p.value.reversesPaymentId === allocation.id)
  const number = d.invoices.find(i => i.id === allocation?.value.invoiceId)?.value.number
  let review: string
  if (allocation) {
   review = `<p>Matched ${e(allocation.value.date)} to invoice ${e(number)} for ${money(allocation.value.amountMinor, v.currency)}.</p>`
   review += reversal
    ? `<p>Reversed ${e(reversal.value.date)} · ${e(reversal.value.reference)} · ${e(reversal.value.reason)}</p>`
    : `<details><summary>Record bank reversal</summary>${form('receipt:bank-reverse', 'Reverse this bank payment',
      '<p>Enter the full return shown on the bank statement. The invoice allocation and any unapplied balance end on the reversal date.</p>'
      + input('date', 'Reversal date', today, 'date') + input('reference', 'Unique reversal reference') + input('reason', 'Reversal reason'),
      allocation, 'Confirm reversal', 'g-bare')}</details>`
  } else {
   const candidates = d.invoices.filter(i => i.value.clientId === v.clientId && i.value.currency === v.currency && i.value.issueDate <= today)
    .map(invoice => ({ invoice, open: openOf(d, invoice) })).filter(x => x.open > 0)
   review = candidates.length ? `<p>${candidates.length} possible ${candidates.length === 1 ? 'match' : 'matches'}. Confirm an invoice to apply this payment.</p>` : '<p>No open invoices for this client and currency.</p>'
   review += candidates.map(({ invoice, open }) => {
    const { number, issueDate, reference } = invoice.value
    const fields = `<input type="hidden" name="invoiceId" value="${e(invoice.id)}"><input type="hidden" name="invoiceRevision" value="${e(invoice.revision)}"><input type="hidden" name="reviewedOpenMinor" value="${open}">`
     + input('date', 'Allocation date', today, 'date')
     + amount('amountDollars', `Allocated amount (${v.currency})`, Math.min(open, v.amountMinor))
    return `<details><summary>Invoice ${e(number)} · Open ${money(open, v.currency)} · Issued ${e(issueDate)}${reference ? ` · ${e(reference)}` : ''}</summary>${form('receipt:bank-match', `Match invoice ${number}`, fields, r, 'Confirm match', 'g-bare')}</details>`
   }).join('')
  }
  const status = reversal ? 'Reversed' : allocation ? 'Matched' : 'Awaiting match'
  const unapplied = reversal ? 0 : v.amountMinor - (allocation?.value.amountMinor ?? 0)
  return `<article class="g-card" id="bank-payment-${e(r.id)}"><h3>${e(v.reference)} · ${e(v.clientName)}</h3>
   <p>${e(v.date)} · ${e(v.method)} · ${money(v.amountMinor, v.currency)} · ${status} · Unapplied ${money(unapplied, v.currency)}</p>${review}</article>`
 }).join('')
 return `<section class="g-block" id="bank-statements"><h2>Bank payment matching</h2>
  <p>Enter a payment from your bank statement, then review the client's open invoices. Any excess stays unapplied. Gauge records your confirmation without connecting to your bank.</p>
  ${record}${cards || '<p>No statement payments recorded.</p>'}</section>`
}

/** Native documents and manual receipts use the existing Billing cards and forms. */
export function invoicesSection(report: Report, today: string, lateFeePreview?: Value) {
 const d = report.data
 const issue = d.packets.filter(p => p.value.status === 'approved' && !p.value.correctsPacketId && p.value.totalMinor > 0 && !d.invoices.some(i => i.value.packetId === p.id)).map(p => {
  const project=d.engagements.find(x=>x.id===p.value.engagementId),client=d.clients.find(x=>x.id===project?.value.clientId)
  const settings=d.invoiceSettings.find(r=>r.value.clientId===client?.id)?.value??d.invoiceSettings.find(r=>r.value.clientId===null)?.value??presentationDefaults
  const preview=`<p><a class="g-link" href="/api/gauge/invoice-drafts/${e(p.id)}?revision=${e(p.revision)}">Preview invoice and source detail</a></p>`
  const due = new Date(Date.parse(today)+(client?.value.paymentTermsDays??30)*86400000).toISOString().slice(0,10)
  return `<details class="g-card"><summary>Issue ${e(p.value.title)} · ${money(p.value.totalMinor,p.value.currency)}</summary>${preview}${form('invoice:issue','Issue reviewed invoice',`<p>Creates an immutable, numbered pre-tax document from this exact approved packet. No email, payment link or accounting sync is performed. Client workspace, PO and payment terms are frozen with the document.</p>`+input('issueDate','Issue date',today,'date')+input('dueDate','Due date under saved client terms',due,'date')+area('billTo','Bill to',client?.value.legalName??client?.value.name??'')+area('remitTo','Remit to')+input('reference','PO or billing reference',client?.value.poNumbers?.[0]??'')+presentationFields(settings),p,'Issue invoice','g-bare')}</details>`
 }).join('')
 const invoices=d.invoices.map(r=>{
  const v=r.value,promise=d.paymentPromises.filter(p=>p.value.invoiceId===r.id).at(-1),receipts=d.payments.filter(p=>p.value.invoiceId===r.id),paid=sum(receipts.map(p=>p.value.amountMinor))
  const corrections=d.invoiceCorrections.filter(c=>c.value.invoiceId===r.id),live=corrections.filter(c=>c.value.status!=='withdrawn'),credited=sum(live.filter(c=>c.value.status==='issued'&&c.value.type!=='void').map(c=>c.value.amountMinor))
  const voided=live.find(c=>c.value.type==='void'&&c.value.status==='issued'),pendingVoid=live.find(c=>c.value.type==='void'&&c.value.status==='pending'),open=voided?0:v.totalMinor-paid-credited
  const reissue=voided&&d.invoices.find(i=>i.id===voided.value.reissueInvoiceId)
  const state=voided?`Void ${voided.value.date}${reissue?` · reissued as ${reissue.value.number}`:' · not reissued'}`:open===0?(paid?(credited?'Paid by recorded receipts and credit notes':'Paid by recorded receipts'):'Fully credited'):paid||credited?`Partially ${paid?'paid by recorded receipts':''}${paid&&credited?' and ':''}${credited?'credited':''}`:'Issued, unpaid'
  const receiptForm=open>0?form('payment:record','Record received payment',`<p>Record an actual receipt against this invoice. This does not contact a bank or processor, and does not verify settlement.</p>`+input('date','Receipt date',today,'date')+amount('amountDollars',`Received amount (${v.currency})`,open)+input('reference','Unique bank receipt reference'),r,'Record receipt','g-bare'):''
  const receiptItems=receipts.length?`<ul>${receipts.map(p=>`<li>${e(p.value.date)} · ${money(p.value.amountMinor,v.currency)} · ${e(p.value.reference)} · ${p.value.source==='stripe'?'Stripe canonical readback':'user-recorded, not provider verified'}</li>`).join('')}</ul>`:''
  if(v.harvestOpening){
   const opening=v.harvestOpening
   return `<article class="g-card" id="invoice-${e(r.id)}"><h3>Harvest invoice ${e(opening.reference)} · ${e(nameOf(d.engagements,v.engagementId))}</h3><p>Original issue ${e(opening.sourceIssueDate)} · Due ${e(v.dueDate)} · Gauge cutover ${e(opening.cutoverDate)}</p><p>Opening balance ${money(opening.openingMinor,v.currency)} · Open ${money(open,v.currency)} · Recorded receipts ${money(paid,v.currency)}</p><p><a class="g-link" href="/api/gauge/archives/${e(opening.archiveId)}">Download retained Harvest invoice</a></p>${receiptItems}${receiptForm}<a class="g-link" href="/api/gauge/history/invoices/${e(r.id)}">Invoice record history</a></article>`
  }
  const correctionItems=corrections.map(c=>{const x=c.value,label=correctionLabels[x.type]??x.type
   const detail=x.type==='void'?`${money(x.amountMinor,x.currency)} voided · ${money(x.reissueTotalMinor,x.currency)} reissued · ${money(x.writtenDownMinor,x.currency)} not reissued`:`${money(x.amountMinor,x.currency)} on ${(x.lines??[]).map((l:any)=>e(l.description??`line ${l.index+1}`)).join(', ')}`
   const review=x.status==='pending'?`<p><span class="g-chip g-chip--warn">Needs an independent approver</span> Prepared by another finance person; it changes nothing until another owner or finance person issues it.</p>${decision('invoice:correction-approve',`Issue ${label.toLowerCase()}`,c)}${decision('invoice:correction-withdraw','Withdraw',c,true,'quiet')}`:''
   return `<li id="correction-${e(c.id)}">${x.number?`${e(x.number)} · `:''}${e(label)} · ${e(x.date)} · ${detail} · ${e(x.status)} · ${e(x.reason)}${x.withdrawReason?` · withdrawn: ${e(x.withdrawReason)}`:''}${review}</li>`}).join('')
  const disputes=d.invoiceDisputes.filter(x=>x.value.invoiceId===r.id),openDispute=disputes.find(x=>x.value.status==='open')
  const issuedCredits=corrections.filter(c=>c.value.status==='issued'&&c.value.type!=='void').map(c=>({id:c.id,revision:'',value:{name:`${c.value.number} · ${money(c.value.amountMinor,v.currency)}`}}))
  const disputeItems=disputes.map(x=>`<li>${x.value.source==='client-portal'?'Submitted by client · ':''}${e(x.value.openedDate)} · ${money(x.value.amountMinor,v.currency)} disputed · ${e(x.value.reason)} · ${x.value.status==='open'?'open':`resolved ${e(x.value.resolvedDate)} (${e(outcomeLabels[x.value.outcome]??x.value.outcome)}): ${e(x.value.resolution)}`}</li>`).join('')
  const disputeForm=openDispute?`<details><summary>Resolve dispute</summary>${form('invoice:dispute-resolve','Resolve the open dispute',choices('outcome','Outcome',voided?['withdrawn','rejected']:Object.keys(outcomeLabels))+input('date','Resolution date',today,'date')+(voided?'':select('creditId','Credit note (when credited)',issuedCredits,undefined,true))+input('resolution','Resolution note'),openDispute,'Resolve dispute','g-bare')}</details>`:open>0?`<details><summary>Record a dispute</summary>${form('invoice:dispute','Record a client dispute',`<p>Flags the disputed part of what is open. It changes no amount, aging bucket or expected-cash month; resolve it by rejecting it, recording its withdrawal or naming the credit note issued for it.</p>`+input('date','Dispute date',today,'date')+amount('amountDollars',`Disputed amount (${v.currency})`,open)+input('reason','Reason'),r,'Record dispute','g-bare')}</details>`:''
  const lineRows=v.lines.map((l:any,i:number)=>({id:String(i),revision:'',value:{name:`${l.description??l.kind} · ${money(l.amountMinor,v.currency)}`}}))
  const creditForm=!voided&&!pendingVoid&&open>0?`<details><summary>Credit, discount or write off</summary>${form('invoice:credit','Issue a linked credit note',`<p>Credits named lines of this immutable invoice. The original and its sources stay unchanged and never return to billing. Pre-tax: no tax is reversed. Above the owner's review limit it waits for another owner or finance person.</p>`+choices('type','Correction type',['credit','discount','write-off'])+select('line','Invoice line',lineRows)+amount('amountDollars',`Credit amount (${v.currency})`,'')+input('date','Credit date',today,'date')+input('reason','Reason'),r,'Issue credit note','g-bare')}</details>`:''
  const voidForm=!voided&&!pendingVoid&&!paid&&!live.length?`<details><summary>Void and reissue</summary>${form('invoice:void','Void this unpaid invoice',`<p>Voids this invoice without changing it and reissues the valid balance as a new numbered invoice on the same packet. Lower or zero a line to leave that amount written down; no line can exceed its original amount, and nothing returns to billing.</p>`+v.lines.map((l:any,i:number)=>amount(`reissueLine${i}Dollars`,`Reissue ${l.description??l.kind} (${v.currency})`,l.amountMinor)).join('')+input('date','Void and reissue date',today,'date')+input('reason','Reason'),r,'Void and reissue','g-bare')}</details>`:''
  return `<article class="g-card" id="invoice-${e(r.id)}">${v.document?`<p><a class="g-link" href="/api/gauge/invoice-documents/${e(r.id)}">View invoice document and attachments</a></p>`:''}<h3>Invoice ${e(v.number)} · ${e((v.engagementIds??[v.engagementId]).map((id:string)=>nameOf(d.engagements,id)).join(' · '))}</h3>${v.autoIssue?`<p>Auto-issued under schedule revision ${e(v.autoIssue.scheduleNumber)} with consent from ${e(v.autoIssue.consentedByName??v.autoIssue.consentedBy)}. Period ${e(v.autoIssue.period.value.activeStart)}–${e(v.autoIssue.period.value.activeEnd)} · terms version ${e(v.autoIssue.termsVersion)} · allowance used ${v.autoIssue.allowanceUnit==='hours'?e(v.autoIssue.allowanceUsed/3600)+' hours':money(v.autoIssue.allowanceUsed,v.currency)}.</p>`:''}${v.reissueOf?`<p>Reissue of ${e(v.reissueOfNumber)} (void)</p>`:''}<p>Issued ${e(v.issueDate)} · Due ${e(v.dueDate)} · ${e(v.currency)} · ${e(state)}</p><p>Total ${money(v.totalMinor,v.currency)} · Credited ${money(credited,v.currency)} · Open ${money(open,v.currency)} · Recorded receipts ${money(paid,v.currency)}</p>${promise&&!voided?`<p>Latest recorded promise: ${e(promise.value.date)} · ${money(promise.value.amountMinor,v.currency)} · ${e(promise.value.reference)}. A past promised date is broken; overdue cash returns to the as-of month.</p>`:''}<details><summary>Immutable invoice and sources</summary><p>Bill to: ${e(v.billTo)}</p><p>Remit to: ${e(v.remitTo)}</p><p>Reference: ${e(v.reference)}</p><ul>${v.lines.map((l:any)=>`<li>${e(l.projectName??'')}${l.phaseKey?' · '+e(l.phaseKey):''} · ${e(l.description)} · ${money(l.amountMinor,v.currency)}${l.remainingMinor!=null?' · Remaining to bill '+money(l.remainingMinor,v.currency):''}${l.kind==='retainerPeriods'&&l.durationSeconds!=null?` · ${e(l.durationSeconds/3600)} hours × ${money(l.billRateMinor,v.currency)}/hour · included allowance used ${e((l.retainerBalance?.allocation??[]).filter((x:any)=>x.allowancePeriodId).reduce((n:number,x:any)=>n+x.quantity,0)/3600)} hours`:''} · approved revision ${e(l.sourceRevision)}</li>`).join('')}</ul><p>Pre-tax. Not sent; no tax calculation, payment link or provider verification.</p></details>${openDispute?`<p><span class="g-chip g-chip--warn">Disputed ${money(Math.min(openDispute.value.amountMinor,Math.max(0,open)),v.currency)}</span> since ${e(openDispute.value.openedDate)}: ${e(openDispute.value.reason)}</p>`:''}${correctionItems?`<h4>Linked corrections</h4><ul>${correctionItems}</ul>`:''}${receiptItems}${open>0?form('invoice:promise','Record payment promise',input('date','Promised receipt date',today,'date')+amount('amountDollars',`Promised amount (${v.currency})`,open)+input('reference','Promise reference'),r,'Record promise','g-bare'):''}${receiptForm}${creditForm}${voidForm}${disputeItems?`<h4>Disputes</h4><ul>${disputeItems}</ul>`:''}${disputeForm}${lateFeeControls(d,r,today,lateFeePreview)}<a class="g-link" href="/api/gauge/history/invoices/${e(r.id)}">Invoice record history</a></article>`
 }).join('')
 return `${bankStatements(d,today,report.agency.currency)}<section class="g-block" id="invoices"><h2>Issued invoices and recorded receipts</h2><p>Issued documents, linked credit notes and recorded receipts. Stripe outcomes are reconciled separately below; manual receipts remain user-recorded. Accounting sync and tax remain unavailable.</p>${issue||'<p>No approved packets awaiting issue.</p>'}${invoices||'<p>No invoices issued.</p>'}</section>${receiptsBlock(d,today)}${invoiceSettingsSection(report)}`
}
