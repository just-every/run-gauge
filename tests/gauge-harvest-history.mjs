import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import { harness } from './gauge-harness.mjs'
import { workbook } from './fixtures/harvest-workbook.mjs'

// MIGRATE-002: source raw/rounded time, historical rates, invoice and approval/lock evidence
// through native preview, apply, state, retained originals, billing refusal and browser doors.
const h = await harness({ currency: 'USD', timezone: 'America/New_York', now: '2026-12-01T16:00:00Z' })
let browser
try {
 const { cmd, state, request, owner } = h
 const pack = {
  manifest: { namespace: 'harvest-history', currency: 'USD', timezone: 'America/New_York', units: 'decimal-hours', coverage: 'all-time', projectLeads: { launch: 'ada' }, projectMembers: { launch: ['ada'] },
   rates: { ada: [{ effective: '2026-09-10', costMinor: 5000, billMinor: 17500 }, { effective: '2026-09-01', costMinor: 4000, billMinor: 10000 }] },
   reconciliation: { 'northstar/2026-09': { count: 2, seconds: 11196, amountMinor: 40000 } },
   timeReconciliation: { 'northstar/2026-09': { count: 2, rawSeconds: 11196, billableSeconds:11700, billingSeconds: 11700, billedSeconds: 7596, unbilledSeconds: 3600, costMinor: 13440, billMinor: 40000 } } },
  files: {
   'clients.csv': 'Client ID,Client\nnorthstar,Northstar Studio\n',
   'people.csv': 'Person ID,Name,Contractor\nada,Ada Ruiz,No\n',
   'projects.csv': 'Project ID,Client ID,Project,Notes\nlaunch,northstar,Autumn launch,Identity and launch delivery\n',
   'time.csv': 'Time Entry ID,Person ID,Project ID,Date,Hours,Rounded Hours,Task,Billable?,Invoiced?,Invoice ID,Approved?,Locked?,Notes\nbrand,ada,launch,2026-09-04,2.11,2.25,Brand design,Yes,Yes,INV-204,Yes,Yes,Approved identity concepts\nweb,ada,launch,2026-09-11,1,1,Web delivery,Yes,No,,No,No,Accessible launch page\n',
  },
 }
 const referenceManifest=JSON.parse(await readFile('tests/fixtures/harvest/manifest.json','utf8'))
 pack.manifest.sourceCoverage=referenceManifest.sourceCoverage
 pack.manifest.finance=referenceManifest.finance
 Object.assign(pack.manifest.finance.columns.invoices,{reference:'number',dueDate:'dueDate',projectId:'projectId'})
 pack.files['finance.json']=JSON.stringify({expenses:[],estimates:[],retainers:[],invoices:[
  {id:'INV-204',number:'204-A',clientId:'northstar',projectId:'launch',date:'2026-09-30',dueDate:'2026-10-30',amountMinor:22500,paidMinor:5000,outstandingMinor:17500,currency:'USD',sourceMemo:'Keep this unmapped field in the original'},
  {id:'INV-205',number:'205-A',clientId:'northstar',projectId:'launch',date:'2026-10-04',dueDate:'2026-11-03',amountMinor:1500,paidMinor:1500,outstandingMinor:0,currency:'USD'},
 ],payments:[
  {id:'synthetic-gauge-payment-1',invoiceId:'INV-204',date:'2026-10-02',amountMinor:5000,currency:'USD'},
  {id:'synthetic-gauge-payment-2',invoiceId:'INV-205',date:'2026-10-20',amountMinor:1500,currency:'USD'},
 ]})
 pack.manifest.sourceCoverage.invoices.count=2;pack.manifest.sourceCoverage.payments.count=2
 const zero={expenseMinor:0,estimateMinor:0,invoiceMinor:0,invoicePaidMinor:0,paidMinor:0,outstandingMinor:0,openingMinor:0,allowanceMinor:0,usedMinor:0,closingMinor:0,carryInMinor:0,carryOutMinor:0}
 pack.manifest.finance.controls={counts:{expenses:0,estimates:0,invoices:2,payments:2,retainers:0},financial:{'northstar/2026-09/USD':{...zero,invoiceMinor:22500,invoicePaidMinor:5000,outstandingMinor:17500},'northstar/2026-10/USD':{...zero,invoiceMinor:1500,invoicePaidMinor:1500,paidMinor:6500}}}
 pack.manifest.sourceCoverage.time.count=2
 const rows = pack.files['time.csv'].trimEnd().split('\n').map(line => line.split(','))
 rows[1][3] = 46269 // 2026-09-04 in the Excel 1900 date system.
 rows[1][4] = 2.11; rows[1][5] = 2.25; rows[2][4] = 1; rows[2][5] = 1
 rows[2][9] = undefined // Sparse optional invoice reference.
 rows[1][12] = { value: rows[1][12], type: 'inlineStr' }
 rows.splice(2, 0, []) // Original workbook row 4 remains row 4 after a blank row.
 const bytes = workbook(rows, { extraSheets: [{ name: 'Summary', rows: [['Not detailed time']] }] })
 const xlsx = structuredClone(pack); delete xlsx.files['time.csv']
 xlsx.manifest.timeWorksheet = 'Detailed time'; xlsx.workbook = { base64: bytes.toString('base64') }
 const xlsxPreview = await cmd('import:preview', { package: xlsx })
 assert(xlsxPreview.omissions.some(reason=>reason.includes('Unmapped finance fields')))
 assert.deepEqual(xlsxPreview.timeControls, pack.manifest.timeReconciliation, 'MIGRATE-002 XLSX controls match independent report')
 assert.deepEqual(xlsxPreview.timeSources, ['brand', 'web'].map((sourceId, i) => ({ sourceId, location: { artifact: 'time.xlsx', row: [2, 4][i], pointer: 'Detailed time' } })), 'MIGRATE-002 worksheet and original row locations')
 const modern = structuredClone(xlsx), modernRows = structuredClone(rows)
 modernRows[0][3] = 'Work day'; modernRows[1][3] = 44807
 modern.manifest.columns = { time: { date: 'Work day' } }
 modern.workbook.base64 = workbook(modernRows, { date1904: true }).toString('base64')
 assert.deepEqual((await cmd('import:preview', { package: modern })).timeControls, pack.manifest.timeReconciliation, 'MIGRATE-002 Excel 1904 dates and mapped date header')
 const changedWorkbook = structuredClone(xlsx), changedRows = structuredClone(rows); changedRows[1][9] = 'INV-205'
 changedWorkbook.workbook.base64 = workbook(changedRows).toString('base64')
 await cmd('import:create', { package: changedWorkbook, fingerprint: xlsxPreview.fingerprint }, owner, 409)
 for (const [label, alter] of [
  ['missing worksheet', p => { delete p.manifest.timeWorksheet }],
  ['wrong worksheet', p => { p.manifest.timeWorksheet = 'Absent' }],
  ['conflicting time formats', p => { p.files['time.csv'] = pack.files['time.csv'] }],
  ['formula', p => { p.workbook.base64 = workbook(rows, { formula: { E2: '1+1.11' } }).toString('base64') }],
  ['invalid Excel leap date', p => { const changed = structuredClone(rows); changed[1][3] = 60; p.workbook.base64 = workbook(changed).toString('base64') }],
  ['expanded ZIP limit', p => { p.workbook.base64 = workbook(rows, { extraFiles: { 'large.xml': 'x'.repeat(8 * 1024 * 1024 + 1) } }).toString('base64') }],
  ['compressed size limit', p => { p.workbook.base64 = Buffer.alloc(2 * 1024 * 1024 + 1).toString('base64') }],
  ['independent controls', p => { p.manifest.timeReconciliation['northstar/2026-09'].rawSeconds-- }],
 ]) {
  const invalid = structuredClone(xlsx); alter(invalid)
  await cmd('import:preview', { package: invalid }, owner, 400)
  assert.equal((await state()).data.time.length, 0, `MIGRATE-002 ${label} refuses without writes`)
 }
 const preview = await cmd('import:preview', { package: pack })
 assert.deepEqual(preview.timeControls, pack.manifest.timeReconciliation)
 assert.equal((await state()).data.time.length, 0, 'MIGRATE-002 preview makes no native writes')
 const bad = structuredClone(pack); bad.manifest.timeReconciliation['northstar/2026-09'].billingSeconds--
 await cmd('import:preview', { package: bad }, owner, 400)
 const missing = structuredClone(pack); delete missing.manifest.timeReconciliation
 await cmd('import:preview', { package: missing }, owner, 400)
 const duplicate = structuredClone(pack); duplicate.manifest.rates.ada[0].effective = '2026-09-01'
 await cmd('import:preview', { package: duplicate }, owner, 400)
 const uncovered = structuredClone(pack); uncovered.manifest.rates.ada = [{ effective: '2026-09-05', costMinor: 4000, billMinor: 10000 }]
 await cmd('import:preview', { package: uncovered }, owner, 400)
 const fraction = structuredClone(pack); fraction.files['time.csv'] = fraction.files['time.csv'].replace('2.11,2.25', '2.11,2.111111')
 await cmd('import:preview', { package: fraction }, owner, 400)
 await cmd('import:preview', { package: { manifest: pack.manifest, files: {}, archives: [{ name: 'historical-invoice.pdf', mediaType: 'application/pdf', base64: Buffer.from('%PDF-1.4\n%%EOF').toString('base64') }] } }, owner, 400)
 const changed = structuredClone(pack); changed.files['time.csv'] = changed.files['time.csv'].replace('INV-204', 'INV-205')
 await cmd('import:create', { package: changed, fingerprint: preview.fingerprint }, owner, 409)

 // Exercise the actual upload/preview/apply path with the same independent source report.
 browser = await chromium.launch({ headless: true, args: ['--use-mock-keychain', '--password-store=basic'] })
 const context = await browser.newContext({ ignoreHTTPSErrors: true }), page = await context.newPage()
 await context.addCookies(owner.split('; ').map(part => { const i = part.indexOf('='); return { name: part.slice(0, i), value: part.slice(i + 1), url: h.origin } }))
 await page.goto(h.origin + '/app/imports')
 const [guideResponse] = await Promise.all([page.waitForNavigation(), page.getByRole('link', { name: 'Read the move-in guide' }).click()])
 assert.equal(guideResponse.status(), 200)
 for (const width of [1440, 390]) {
  await page.setViewportSize({ width, height: 1100 })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `MIGRATE-002 guide fits ${width}`)
  if (process.env.GAUGE_HARVEST_SHOTS) {
   await mkdir(process.env.GAUGE_HARVEST_SHOTS, { recursive: true })
   // Read the changed workbook section in the public guide, without changing its document.
   await page.evaluate(() => { const pre = document.querySelector('pre'), node = pre.firstChild, index = node.textContent.indexOf('XLSX time uses'); const range = document.createRange(); range.setStart(node, index); range.setEnd(node, index + 1); window.scrollBy(0, range.getBoundingClientRect().top - 100) })
   await page.screenshot({ path: `${process.env.GAUGE_HARVEST_SHOTS}/harvest-guide-${width}.png` })
  }
 }
 await page.getByRole('link', { name: 'Back to imports' }).click()
 await page.getByLabel('Harvest files: clients, people and projects CSV; time CSV or XLSX; finance.json (Forecast optional)', { exact: true }).setInputFiles(Object.entries(xlsx.files).map(([name, content]) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(content) })).concat({ name: 'time.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: bytes }))
 await page.getByLabel('Manifest, as described in the move-in guide').fill(JSON.stringify(xlsx.manifest))
 for (const width of [1440, 390]) {
  await page.setViewportSize({ width, height: 1100 })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `MIGRATE-002 upload fits ${width}`)
  if (process.env.GAUGE_HARVEST_SHOTS) await page.getByRole('heading', { name: 'Preview source package' }).locator('..').screenshot({ path: `${process.env.GAUGE_HARVEST_SHOTS}/harvest-upload-${width}.png` })
 }
 await page.getByRole('button', { name: 'Preview', exact: true }).click()
 assert(await page.getByRole('heading', { name: 'Source time controls' }).isVisible())
 assert.match(await page.locator('main').innerText(), /Source time controls/)
 const shots = process.env.GAUGE_HARVEST_SHOTS
 const capture = async name => {
  for (const width of [1440, 390]) {
   await page.setViewportSize({ width, height: 1100 })
   assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `MIGRATE-002 ${name} fits ${width}`)
   if (shots) { await mkdir(shots, { recursive: true }); await page.getByRole('heading', { name: name === 'harvest-preview' ? 'Reconciled preview' : 'Recorded work', exact: true }).locator('..').screenshot({ path: `${shots}/${name}-${width}.png` }) }
  }
 }
 await capture('harvest-preview')
 await page.getByRole('button', { name: 'Apply first bounded batch' }).click()
 const workbookOriginalsPath = await page.getByRole('link', { name: 'Download retained originals and manifest' }).first().getAttribute('href')
 const jobId=workbookOriginalsPath.split('/').at(-1)
 let job=await cmd('import:read',{id:jobId})
 while(job.state==='applying')job=await cmd('import:resume',{id:jobId})
 assert.equal(job.state,'completed')
 let data = await state()
 assert.equal(data.data.time.length, 2)
 const brand = data.data.time.find(r => r.value.source.externalId === 'brand'), web = data.data.time.find(r => r.value.source.externalId === 'web')
 assert.equal(brand.value.durationSeconds, 7596); assert.equal(brand.value.source.rawSeconds, 7596); assert.equal(brand.value.source.billingSeconds, 8100)
 assert.equal(brand.value.source.invoiceId, 'INV-204'); assert.equal(brand.value.source.billed, true)
 assert.equal(brand.value.source.approved, true); assert.equal(brand.value.source.locked, true)
 assert.equal(brand.value.status, 'draft'); assert.equal(brand.value.start, null); assert.equal(brand.value.end, null)
 assert.equal(brand.value.source.rateEffective, '2026-09-01'); assert.equal(brand.value.source.billMinor, 22500); assert.equal(brand.value.source.costMinor, 8440)
 assert.equal(web.value.source.rateEffective, '2026-09-10'); assert.equal(web.value.source.billMinor, 17500); assert.equal(web.value.source.costMinor, 5000)
 assert.deepEqual(data.data.rates.map(r => r.value.effective).sort(), ['2026-09-01', '2026-09-10'])
 await page.goto(h.origin + '/app/time?from=2026-09-01&to=2026-09-30')
 assert.match(await page.getByRole('heading', { name: 'Recorded work' }).locator('..').innerText(), /INV-204/)
 await capture('harvest-time')
 // A reimport with unchanged source identity cannot duplicate historical work.
 const again = await cmd('import:preview', { package: pack })
 let replay = await cmd('import:create', { package: pack, fingerprint: again.fingerprint })
 while (['queued', 'applying'].includes(replay.state)) replay = await cmd('import:resume', { id: replay.id })
 assert.equal((await state()).data.time.length, 2)
 const relabelled = structuredClone(pack)
 for(const coverage of Object.values(relabelled.manifest.sourceCoverage))coverage.account='synthetic-different-harvest-account'
 const relabelledPreview=await cmd('import:preview',{package:relabelled})
 let relabelledJob=await cmd('import:create',{package:relabelled,fingerprint:relabelledPreview.fingerprint})
 while(['queued','applying'].includes(relabelledJob.state))relabelledJob=await cmd('import:resume',{id:relabelledJob.id})
 assert.equal(relabelledJob.state,'completed')

 // Source billing flags still refuse re-billing after ordinary native review; source rounding never replaces actual time.
 const engagement = data.data.engagements[0]
 await cmd('budget:approve', await cmd('save:budgets', { engagementId: engagement.id, mode: 'hourly', amountMinor: 100000, effortSeconds: 14400, roundingSeconds: 1, reason: 'Native review of imported history' }))
 const approved = await cmd('time:approve', await cmd('time:submit', brand))
 await cmd('packet:create', { engagementId: engagement.id, title: 'Duplicate historical billing refused', sources: [`time:${brand.id}`] }, owner, 400)
 data = await state()
 const final = data.data.time.find(r => r.id === approved.id)
 assert.equal(final.value.economics.billMinor, 21100); assert.equal(final.value.durationSeconds, 7596)
 assert.equal(final.value.source.billMinor, 22500); assert.equal(final.value.source.billingSeconds, 8100)
 const history = await (await request(`/api/gauge/history/time/${brand.id}`, owner)).json()
 assert(JSON.stringify(history).includes('INV-204'))
 const originals = await request(workbookOriginalsPath, owner)
 assert.equal(originals.status, 200)
 const retained = await originals.json(), timeOriginal = retained.find(r => r.name === 'time.xlsx')
 assert.deepEqual(Buffer.from(timeOriginal.original.base64, 'base64'), bytes, 'MIGRATE-002 exact binary workbook custody')
 const afterEdit = await cmd('import:preview', { package: xlsx })
 await cmd('import:create', { package: xlsx, fingerprint: afterEdit.fingerprint }, owner, 409)
 assert.deepEqual((await state()).data.time.find(r => r.id === final.id), final, 'Reimport preserves later native approval')
 await page.goto(h.origin + '/app/imports')
 const comparison={jobId,cutoverDate:'2026-11-01',invoiceCount:1,invoiceMinor:1500,paymentCount:2,paymentMinor:6500}
 const compare='import:harvest:cutover-preview',adopt='import:harvest:cutover-adopt'
 const finance=await h.invite('cutover-finance')
 await cmd('grant',{operatorId:finance.id,personId:data.data.people[0].id,role:'finance',enabled:true})
 const staff=await h.invite('cutover-staff')
 await cmd('grant',{operatorId:staff.id,personId:data.data.people[0].id,role:'staff',enabled:true})
 await cmd(compare,comparison,staff.cookie,403)
 const earlier=await cmd(compare,{...comparison,cutoverDate:'2026-10-01',invoiceMinor:22500,paymentCount:0,paymentMinor:0},finance.cookie)
 assert(earlier.candidates[0].problems.includes('Harvest has payment activity on or after cutover.'))
 const canAdopt=await cmd(compare,comparison,finance.cookie)
 assert.equal(canAdopt.canAdopt,true,JSON.stringify(canAdopt.candidates))
 assert.deepEqual(canAdopt.totals,{invoiceCount:1,invoiceMinor:1500,paymentCount:2,paymentMinor:6500})
 assert.deepEqual(canAdopt.candidates.map(c=>[c.invoiceId,c.reference,c.openingMinor]),[['INV-204','204-A',17500]])
 const decision={...comparison,invoiceId:'INV-204',fingerprint:canAdopt.candidates[0].fingerprint,confirm:'adopt-harvest-opening',reason:'Move reviewed October balances to Gauge'}
 await cmd(adopt,decision,finance.cookie,403)
 assert.equal((await h.post('/api/gauge/command',{action:compare,...comparison})).status,401)
 await cmd(adopt,{...decision,fingerprint:'stale'},owner,409)
 const mismatch=await cmd(compare,{...comparison,paymentMinor:6499})
 assert.equal(mismatch.canAdopt,false)
 const blocked=await cmd(adopt,{...decision,paymentMinor:6499,fingerprint:mismatch.candidates[0].fingerprint},owner,409)
 assert.match(blocked.error,/totals differ/)
 assert.equal((await state()).data.invoices.length,0)

 const unmapped=structuredClone(xlsx)
 unmapped.manifest.namespace='harvest-cutover-unmapped-reference'
 for(const coverage of Object.values(unmapped.manifest.sourceCoverage))coverage.account='synthetic-unmapped-reference'
 delete unmapped.manifest.finance.columns.invoices.reference
 const unmappedPreview=await cmd('import:preview',{package:unmapped},finance.cookie)
 let unmappedJob=await cmd('import:create',{package:unmapped,fingerprint:unmappedPreview.fingerprint},finance.cookie)
 while(unmappedJob.state==='applying')unmappedJob=await cmd('import:resume',{id:unmappedJob.id},finance.cookie)
 assert.equal(unmappedJob.state,'completed')
 const unmappedComparison=await cmd(compare,{...comparison,jobId:unmappedJob.id})
 assert.equal(unmappedComparison.canAdopt,false)
 assert.deepEqual(unmappedComparison.findings,[])
 const [unmappedInvoice]=unmappedComparison.candidates
 assert.equal(unmappedInvoice.reference,null)
 assert.match(unmappedInvoice.problems.join(' '),/Map the original Harvest invoice reference/)
 await cmd(adopt,{...decision,jobId:unmappedJob.id,fingerprint:unmappedInvoice.fingerprint},owner,409)

 // A complete comparison month can still omit earlier payments on an open invoice.
 const shortened=structuredClone(xlsx)
 shortened.manifest.namespace='harvest-cutover-short-payment-history'
 for(const coverage of Object.values(shortened.manifest.sourceCoverage))coverage.account='synthetic-short-payment-history'
 const paymentCoverage=shortened.manifest.sourceCoverage.payments
 paymentCoverage.historyRange.from='2026-10-01'
 paymentCoverage.windows[0].from='2026-10-01'
 const shortenedPreview=await cmd('import:preview',{package:shortened})
 assert.equal(shortenedPreview.canApply,true,'The original payment capture reconciles within its declared range')
 let shortenedJob=await cmd('import:create',{package:shortened,fingerprint:shortenedPreview.fingerprint})
 while(shortenedJob.state==='applying')shortenedJob=await cmd('import:resume',{id:shortenedJob.id})
 assert.equal(shortenedJob.state,'completed')
 const shortenedComparison=await cmd(compare,{...comparison,jobId:shortenedJob.id},finance.cookie)
 assert.deepEqual(shortenedComparison.totals,canAdopt.totals)
 assert.deepEqual(shortenedComparison.findings,[],'The full comparison month itself reconciles')
 assert.equal(shortenedComparison.canAdopt,false)
 const [held]=shortenedComparison.candidates
 assert.equal(held.invoiceId,'INV-204')
 const missingHistory=/Harvest payment history starts on 2026-10-01.*original invoice date, 2026-09-30/
 assert.match(held.problems.join(' '),missingHistory)
 const incomplete=await cmd(adopt,{...decision,jobId:shortenedJob.id,fingerprint:held.fingerprint},owner,409)
 assert.match(incomplete.error,missingHistory)
 assert.equal((await state()).data.invoices.length,0)

 await page.reload()
 await page.getByLabel('Completed Harvest import').selectOption(shortenedJob.id)
 await page.getByLabel('Cutover date (first day after the comparison month)',{exact:true}).fill(comparison.cutoverDate)
 await page.getByLabel('Shadow invoice count').fill('1')
 await page.getByLabel('Shadow invoice total (USD)').fill('15.00')
 await page.getByLabel('Shadow payment count').fill('2')
 await page.getByLabel('Shadow payment total (USD)').fill('65.00')
 await page.getByRole('button',{name:'Compare month'}).click()
 assert.match(await page.locator('#harvest-cutover').innerText(),missingHistory)
 assert.equal(await page.getByRole('button',{name:'Adopt opening balance'}).count(),0)

 await page.getByLabel('Completed Harvest import').selectOption(jobId)
 await page.getByLabel('Cutover date (first day after the comparison month)',{exact:true}).fill(comparison.cutoverDate)
 await page.getByLabel('Shadow invoice count').fill('1')
 await page.getByLabel('Shadow invoice total (USD)').fill('15.00')
 await page.getByLabel('Shadow payment count').fill('2')
 await page.getByLabel('Shadow payment total (USD)').fill('64.99')
 await page.getByRole('button',{name:'Compare month'}).click()
 assert.match(await page.locator('#harvest-cutover').innerText(),/totals differ/)
 assert.equal(await page.getByRole('button',{name:'Adopt opening balance'}).count(),0)
 await page.getByLabel('Shadow payment total (USD)').fill('65.00')
 await page.getByRole('button',{name:'Compare month'}).click()
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:1100})
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`MIGRATE-010 comparison fits ${width}`)
 }
 assert.equal(await page.getByRole('button',{name:'Adopt opening balance'}).count(),1,await page.locator('#harvest-cutover').innerText())
 await page.getByLabel('Cutover reason').fill(decision.reason)
 const [submission]=await Promise.all([
  page.waitForRequest(r=>r.method()==='POST'&&new URL(r.url()).pathname==='/app/action'),
  page.getByRole('button',{name:'Adopt opening balance'}).click(),
 ])
 const [retry]=await Promise.all([
  request('/app/action',owner,{method:'POST',body:submission.postDataBuffer(),headers:{origin:h.origin,'content-type':submission.headers()['content-type']}}),
  page.waitForURL('**/app/billing?saved=1#invoice-*'),
 ])
 assert.equal(retry.status,303)
 assert.equal(retry.headers.get('location'),new URL(page.url()).pathname+new URL(page.url()).search+new URL(page.url()).hash)
 await cmd(adopt,decision,owner,409)
 const mismatchedAccount=await cmd(compare,{...comparison,jobId:relabelledJob.id},finance.cookie)
 assert.equal(mismatchedAccount.canAdopt,false)
 assert.match(mismatchedAccount.findings.join(' '),/linked to a different Harvest account/)
 await cmd(adopt,{...decision,jobId:relabelledJob.id,fingerprint:mismatchedAccount.candidates[0].fingerprint},owner,409)
 await cmd('import:undo',{id:jobId},owner,409)
 const ledger=await state()
 assert.equal(ledger.data.invoices.length,1)
 assert.equal(ledger.data.payments.length,0,'Historical cash remains in Harvest')
 const [opening]=ledger.data.invoices
 assert.equal(opening.value.totalMinor,17500)
 assert.equal(opening.value.harvestOpening.openingMinor,17500)
 assert.equal(opening.value.harvestOpening.priorPaidMinor,5000)
 assert.equal(opening.value.reference,'204-A')
 assert.equal(opening.value.harvestOpening.invoiceId,'INV-204')
 assert.equal(opening.value.harvestOpening.cutoverDate,'2026-11-01')
 assert.equal(opening.value.dueDate,'2026-10-30')
 assert.match(await page.locator('#invoice-'+opening.id).innerText(),/Harvest invoice 204-A.*Opening balance \$175\.00/s)
 const historyResponse=await request('/api/gauge/archives/'+opening.value.harvestOpening.archiveId,owner)
 assert.equal(historyResponse.status,200)
 assert.equal((await historyResponse.json()).record.reference,'204-A')
 assert.equal((await request('/api/gauge/archives/'+opening.value.harvestOpening.archiveId,staff.cookie)).status,403)
 const financeOriginal=retained.find(o=>o.kind==='artifact'&&o.name==='finance.json')
 assert.equal(Buffer.from(financeOriginal.original.base64,'base64').toString(),pack.files['finance.json'])
 const readReceivables=async asOf=>(await request('/api/gauge/receivables?asOf='+asOf,owner)).json()
 assert.equal((await readReceivables('2026-10-31')).invoices.length,0)
 const atCutover=await readReceivables('2026-11-01')
 assert.equal(atCutover.invoices[0].harvestOpening.reference,'204-A')
 for(const row of [atCutover.invoices[0],atCutover.totals[0],atCutover.clients[0].totals[0]]){
  assert.deepEqual([row.invoicedMinor,row.openingBalanceMinor,row.openMinor],[0,17500,17500])
 }
 const statementResponse=await request('/api/gauge/receivables.csv?asOf=2026-11-01&fingerprint='+atCutover.fingerprint,owner)
 assert.equal(statementResponse.status,200)
 const statement=await statementResponse.text()
 assert.match(statement,/^"row".*"opening balance minor"\r?$/m)
 assert.match(statement,/^"opening balance".*"204-A","0","0","17500".*,"17500"\r?$/m)
 const unrelatedClient=(await state()).data.clients.find(r=>r.id!==opening.value.clientId)
 const otherStatement=await request('/api/gauge/receivables?asOf=2026-11-01&clientId='+unrelatedClient.id,finance.cookie)
 assert.deepEqual((await otherStatement.json()).invoices,[])
 assert.equal((await request('/api/gauge/receivables?asOf=2026-11-01',staff.cookie)).status,403)
 const priorReceipt=await cmd('receipt:record',{clientId:opening.value.clientId,currency:'USD',date:'2026-10-31',amountMinor:1000,reference:'Pre-cutover bank receipt'},finance.cookie)
 const oldAllocation=await cmd('receipt:allocate',{...priorReceipt,invoiceId:opening.id,date:'2026-11-01',amountMinor:1000},finance.cookie,400)
 assert.match(oldAllocation.error,/Receipt predates the Harvest cutover/)
 assert.equal(await page.locator('#stripe-'+opening.id).count(),0)
 const checkout=await cmd('stripe:checkout',{id:opening.id,revision:opening.revision,amountMinor:1000},owner,409)
 assert.match(checkout.error,/Record received payments/)
 const match=await cmd('period:match',{invoiceId:opening.id,invoiceRevision:opening.revision,month:'2026-11'},finance.cookie,409)
 assert.match(match.error,/reconciled through Imports/)
 const receipt={id:opening.id,revision:opening.revision,amountMinor:2500,reference:'Post-cutover bank receipt'}
 await cmd('payment:record',{...receipt,date:'2026-10-31'},finance.cookie,400)
 await cmd('payment:record',{...receipt,date:'2026-11-01'},finance.cookie)
 assert.equal((await readReceivables('2026-11-01')).invoices[0].openMinor,15000)
 const report=await (await request('/api/gauge/state?from=2026-11-01&to=2026-11-30&asOf=2026-11-01',owner)).json()
 for(const row of [report.cash.issuedTotals[0],report.revenueDashboard.wip[0]]){
  assert.deepEqual([row.invoicedMinor,row.openingBalanceMinor,row.paidMinor,row.openMinor],[0,17500,2500,15000])
 }
 console.log('PASS MIGRATE-010 Harvest monthly finance mismatch blocks cutover; owner adoption, exact replay, original reference and opening balance, dated receipt, and 1440/390 Imports forms')
 console.log('PASS MIGRATE-002 XLSX bounded value-only decoding, worksheet selection, binary custody, cross-format replay; raw 7596 / rounded 8100 seconds, historical rates, invoice reference, source approval/lock evidence, independent controls, preview/apply, native approval, duplicate-billing refusal and original custody')
} finally { await browser?.close(); await h.dispose() }

await (await import('./gauge-kantata.mjs')).kantataJourney()
