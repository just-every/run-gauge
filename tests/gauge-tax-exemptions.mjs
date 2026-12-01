import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
import {harness} from './gauge-harness.mjs'
import {pdfLines} from './fixtures/report-downloads.mjs'

const timezone = 'America/New_York'
const h = await harness({currency: 'USD', timezone})
let browser
try {
 const {cmd, request, state} = h
 const person = await cmd('save:people', {name: 'Certificate reviewer', timezone})
 const finance = await h.invite('exemption-finance')
 const staff = await h.invite('exemption-staff')
 await cmd('grant', {operatorId: finance.id, personId: person.id, role: 'finance', enabled: true})
 await cmd('grant', {operatorId: staff.id, personId: person.id, role: 'staff', enabled: true})
 const client = await cmd('save:clients', {name: 'Certificate client', exemptions: ['Legacy reference only'], paymentTermsDays: 0})
 const otherClient = await cmd('save:clients', {name: 'Another client'})
 const project = await cmd('save:engagements', {name: 'Exemption project', clientId: client.id, leadId: person.id, members: [person.id], scope: 'Reviewed work', timezone})
 const certificate = {reference: 'CERT-NY-42', jurisdiction: 'New York', validFrom: '2026-10-01', validThrough: '2026-10-15'}
 const reviewInput = {...client, ...certificate}
 await cmd('client:exemption-review', reviewInput, staff.cookie, 403)
 await cmd('client:exemption-review', {...reviewInput, validThrough: '2026-09-30'}, finance.cookie, 400)
 await cmd('client:exemption-review', {...reviewInput, validThrough: '2026-10-32'}, finance.cookie, 400)

 const packetFor = async title => {
  const expense = await cmd('expense:save', {engagementId: project.id, personId: person.id, date: '2026-10-01', description: title, amountMinor: 12500, reimbursable: true})
  const approved = await cmd('expense:approve', await cmd('expense:submit', expense))
  return cmd('packet:approve', await cmd('packet:create', {engagementId: project.id, title, sources: [`expenses:${approved.id}`]}))
 }
 const packet = await packetFor('Certificate evidence')
 const issueInput = (packet, issueDate, revision) => ({
  ...packet, issueDate, dueDate: issueDate, billTo: 'Certificate client', remitTo: 'Agency', reference: 'October services', exemptionClientRevision: revision,
 })
 assert.match((await cmd('invoice:issue', issueInput(packet, '2026-10-15', client.revision), finance.cookie, 409)).error, /no reviewed sales-tax exemption/)

 browser = await chromium.launch({headless: true, args: ['--use-mock-keychain', '--password-store=basic']})
 const context = await browser.newContext({ignoreHTTPSErrors: true, viewport: {width: 390, height: 1000}})
 await context.addCookies(finance.cookie.split('; ').map(part => {
  const at = part.indexOf('=')
  return {name: part.slice(0, at), value: part.slice(at + 1), url: h.origin}
 }))
 const page = await context.newPage()
 await page.goto(h.origin + `/app/engagements?edit=${client.id}`)
 await page.getByLabel('Certificate reference', {exact: true}).fill(certificate.reference)
 await page.getByLabel('Tax jurisdiction').fill(certificate.jurisdiction)
 await page.getByLabel('Valid from', {exact: true}).fill(certificate.validFrom)
 await page.getByLabel('Valid through', {exact: true}).fill(certificate.validThrough)
 await page.getByRole('button', {name: 'Save reviewed exemption'}).click()
 await page.waitForURL(`**/app/engagements?edit=${client.id}&saved=1`)
 assert.equal(await page.getByLabel('Certificate reference', {exact: true}).inputValue(), certificate.reference)
 assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
 const reviewed = (await state(finance.cookie)).data.clients.find(row => row.id === client.id)
 assert.equal(reviewed.value.salesTaxExemption.reviewedBy, finance.id)
 assert.equal((await state(staff.cookie)).data.clients.find(row => row.id === client.id).value.salesTaxExemption, undefined)
 const reviewedOther = await cmd('client:exemption-review', {...otherClient, ...certificate, reference: 'OTHER-CLIENT'}, finance.cookie)
 await cmd('client:exemption-review', reviewInput, finance.cookie, 409)
 assert.match((await cmd('invoice:issue', issueInput(packet, '2026-10-15', reviewedOther.revision), finance.cookie, 409)).error, /client changed/)
 assert.match((await cmd('invoice:issue', issueInput(packet, '2026-09-30', reviewed.revision), finance.cookie, 409)).error, /not yet valid/)

 await page.goto(h.origin + '/app/billing')
 const issueCard = page.locator('#invoices details').filter({has: page.locator(`input[name="id"][value="${packet.id}"]`)})
 await issueCard.locator('summary').click()
 assert.match(await issueCard.innerText(), /CERT-NY-42 · New York · valid 2026-10-01 through 2026-10-15/)
 await issueCard.getByLabel('Apply reviewed sales-tax exemption').check()
 await issueCard.getByLabel('Issue date', {exact: true}).fill(certificate.validThrough)
 await issueCard.getByLabel('Due date under saved client terms').fill(certificate.validThrough)
 await issueCard.getByLabel('Remit to', {exact: true}).fill('Agency')
 await issueCard.getByLabel('PO or billing reference').fill('October services')
 await issueCard.getByRole('button', {name: 'Issue invoice', exact: true}).click()
 await page.waitForURL('**/app/billing?saved=1')

 const original = (await state()).data.invoices.find(row => row.value.packetId === packet.id)
 const path = `/api/gauge/invoice-documents/${original.id}`
 const download = async format => {
  const response = await request(path + '?format=' + format, finance.cookie)
  assert.equal(response.status, 200)
  return response
 }
 const originalDocument = await (await download('json')).json()
 const originalPdf = Buffer.from(await (await download('pdf')).arrayBuffer())
 assert.deepEqual(originalDocument.document.taxExemption, certificate)
 assert.match((await pdfLines(originalPdf)).join(''), /CERT-NY-42 · New York · valid 2026-10-01 through 2026-10-15/)
 assert.equal(originalDocument.document.totalMinor, 12500)
 assert.equal(original.value.taxBasis, 'pre-tax')
 assert.equal((await request(path + '?format=json', staff.cookie)).status, 403)
 await page.goto(h.origin + path)
 assert.match(await page.locator('#invoice-document').innerText(), /CERT-NY-42 · New York · valid 2026-10-01 through 2026-10-15/)
 await page.setViewportSize({width: 1440, height: 1000})
 assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))

 const laterPacket = await packetFor('New invoice after expiry')
 const expired = await cmd('invoice:issue', issueInput(laterPacket, '2026-10-16', reviewed.revision), finance.cookie, 409)
 assert.match(expired.error, /has expired/)
 assert(!(await state()).data.invoices.some(row => row.value.packetId === laterPacket.id))

 const edited = await cmd('save:clients', {...reviewed, name: 'Renamed certificate client'}, finance.cookie)
 assert.deepEqual((await state()).data.clients.find(row => row.id === client.id).value.salesTaxExemption, reviewed.value.salesTaxExemption)
 const replacement = await cmd('client:exemption-review', {...edited, ...certificate, reference: 'CERT-NJ-99', jurisdiction: 'New Jersey', validThrough: '2026-12-31'}, finance.cookie)
 assert.match((await cmd('invoice:issue', issueInput(laterPacket, '2026-10-16', reviewed.revision), finance.cookie, 409)).error, /client changed/)
 const credit = await cmd('invoice:credit', {id: original.id, revision: original.revision, date: '2026-10-20', line: 0, amountMinor: 2500, reason: 'Partial refund'}, finance.cookie)
 const staffHistory = await (await request(`/api/gauge/history/clients/${client.id}`, staff.cookie)).json()
 assert(staffHistory.history.some(row => row.revision === reviewed.revision))
 assert(staffHistory.history.every(row => row.value.salesTaxExemption === undefined))
 const credited = (await state()).data.invoiceCorrections.find(row => row.id === credit.id)
 assert.equal(credited.value.status, 'issued')
 assert.equal(credited.value.invoiceRevision, original.revision)
 assert.deepEqual(credited.value.taxExemption, certificate)
 await page.goto(h.origin + '/app/billing')
 assert.match(await page.locator(`#correction-${credit.id}`).innerText(), /CERT-NY-42 · New York · valid 2026-10-01 through 2026-10-15/)

 const second = await cmd('invoice:issue', issueInput(laterPacket, '2026-10-16', replacement.revision), finance.cookie)
 const voidInput = {date: '2026-10-21', reissue: [{line: 0, amountMinor: 12500}], reason: 'Correct the invoice date'}
 const expiredReissue = await cmd('invoice:void', {...second, ...voidInput, date: '2027-01-01', exemptionClientRevision: replacement.revision}, finance.cookie, 409)
 assert.match(expiredReissue.error, /has expired/)
 await cmd('client:exemption-review', {...replacement, clearExemption: true}, finance.cookie)
 const voided = await cmd('invoice:void', {...second, ...voidInput}, finance.cookie)
 const afterVoid = (await state()).data
 const voidRecord = afterVoid.invoiceCorrections.find(row => row.id === voided.id)
 assert.equal(voidRecord.value.taxExemption.reference, 'CERT-NJ-99')
 const reissue = afterVoid.invoices.find(row => row.id === voidRecord.value.reissueInvoiceId)
 assert.equal(reissue.value.document.taxExemption, undefined, 'A new invoice cannot inherit a cleared review')

 const currentClient = afterVoid.clients.find(row => row.id === client.id)
 const newCertificate = {...certificate, reference: 'CERT-NJ-100', jurisdiction: 'New Jersey', validThrough: '2026-12-31'}
 const newReview = await cmd('client:exemption-review', {...currentClient, ...newCertificate}, finance.cookie)
 await page.goto(h.origin + '/app/billing')
 const voidCard = page.locator(`#invoice-${reissue.id} details`).filter({has: page.getByText('Void and reissue', {exact: true})}).first()
 await voidCard.locator('summary').click()
 await voidCard.getByLabel('Void and reissue date').fill('2026-10-22')
 const exemptionChoice = voidCard.getByLabel('Apply reviewed sales-tax exemption')
 assert.equal(await exemptionChoice.isChecked(), false)
 await exemptionChoice.check()
 await voidCard.getByLabel('Reason', {exact: true}).fill('Apply the current exemption on reissue')
 await voidCard.getByRole('button', {name: 'Void and reissue', exact: true}).click()
 await page.waitForURL('**/app/billing?saved=1')
 const reissuedWithReview = (await state()).data.invoices.find(row => row.value.reissueOf === reissue.id)
 assert.deepEqual(reissuedWithReview.value.document.taxExemption, newCertificate)

 await cmd('approval:limit', {reviewAboveMinor: 1000, reason: 'Review reissue write-downs'})
 const pending = await cmd('invoice:void', {...reissuedWithReview, ...voidInput, date: '2026-10-23', reissue: [{line: 0, amountMinor: 10000}], exemptionClientRevision: newReview.revision}, finance.cookie)
 const pendingRow = (await state()).data.invoiceCorrections.find(row => row.id === pending.id)
 assert.equal(pendingRow.value.status, 'pending')
 assert.deepEqual(pendingRow.value.reissueTaxExemption, newCertificate)
 await cmd('client:exemption-review', {...newReview, clearExemption: true}, finance.cookie)
 assert.match((await cmd('invoice:correction-approve', pending, h.owner, 409)).error, /client changed/)
 const afterStaleApproval = (await state()).data
 assert.equal(afterStaleApproval.invoiceCorrections.find(row => row.id === pending.id).value.status, 'pending')
 assert(!afterStaleApproval.invoices.some(row => row.value.reissueOf === reissuedWithReview.id))

 assert.deepEqual((await state()).data.invoices.find(row => row.id === original.id), original)
 assert.deepEqual(await (await download('json')).json(), originalDocument)
 assert.deepEqual(Buffer.from(await (await download('pdf')).arrayBuffer()), originalPdf)
 console.log('PASS INVOICE-005 finance review, exact client scope, expired and stale refusals, immutable invoice and credit evidence, and distinct reissue review')
} finally {
 await browser?.close()
 await h.dispose()
}
