import assert from 'node:assert/strict'
import { expect } from '@playwright/test'

export async function billingCaseJourney(h,browser,{client,person}){
 const {cmd,owner,state}=h
 const project=await cmd('save:engagements',{name:'Case billing project',clientId:client.id,leadId:person.id,members:[person.id],scope:'Approved expense recovery',timezone:'America/New_York'})
 const draft=async title=>{
  const expense=await cmd('expense:save',{engagementId:project.id,personId:person.id,date:'2026-10-08',description:title,amountMinor:10000,reimbursable:true})
  const approved=await cmd('expense:approve',await cmd('expense:submit',expense))
  return cmd('packet:create',{engagementId:project.id,title,sources:[`expenses:${approved.id}`]})
 }
 const ref=p=>`packets:${p.id}@${p.revision}`
 const issue=(p,reference)=>cmd('invoice:issue',{...p,issueDate:'2026-10-12',dueDate:'2026-11-11',billTo:'Client accounts payable',remitTo:'Agency operating account',reference})
 const firstDraft=await draft('Print costs')
 const draftCase=await cmd('case:open',{type:'billing-exception',title:'Draft print costs',sourceRef:ref(firstDraft),nextAction:'Wait for packet approval',dueAt:'2026-12-31T12:00:00-05:00',reason:'Packet is still a draft'})
 const packet=await cmd('packet:approve',firstDraft),other=await cmd('packet:approve',await draft('Shipping costs'))
 const context=await browser.newContext({ignoreHTTPSErrors:true})
 try{
  await context.addCookies(owner.split('; ').map(part=>{const at=part.indexOf('=');return {name:part.slice(0,at),value:part.slice(at+1),url:h.origin}}))
  const page=await context.newPage(),review=h.origin+'/app/review'
  await page.goto(review)
  const open=async(p,title)=>{
   const form=page.locator('form').filter({has:page.locator('[name=action][value="case:open"]')})
   await form.getByLabel('Case type').selectOption('billing-exception')
   await form.getByLabel('Case title').fill(title)
   await form.getByLabel('Exact current source').selectOption(ref(p))
   await form.getByLabel('Next action').fill('Review the invoice once issued')
   await form.getByLabel('Opening reason').fill('Approved packet awaiting invoice')
   await form.getByRole('button',{name:'Open case'}).click()
   await page.waitForURL('**/app/review?saved=1')
   return (await state()).data.operationalCases.find(r=>r.value.title===title)
  }
  const pending=await open(packet,'Awaiting print invoice'),stale=await open(other,'Awaiting shipping invoice')
  const card=(tab,row)=>tab.locator(`#case-${row.id}`)
  const preview=async(tab,row)=>{
   await tab.goto(review)
   const target=card(tab,row)
   await target.getByRole('button',{name:'Review invoice evidence'}).click()
   return target
  }
  const close=target=>target.getByRole('button',{name:'Close billing case'})
  const fillClosure=async target=>{
   await target.getByLabel('Close with this issued invoice.').check()
   await target.getByLabel('Closure reason').fill('Verified the issued billing document')
  }
  let target=await preview(page,pending)
  await expect(target.getByText('Awaiting an issued invoice for this exact approved billing packet.')).toBeVisible()
  await expect(close(target)).toHaveCount(0)

  const otherInvoice=await issue(other,'Shipping costs')
  target=await preview(page,pending)
  await expect(target.getByText('Awaiting an issued invoice for this exact approved billing packet.')).toBeVisible()
  await expect(close(target)).toHaveCount(0)
  assert.equal((await state()).data.operationalCases.find(r=>r.id===pending.id).value.status,'open')
  const staleTab=await context.newPage(),staleCard=await preview(staleTab,stale)
  await fillClosure(staleCard)
  const unrelatedFingerprint=await staleCard.locator('input[name="fingerprint"]').inputValue()
  await cmd('case:close',{id:pending.id,revision:pending.revision,fingerprint:unrelatedFingerprint,confirm:'close-with-issued-invoice',reason:'Invoice belongs to another packet'},owner,409)

  const invoice=await issue(packet,'Print costs')
  const draftProof=await cmd('case:preview-close',draftCase)
  assert.match(draftProof.hold,/exact approved packet revision/)
  target=await preview(page,pending)
  const proof=await cmd('case:preview-close',{id:pending.id,revision:pending.revision})
  const invoicePath=`/app/billing#invoice-${invoice.id}`,invoiceLabel=`Invoice ${proof.evidence.invoiceNumber}`
  await expect(target.getByRole('link',{name:invoiceLabel})).toHaveAttribute('href',invoicePath)
  assert.equal(proof.evidence.invoiceId,invoice.id)
  assert.equal(proof.evidence.packetRevision,packet.revision)
  const finance=await h.invite('invoice-case-finance')
  await cmd('grant',{operatorId:finance.id,personId:person.id,role:'finance',enabled:true})
  const confirmation={id:pending.id,revision:pending.revision,fingerprint:proof.fingerprint,confirm:'close-with-issued-invoice',reason:'Verified the issued billing document'}
  await cmd('case:preview-close',{id:pending.id,revision:pending.revision},finance.cookie,403)
  await cmd('case:close',confirmation,finance.cookie,403)
  await cmd('case:close',{...confirmation,fingerprint:'stale'},owner,409)
  for(const width of [1440,390]){
   await page.setViewportSize({width,height:1000})
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`FOLLOWUP-002 Review fits ${width}`)
  }
  await fillClosure(target)
  await close(target).click()
  await page.waitForURL('**/app/review?saved=1')
  await target.locator('summary',{hasText:'Case history'}).click()
  await target.getByRole('link',{name:invoiceLabel}).click()
  await page.waitForURL(h.origin+invoicePath)
  await expect(page.locator(`#invoice-${invoice.id}`).getByRole('heading',{name:new RegExp(invoiceLabel)})).toBeVisible()
  const after=(await state()).data
  const closed=after.operationalCases.find(r=>r.id===pending.id)
  assert.equal(closed.value.status,'closed')
  assert.equal(closed.value.completion.invoiceRevision,invoice.revision)
  assert.deepEqual(after.caseEvents.find(e=>e.value.caseId===pending.id&&e.value.type==='closed').value.completion,closed.value.completion)

  // Even a same-packet reissue cannot satisfy confirmation of the original invoice.
  await cmd('invoice:void',{...otherInvoice,date:'2026-10-13',reason:'Shipping adjustment',reissue:[{line:0,amountMinor:5000}]})
  const refused=staleTab.waitForResponse(r=>r.url()===h.origin+'/app/action'&&r.request().method()==='POST')
  await close(staleCard).click()
  assert.equal((await refused).status(),409)
  await expect(staleTab.getByText('The linked invoice was voided. This billing case remains open.')).toBeVisible()
  const current=await preview(staleTab,stale)
  await expect(current.getByText('The linked invoice was voided. This billing case remains open.')).toBeVisible()
  await expect(close(current)).toHaveCount(0)
  const final=(await state()).data
  assert(final.invoices.some(r=>r.value.reissueOf===otherInvoice.id&&r.value.packetId===other.id))
  assert.equal(final.operationalCases.find(r=>r.id===stale.id).value.status,'open')
  assert(!final.caseEvents.some(e=>e.value.caseId===stale.id&&e.value.type==='closed'))
 }finally{await context.close()}
 console.log('PASS FOLLOWUP-002 Review closes from exact approved packet issuance, retains the invoice link, and refuses unrelated or voided evidence at 1440 and 390')
}
