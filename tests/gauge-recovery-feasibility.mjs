import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import { harness } from './gauge-harness.mjs'
import { restoreInstallation } from './fixtures/installation-portability.mjs'

// One public-door recovery journey: independently priced two-project alternatives and unsafe refusals.
const h = await harness({ currency: 'USD', timezone: 'UTC', now: '2030-01-01T12:00:00Z' })
let browser
try {
 const { cmd, owner } = h, asOf = '2030-01-01', projectIds = [], projects = [], bookings = [], tasks = [], milestones = [], plans = []
 const employee = await cmd('save:people', { name: 'Recovery designer', timezone: 'UTC' })
 const contractor = await cmd('save:people', { name: 'Recovery contractor', timezone: 'UTC', employmentType: 'contractor' })
 const unpriced = await cmd('save:people', { name: 'Unpriced recovery contractor', timezone: 'UTC', employmentType: 'contractor' })
 const foreign = await cmd('save:people', { name: 'Other currency contractor', timezone: 'UTC', employmentType: 'contractor' })
 for (const [p, hours] of [[employee, 8], [contractor, 2], [unpriced, 8], [foreign, 8]]) await cmd('save:calendars', { personId: p.id, from: asOf, to: '2030-03-31', dailySeconds: hours * 3600, weekdays: '0,1,2,3,4,5,6', timezone: 'UTC' })
 await cmd('save:rates', { personId: employee.id, service: '*', effective: asOf, costMinor: 9000, billMinor: 15000 })
 await cmd('save:rates', { personId: employee.id, service: '*', effective: '2030-02-01', costMinor: 11000, billMinor: 15000 })
 await cmd('save:rates', { personId: contractor.id, service: '*', effective: asOf, costMinor: 6000, billMinor: 16000 })
 await cmd('save:rates', { personId: foreign.id, service: '*', effective: asOf, costMinor: 8000, billMinor: 16000 })
 const client = await cmd('save:clients', { name: 'Recovery client', paymentTermsDays: 0, collectionPercent: 50, daysLate: 5 })
 for (const name of ['Recovery Alpha', 'Recovery Beta']) {
  const phased = name === 'Recovery Alpha'
  const project = await cmd('save:engagements', { name, clientId: client.id, leadId: employee.id, members: [employee.id], scope: 'Two-day delivery', timezone: 'UTC' }); projects.push(project); projectIds.push(project.id)
  const budget = await cmd('save:budgets', { engagementId: project.id, mode: 'hourly', amountMinor: 200000, effortSeconds: 72000, roundingSeconds: 60, reason: 'Approved delivery scope', phases: phased ? [{ key: 'delivery', name: 'Delivery', service: 'Design', mode: 'hourly', hourBudgetSeconds: 72000, feeBudgetMinor: 200000, expenseBudgetMinor: 0 }, { key: 'handover', name: 'Handover', service: 'Handover', mode: 'fixed', hourBudgetSeconds: 0, feeBudgetMinor: 0, expenseBudgetMinor: 0 }] : [] })
  await cmd('budget:approve', budget)
  const task = await cmd('save:tasks', { engagementId: project.id, name: `${name} design`, assigneeId: employee.id, from: '2030-01-30', to: '2030-01-31', remainingSeconds: 28800, phaseKey: phased ? 'delivery' : undefined }); tasks.push(task)
  const milestone = await cmd('save:milestones', { engagementId: project.id, name: `${name} handover`, due: '2030-02-01', amountMinor: 0, phaseKey: phased ? 'handover' : undefined }); milestones.push(milestone)
  if (phased) await cmd('milestone:approve', milestone)
  // The mixed budget retains an explicit zero-fee client-dated handover.
  const booking = await cmd('save:staffing', { engagementId: project.id, personId: employee.id, service: 'Design', from: '2030-01-30', to: '2030-01-31', dailySeconds: 14400, commitment: 'committed', phaseKey: phased ? 'delivery' : undefined }); bookings.push(booking)
  const preview = await cmd('delivery:preview', { engagementId: project.id, previousId: null, operation: 'baseline', plan: { calendar: { weekdays: [0,1,2,3,4,5,6], holidays: [] }, nodes: [
   { id: task.id, kind: 'task', sourceId: task.id, name: 'Design delivery', start: '2030-01-30', durationDays: 2, predecessors: [], staffingIds: [booking.id] },
   { id: milestone.id, kind: 'milestone', sourceId: milestone.id, name: 'Client handover', start: '2030-02-01', durationDays: 1, predecessors: [task.id], staffingIds: [] }
  ] } })
  const ack = await cmd('delivery:approve', { ...preview.input, fingerprint: preview.fingerprint, acceptEffects: true, reason: 'Approved dated delivery baseline' })
  plans.push({ ...ack, value: { schedule: preview.schedule } })
 }
 const lead = await h.invite('recovery-lead'), fin = await h.invite('recovery-finance'), agent = await h.invite('recovery-agent')
 await cmd('grant', { operatorId: lead.id, personId: employee.id, role: 'lead', enabled: true })
 await cmd('grant', { operatorId: fin.id, personId: contractor.id, role: 'finance', enabled: true })
 await cmd('grant', { operatorId: agent.id, role: 'agent', purpose: 'staffing', engagementIds: projectIds, enabled: true })
 const baseline = () => cmd('recovery:baseline', { asOf, projectIds }, fin.cookie)
 let basis = await baseline()
 const schedules = plans.map((p, n) => ({ id: p.id, revision: p.revision, nodeId: tasks[n].id, delayBusinessDays: 1 }))
 const alternatives = [
  { id: 'dates', name: 'Move dates', schedules },
  { id: 'contractor', name: 'Contractor delivery', schedules, staffing: bookings.map(b => ({ id: b.id, revision: b.revision, personId: contractor.id })) },
  { id: 'scope', name: 'Reduced scope', schedules, tasks: tasks.map(t => ({ id: t.id, revision: t.revision, remainingSeconds: 14400 })), staffing: bookings.map(b => ({ id: b.id, revision: b.revision, dailySeconds: 7200 })), scopes: projects.map(p => ({ id: p.id, revision: p.revision, scope: 'One reviewed component each day' })) },
  { id: 'predecessor', name: 'Unsafe predecessor', schedules: [{ id: plans[0].id, revision: plans[0].revision, starts: [{ nodeId: milestones[0].id, start: '2030-01-30' }] }] }
 ]
 const compare = (options = alternatives, cookie = fin.cookie, expected = 200, captured = basis) => cmd('recovery:preview', { ...captured, alternatives: options }, cookie, expected)
 const before = await h.state(), auditBefore = (await (await h.request('/api/gauge/audit/export', owner)).json()).entries.length
 const first = await compare()
 assert.equal(first.alternatives[3].status, 'refused'); assert.match(first.alternatives[3].refusals.join(' '), /predecessor/)
 const contractorOption = first.alternatives[1]
 assert.equal(contractorOption.status, 'refused'); assert.equal(contractorOption.offered, false)
 assert(contractorOption.capacityCosts.every(c => c.seconds === 21600 && c.amountMinor === 36000), 'Six excess hours cost six times the native hourly cost on each day')
 assert.match(contractorOption.refusals.join(' '), /Unpriced or unnamed capacity excess/)
 const named = alternatives.slice(0, 3).map(option => {
  const outcome = first.alternatives.find(o => o.id === option.id)
  return { ...option, commercialChanges: outcome.requirements.map(r => ({ key: r.key, amountMinor: r.amountMinor, reason: 'Explicitly request the named client decision; not an approval' })), capacityCosts: outcome.capacityCosts.map(c => ({ key: c.key, seconds: c.seconds, amountMinor: c.amountMinor, currency: c.currency })) }
 })
 const result = await compare(named)
 for (const option of result.alternatives) {
  assert.equal(option.offered, true)
  for (const [n, project] of projects.entries()) {
   const b = result.baseline.projects.find(p => p.engagementId === project.id), p = option.scenario.projects.find(p => p.engagementId === project.id), delta = option.deltas.find(d => d.engagementId === project.id)
   const dailyHours = option.id === 'scope' ? 2 : 4, fees = dailyHours * 2 * (option.id === 'contractor' ? 16000 : 15000)
   const costs = option.id === 'contractor' ? dailyHours * 2 * 6000 : dailyHours * (9000 + 11000)
   assert.equal(b.marginMinor, 48000); assert.equal(p.eacFeesMinor, fees); assert.equal(p.eacCostMinor, costs); assert.equal(p.marginMinor, fees - costs)
   assert.equal(delta.marginMinor, fees - costs - 48000)
   const cash = option.scenario.cash.engagements.find(e => e.engagementId === project.id)
   assert.equal(cash.collectionPercent, 50); assert.equal(cash.paymentTermsDays, 0); assert.equal(cash.daysLate, 5)
   const items = cash.items.filter(i => !i.issued)
   assert.equal(items.find(i => i.invoiceDate === '2030-02-01').expectedMinor, Math.round(dailyHours * (option.id === 'contractor' ? 16000 : 15000) / 2))
   assert.equal(items.find(i => i.invoiceDate === '2030-03-01').expectedMinor, Math.round(dailyHours * (option.id === 'contractor' ? 16000 : 15000) / 2))
   assert.equal(option.scenario.dates[n].finish, '2030-02-02')
   assert.equal(option.projectCashDeltas.find(d => d.engagementId === project.id && d.month === '2030-02').expectedMinor, dailyHours * (option.id === 'contractor' ? 16000 : 15000) / 2 - 60000)
   assert.equal(option.scenario.loads.reduce((n, p) => n + p.days.reduce((m, d) => m + d.projectSeconds[project.id], 0), 0), dailyHours * 2 * 3600)
  }
  const expectedPerMonth = (option.id === 'scope' ? 2 : 4) * (option.id === 'contractor' ? 16000 : 15000)
  assert.equal(option.cashDeltas.find(m => m.month === '2030-02').expectedMinor, expectedPerMonth - 120000)
  assert.equal(option.cashDeltas.find(m => m.month === '2030-03').expectedMinor, expectedPerMonth)
  assert(option.cashDeltas.every(m => m.expectedMinor === m.historicalExpectedMinor))
 }
 assert.equal(result.alternatives[1].status, 'conditional')
 assert(result.alternatives[1].capacityCosts.every(c => /Lead acceptance/.test(c.requires) && c.includedInForecast))
 assert.equal(result.alternatives[2].status, 'conditional'); assert.equal(result.alternatives[0].status, 'conditional')
 assert.deepEqual((await h.state()).data, before.data, 'Comparison changes no staffing, terms, invoice, payment or other native record')
 assert.equal((await (await h.request('/api/gauge/audit/export', owner)).json()).entries.length, auditBefore)
 assert(result.sources.some(s => s.kind === 'rates' && s.revision)); assert(result.sources.some(s => s.id === bookings[1].id && s.revision === bookings[1].revision))
 assert(result.assumptions.some(s => /not settlement/.test(s)))
 const unallocated = await compare([{ id: 'unallocated', name: 'Unstaffed remaining scope', staffing: bookings.map(b => ({ id: b.id, revision: b.revision, dailySeconds: 7200 })), commercialChanges: projectIds.map(id => ({ key: `scope:${id}`, amountMinor: 0, reason: 'A named scope change cannot price unallocated remaining effort' })) }])
 assert.equal(unallocated.alternatives[0].status, 'incomplete'); assert.equal(unallocated.alternatives[0].offered, false)
 assert(unallocated.alternatives[0].unknowns.some(s => /no committed priced allocation/.test(s)))
 assert(unallocated.alternatives[0].deltas.every(d => d.marginMinor === null))

 // An omitted native cost and an incompatible declared cost currency remain unknown, never a zero-cost offer.
 for (const person of [unpriced]) {
  const unknown = await compare([{ id: 'unknown', name: 'Unqualified pricing', staffing: bookings.map(b => ({ id: b.id, revision: b.revision, personId: person.id })) }])
  assert.equal(unknown.alternatives[0].status, 'incomplete'); assert.equal(unknown.alternatives[0].offered, false)
  assert(unknown.alternatives[0].deltas.every(d => d.marginMinor === null))
  assert(unknown.alternatives[0].cashDeltas.every(d => d.expectedMinor === null))
  assert(unknown.alternatives[0].unknowns.some(s => person === unpriced ? /cost rate/.test(s) : /CAD/.test(s)))
 }
 const cadClient = await cmd('save:clients', { name: 'Canadian recovery client', billingCurrency: 'CAD' })
 const cadProject = await cmd('save:engagements', { name: 'CAD recovery work', clientId: cadClient.id, leadId: foreign.id, members: [foreign.id], scope: 'Delivery with untranslated cost', timezone: 'UTC' })
 await cmd('budget:approve', await cmd('save:budgets', { engagementId: cadProject.id, mode: 'hourly', amountMinor: 200000, effortSeconds: 72000, roundingSeconds: 60, reason: 'CAD commercial terms' }))
 await cmd('save:staffing', { engagementId: cadProject.id, personId: foreign.id, service: 'Design', from: '2030-01-30', to: '2030-01-31', dailySeconds: 14400, commitment: 'committed' })
 const cadBasis = await cmd('recovery:baseline', { asOf, projectIds: [projects[0].id, cadProject.id] }, fin.cookie)
 const cad = await compare([{ id: 'cad', name: 'Unconverted CAD comparison' }], fin.cookie, 200, cadBasis)
 assert.equal(cad.alternatives[0].status, 'incomplete'); assert.equal(cad.alternatives[0].offered, false)
 assert.equal(cad.alternatives[0].scenario.projects.find(p => p.engagementId === cadProject.id).currency, 'CAD')
 assert.equal(cad.alternatives[0].deltas.find(p => p.engagementId === cadProject.id).marginMinor, null)
 assert(cad.alternatives[0].unknowns.some(s => /cost declared|no effective bill/.test(s)))
 await cmd('save:rates', { personId: unpriced.id, service: '*', effective: asOf, costMinor: 7000, billMinor: 17000 })
 await compare(named, fin.cookie, 409)
 basis = await baseline()
 const ingested = await compare([{ id: 'priced', name: 'Known native cost', staffing: bookings.map(b => ({ id: b.id, revision: b.revision, personId: unpriced.id })) }])
 assert.equal(ingested.alternatives[0].status, 'feasible'); assert(ingested.alternatives[0].deltas.every(d => d.marginMinor === 32000))
 for (const who of [lead, agent]) {
  await cmd('recovery:baseline', { asOf, projectIds }, who.cookie, 403); await compare(named, who.cookie, 403)
  const page = await h.request('/app/review', who.cookie); assert.equal(page.status, 200); assert(!(await page.text()).includes('id="recovery-comparison"'))
 }
 // Existing client-dated fixed commitments and phase caps must name exact approval exceptions.
 const small = await cmd('save:budgets', { engagementId: projects[0].id, mode: 'hourly', amountMinor: 100000, effortSeconds: 21600, roundingSeconds: 60, reason: 'Approved capped delivery', phases: [{ key: 'delivery', name: 'Delivery', service: 'Design', mode: 'hourly', hourBudgetSeconds: 21600, feeBudgetMinor: 100000, expenseBudgetMinor: 0 }, { key: 'handover', name: 'Handover', service: 'Handover', mode: 'fixed', hourBudgetSeconds: 0, feeBudgetMinor: 0, expenseBudgetMinor: 0 }] })
 await cmd('budget:approve', small)
 await cmd('agency:calendar', { weekdays: [0,1,2,3,4,5,6], holidays: [], reason: 'Reviewed dated calendar for period fees' })
 const terms = { name: 'Held monthly allowance', frequency: 'monthly', unit: 'hours', allowance: 3600, services: ['Design'], consumes: 'all', proration: 'calendar', start: asOf, end: '2030-02-28', renewal: 'automatic', noticeDays: 10, currency: 'USD', feeMinor: 80000, rules: { carryCap: 0, carryPeriods: 0, deficit: false, overage: 'held', overageRate: 20000 } }
 const retainer = await cmd('retainer:preview', { engagementId: projects[1].id, operation: 'terms', terms })
 const savedRetainer = await cmd('retainer:approve', { ...retainer.input, fingerprint: retainer.fingerprint, reason: 'Reviewed held overage terms' })
 const periods = await cmd('retainer:preview', { engagementId: projects[1].id, operation: 'periods', retainerId: savedRetainer.id, from: asOf, to: '2030-02-28' })
 await cmd('retainer:approve', { ...periods.input, fingerprint: periods.fingerprint, reason: 'Reviewed entitlements' })
 basis = await baseline()
 const exceptions = await compare([alternatives[0]])
 const required = exceptions.alternatives[0].requirements
 assert(required.some(r => r.key === `client-date:${milestones[0].id}` && /2030-02-01.*2030-02-02/.test(r.description) && /Client acceptance/.test(r.requires)))
 assert(required.some(r => r.kind === 'budget' && r.key.includes(':delivery:hours') && r.quantity === 7200 && r.amountMinor === 20000))
 const held = required.filter(r => r.kind === 'retainer'); assert.equal(held.length, 2); assert(held.every(r => r.quantity === 10800 && r.amountMinor === 60000))
 const nativePeriods = (await h.state()).data.retainerPeriods.filter(p => p.value.retainerId === savedRetainer.id)
 for (const p of nativePeriods) {
  const exception = held.find(r => r.period?.periodId === p.id)
  assert.deepEqual(exception.period, { retainerId: savedRetainer.id, periodId: p.id, from: p.value.activeStart, to: p.value.activeEnd })
  assert(exception.description.includes(p.value.activeStart) && exception.description.includes(p.value.activeEnd))
 }

 assert.equal(exceptions.alternatives[0].status, 'refused')
 const exceptionsNamed = await compare([{ ...alternatives[0], commercialChanges: required.map(r => ({ key: r.key, amountMinor: r.amountMinor, reason: 'Client must separately accept the exact dated and commercial change' })) }])
 assert.equal(exceptionsNamed.alternatives[0].status, 'conditional')
 assert(exceptionsNamed.alternatives[0].requirements.every(r => /no approval granted/.test(r.requires)))

 // The built page uses labelled native controls for the same comparison; screenshots are proof only.
 browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox', '--use-mock-keychain', '--password-store=basic'] })
 const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 1000 } }), page = await context.newPage()
 await context.addCookies(fin.cookie.split('; ').map(part => { const i = part.indexOf('='); return { name: part.slice(0, i), value: part.slice(i + 1), url: h.origin } }))
 await page.goto(h.origin + '/app/review')
 const panel = page.locator('#recovery-comparison')
 await panel.getByLabel('Forecast as of', { exact: true }).fill(asOf)
 await panel.getByLabel('First project').selectOption(projectIds[0]); await panel.getByLabel('Second project').selectOption(projectIds[1])
 await panel.getByRole('button', { name: 'Capture comparison baseline' }).click()
 await panel.getByLabel('Contractor to compare').selectOption(contractor.id)
 for (const n of [0, 1]) { await panel.getByLabel(`Delivery to delay for project ${n + 1}`).selectOption(tasks[n].id); await panel.getByLabel(`Booking to compare for project ${n + 1}`).selectOption(bookings[n].id); await panel.getByLabel(`Remaining task hours for project ${n + 1}`).fill('4') }
 await panel.getByRole('button', { name: 'Compare recovery alternatives' }).click()
 assert.match(await panel.locator('#recovery-results').innerText(), /Client acceptance required/)
 for (const p of nativePeriods) assert((await panel.locator('#recovery-results').innerText()).includes(`Recovery Beta · Change order for ${terms.name}, ${p.value.activeStart} through ${p.value.activeEnd}`))
 assert.match(await panel.locator('[data-recovery-option=contractor]').innerText(), /6.*excess.*360/)
 // Explicitly list the client decisions and priced excess; this grants no native approval.
 for (const box of await panel.locator('input[type=checkbox]').all()) await box.check()
 for (const field of await panel.locator('input[name^="changeReason:"]').all()) await field.fill('Request exact client approval separately')
 await panel.getByRole('button', { name: 'Compare recovery alternatives' }).click()
 assert.match(await panel.locator('[data-recovery-option=contractor]').innerText(), /conditional/)
 const unchanged = (await h.state()).data
 if (process.env.GAUGE_RECOVERY_SHOTS) {
  await mkdir(process.env.GAUGE_RECOVERY_SHOTS, { recursive: true })
  for (const width of [1440, 390]) { await page.setViewportSize({ width, height: 1000 }); await page.evaluate(() => document.fonts.ready); await panel.locator('#recovery-results').screenshot({ path: `${process.env.GAUGE_RECOVERY_SHOTS}/recovery-comparison-${width}.png` }) }
 }
 await page.setViewportSize({ width: 1440, height: 1000 })
 assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
 assert(await panel.locator('input,select,button,p,h2,h3,h4,li,label').evaluateAll(nodes => nodes.every(n => parseFloat(getComputedStyle(n).fontSize) >= 13)))
 assert.deepEqual((await h.state()).data, unchanged)
 await context.close()

 // The owner can start the same comparison from a dated delivery warning.
 const oldMilestone = (name, due = '2029-12-31') => cmd('save:milestones', { engagementId: projectIds[0], name, due, amountMinor: 0, phaseKey: 'handover' })
 const overdue = await cmd('milestone:approve', await oldMilestone('Overdue client handover'))
 await cmd('milestone:approve', await oldMilestone('Due today', asOf))
 await oldMilestone('Overdue draft')
 const delivered = await cmd('milestone:approve', await oldMilestone('Already delivered'))
 await cmd('milestone:deliver', { ...delivered, date: '2029-12-31', reason: 'Handover delivered on the commitment date' })
 const delayPlan = async (n, nodeId) => {
  const change = await cmd('delivery:preview', { engagementId: projectIds[n], previousId: plans[n].id, revision: plans[n].revision, operation: 'delay', nodeId, delayBusinessDays: 1 })
  return cmd('delivery:approve', { ...change.input, fingerprint: change.fingerprint, acceptEffects: true, reason: 'Approved revised schedule' })
 }
 const revisedAlpha = await delayPlan(0, milestones[0].id)
 const ownerContext = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 1000 } })
 const ownerPage = await ownerContext.newPage()
 await ownerContext.addCookies(owner.split('; ').map(part => { const i = part.indexOf('='); return { name: part.slice(0, i), value: part.slice(i + 1), url: h.origin } }))
 await ownerPage.goto(h.origin + '/app/review')
 const warnings = ownerPage.locator('#delivery-drift')
 assert.equal(await warnings.locator('li').count(), 2)
 assert.match(await warnings.innerText(), /Overdue client handover.*Due 2029-12-31/s)
 const slipping = warnings.locator('li').filter({ hasText: 'Recovery Alpha handover' })
 assert.match(await slipping.innerText(), /Slipping.*Approved schedule moved from 2030-02-01 to 2030-02-02/s)
 assert.doesNotMatch(await warnings.innerText(), /Overdue draft|Already delivered|Due today|Recovery Beta/)
 assert(!(await (await h.request('/app/review', fin.cookie)).text()).includes('id="delivery-drift"'))

 const openFields = await slipping.locator('form').evaluate(form => [...new FormData(form)])
 const submitForm = fields => h.request('/app/action', owner, { method: 'POST', headers: { origin: h.origin, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() })
 await cmd('case:open-recovery', { ...Object.fromEntries(openFields), key: 'finance-cannot-open-recovery' }, fin.cookie, 403)
 await cmd('case:open-recovery', { id: overdue.id, revision: overdue.revision, driftFingerprint: Object.fromEntries(openFields).driftFingerprint }, owner, 409)
 const opened = await submitForm(openFields)
 assert.equal(opened.status, 303)
 const location = opened.headers.get('location')
 const replay = await submitForm(openFields)
 assert.equal(replay.status, 303); assert.equal(replay.headers.get('location'), location)
 const newKey = new URLSearchParams(openFields)
 newKey.set('key', 'fresh-recovery-open-request')
 const repeated = await submitForm(newKey)
 assert.equal(repeated.status, 303); assert.equal(repeated.headers.get('location'), location)

 const { data: openedData } = await h.state()
 assert.equal(openedData.operationalCases.length, 1)
 const [recovery] = openedData.operationalCases
 assert.equal(recovery.value.ownerId, null)
 assert.deepEqual(recovery.value.deliveryDrift.plan, { id: revisedAlpha.id, revision: revisedAlpha.revision })
 assert.equal(openedData.caseEvents.filter(e => e.value.caseId === recovery.id && e.value.type === 'opened').length, 1)
 assert.equal(location, `/app/review?saved=1#case-${recovery.id}`)

 await ownerPage.goto(h.origin + location)
 assert.equal(await slipping.getByRole('link', { name: 'View recovery case' }).getAttribute('href'), `#case-${recovery.id}`)
 const card = ownerPage.locator(`#case-${recovery.id}`)
 await card.getByLabel('Second project').selectOption(projectIds[1])
 await card.getByRole('button', { name: 'Capture case comparison' }).click()
 const casePanel = ownerPage.locator('#recovery-comparison')
 assert.match(await casePanel.getByText('Recovery case', { exact: false }).first().innerText(), /Recovery Alpha handover/)
 const builder = casePanel.locator('form')
 for (const n of [0, 1]) {
  await casePanel.getByLabel(`Delivery to delay for project ${n + 1}`).selectOption(tasks[n].id)
  await casePanel.getByLabel(`Booking to compare for project ${n + 1}`).selectOption(bookings[n].id)
 }
 const staleFields = await builder.evaluate(form => [...new FormData(form)])
 const caseBasis = JSON.parse(Object.fromEntries(staleFields).recoveryInput)
 assert.equal(caseBasis.caseId, recovery.id)
 assert.equal(caseBasis.caseRevision, recovery.revision)
 assert.deepEqual(caseBasis.projectIds, projectIds)
 await cmd('recovery:baseline', { ...caseBasis, projectIds: [...projectIds].reverse() }, owner, 409)
 await cmd('recovery:baseline', caseBasis, fin.cookie, 403)
 await casePanel.getByRole('button', { name: 'Compare recovery alternatives' }).click()
 assert.equal(await casePanel.locator('[data-recovery-option=contractor]').count(), 0)
 const datesOption = casePanel.locator('[data-recovery-option=dates]')
 assert.match(await datesOption.innerText(), /Recovery Alpha.*Finish.*Margin.*expected cash change.*Recovery Beta.*Finish.*Margin.*expected cash change.*committed/s)
 assert(await ownerPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))

 await delayPlan(1, tasks[1].id)
 const staleCaseComparison = await submitForm(staleFields)
 assert.equal(staleCaseComparison.status, 409)
 assert.match(await staleCaseComparison.text(), /Recovery baseline changed; capture and review a fresh baseline/)
 assert.equal((await h.state()).data.operationalCases.length, 1)
 await ownerContext.close()

 const revisedStaffing = (await h.state()).data.staffing
 await cmd('grant', { operatorId: fin.id, personId: contractor.id, role: 'finance', enabled: false })
 await compare(named, fin.cookie, 403); await cmd('recovery:baseline', { asOf, projectIds }, fin.cookie, 403)
 await cmd('recovery:preview', { ...basis, alternatives: named, adopt: true }, agent.cookie, 403)
 assert.deepEqual((await h.state()).data.staffing, revisedStaffing, 'Revoked and agent replays cannot staff or approve a comparison')
 await cmd('recovery:adopt', { ...basis, alternatives: named }, owner, 400)
 await cmd('privacy:policy', { personalDays: 0, fileDays: 0, evidenceDays: 0, reason: 'Owner reviewed bounded native erasure' })
 await cmd('privacy:exit', { personId: contractor.id, date: '2020-01-01', reason: 'Contractor engagement ended' })
 const erasure = await cmd('privacy:preview', { personId: contractor.id })
 assert.deepEqual(erasure.blockers, [])
 await cmd('privacy:erase', { personId: contractor.id, fingerprint: erasure.fingerprint, reason: 'Explicit bounded erasure consent', confirm: 'erase-reviewed-native-scope', lawfulReceiptRemoval: 'authorized' })
 await cmd('recovery:preview', { ...basis, alternatives: named }, owner, 409)
 const erasedBasis = await cmd('recovery:baseline', { asOf, projectIds }, owner)
 const erasedComparison = await cmd('recovery:preview', { ...erasedBasis, alternatives: [{ id: 'erased', name: 'Erased contractor', staffing: revisedStaffing.filter(s => projectIds.includes(s.value.engagementId)).map(s => ({ id: s.id, revision: s.revision, personId: contractor.id })) }] }, owner)
 assert.equal(erasedComparison.alternatives[0].status, 'refused')
 assert.match(erasedComparison.alternatives[0].refusals.join(' '), /Replacement person is unavailable/)
 assert(!JSON.stringify(erasedComparison).includes('Recovery contractor'), 'Replayed captures cannot expose the erased profile')
 await compare(named, fin.cookie, 403)

 // A native worker outside the project membership receives only their exact offer.
 const firstWorker = await h.invite('staffing-first-worker'), nextWorker = await h.invite('staffing-next-worker')
 const unrelatedLead = await h.invite('staffing-unrelated-lead')
 await cmd('grant', { operatorId: firstWorker.id, personId: unpriced.id, role: 'staff', enabled: true })
 await cmd('grant', { operatorId: nextWorker.id, personId: foreign.id, role: 'staff', enabled: true })
 await cmd('grant', { operatorId: unrelatedLead.id, personId: unpriced.id, role: 'lead', enabled: true })
 const replacementProject = await cmd('save:engagements', { name: 'Staffing confirmation project', clientId: client.id, leadId: employee.id, members: [employee.id], scope: 'Two-day design booking', timezone: 'UTC' })
 await cmd('budget:approve', await cmd('save:budgets', { engagementId: replacementProject.id, mode: 'hourly', amountMinor: 400000, effortSeconds: 72000, roundingSeconds: 60, reason: 'Approved staffing coverage' }))
 const replacementDates = { from: '2030-02-06', to: '2030-02-07' }, dailySeconds = 16201
 const task = await cmd('save:tasks', { engagementId: replacementProject.id, name: 'Dated design', assigneeId: employee.id, ...replacementDates, remainingSeconds: 2 * dailySeconds })
 const bookingDraft = { engagementId: replacementProject.id, personId: employee.id, service: 'Design', ...replacementDates, dailySeconds, commitment: 'committed' }
 const booking = await cmd('save:staffing', bookingDraft)
 const plan = await cmd('delivery:preview', { engagementId: replacementProject.id, previousId: null, operation: 'baseline', plan: { calendar: { weekdays: [0,1,2,3,4,5,6], holidays: [] }, nodes: [
  { id: task.id, kind: 'task', sourceId: task.id, name: 'Dated design', start: replacementDates.from, durationDays: 2, predecessors: [], staffingIds: [booking.id] },
 ] } })
 await cmd('delivery:approve', { ...plan.input, fingerprint: plan.fingerprint, acceptEffects: true, reason: 'Approved two-day design' })
 const bookingInput = { bookingId: booking.id, bookingRevision: booking.revision }
 const recoveryOffers = async cookie => (await h.state(cookie)).data.staffingRecoveries
 const savedBooking = async () => (await h.state()).data.staffing.find(r => r.id === booking.id)
 const firstInput = { ...bookingInput, workerId: firstWorker.id }
 const companionDraft = {
  engagementId: replacementProject.id, personId: employee.id, service: 'Design',
  from: '2030-01-30', to: '2030-01-31', dailySeconds: 3600, commitment: 'committed',
 }
 const companion = await cmd('save:staffing', companionDraft)
 const overbooked = await cmd('recovery:staffing-preview', firstInput, lead.cookie, 409)
 assert.match(overbooked.error, /would exceed dated capacity/, 'Every committed worker on the plan must fit global dated capacity')
 await cmd('save:staffing', { ...companionDraft, ...companion, commitment: 'tentative' })
 const reviewAs = async (cookie, width = 1440) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: 960 } })
  await context.addCookies(cookie.split('; ').map(part => {
   const i = part.indexOf('=')
   return { name: part.slice(0, i), value: part.slice(i + 1), url: h.origin }
  }))
  const page = await context.newPage()
  await page.goto(h.origin + '/app/review')
  return { context, page, panel: page.locator('#staffing-recovery') }
 }
 await cmd('recovery:staffing-preview', firstInput, firstWorker.cookie, 403)
 await cmd('recovery:staffing-preview', firstInput, agent.cookie, 403)
 await cmd('recovery:staffing-preview', firstInput, unrelatedLead.cookie, 403)
 const leadReview = await reviewAs(lead.cookie)
 await leadReview.panel.getByLabel('Committed booking').selectOption(`${booking.id}:${booking.revision}`)
 await leadReview.panel.getByLabel('Replacement worker').selectOption(firstWorker.id)
 await leadReview.panel.getByRole('button', { name: 'Check feasibility' }).click()
 assert.match(await leadReview.panel.getByText(/Feasible with current native capacity/).innerText(), /Feb\s6–7,\s2030.*4 h 30 min 1 s per day/)
 assert.deepEqual(await recoveryOffers(firstWorker.cookie), [], 'A feasibility check sends no offer')
 await leadReview.panel.getByRole('button', { name: 'Approve and offer hours' }).click()
 const [offered] = await recoveryOffers(firstWorker.cookie)
 assert.equal(offered.value.status, 'offered')
 assert.equal(offered.value.dailySeconds, dailySeconds)
 assert.equal(offered.value.from, replacementDates.from); assert.equal(offered.value.to, replacementDates.to)
 assert.equal(offered.value.service, 'Design')
 assert.equal((await h.state(firstWorker.cookie)).data.engagements.some(r => r.id === replacementProject.id), false)
 assert.deepEqual(await recoveryOffers(nextWorker.cookie), [])
 assert.deepEqual(await recoveryOffers(unrelatedLead.cookie), [], 'A grant for the same person does not transfer an offer to another operator')
 assert.equal((await h.request(`/api/gauge/history/staffingRecoveries/${offered.id}`, unrelatedLead.cookie)).status, 403)
 const offerRef = { id: offered.id, revision: offered.revision }
 await cmd('recovery:staffing-respond', { ...offerRef, outcome: 'confirmed' }, nextWorker.cookie, 403)
 await cmd('recovery:staffing-respond', { ...offerRef, outcome: 'confirmed' }, unrelatedLead.cookie, 403)
 await cmd('recovery:staffing-respond', { ...offerRef, outcome: 'confirmed' }, lead.cookie, 403)
 await cmd('recovery:staffing-apply', offerRef, lead.cookie, 409)

 const workerReview = await reviewAs(firstWorker.cookie, 390)
 const firstOffer = workerReview.panel.locator(`[id="${offered.id}"]`)
 assert.match(await firstOffer.innerText(), /Staffing confirmation project.*Unpriced recovery contractor/)
 await firstOffer.locator('summary').filter({ hasText: 'Refuse these hours' }).click()
 await firstOffer.getByLabel('Reason').fill('Unavailable for those exact dates')
 const [refusalResponse] = await Promise.all([
  workerReview.page.waitForResponse(response => new URL(response.url()).pathname === '/app/action' && response.request().method() === 'POST'),
  firstOffer.getByRole('button', { name: 'Refuse these hours' }).click(),
 ])
 assert.equal(refusalResponse.status(), 303, refusalResponse.status() !== 303 ?
  (await refusalResponse.text()).match(/<p class="g-alert" role="alert">(.*?)<\/p>/)?.[1] : undefined)
 await firstOffer.getByText('Refused by worker · Unavailable for those exact dates').waitFor({ state: 'visible' })
 await workerReview.context.close()
 assert.equal((await savedBooking()).revision, booking.revision, 'A refusal never changes the booking')
 await cmd('recovery:staffing-respond', { ...offerRef, outcome: 'confirmed' }, firstWorker.cookie, 409)

 const portfolioBasis = await cmd('recovery:baseline', { asOf, projectIds: [replacementProject.id, projects[0].id] })
 const reassignment = await cmd('recovery:preview', { ...portfolioBasis, alternatives: [
  { id: 'refused-worker', name: 'Rebook the refused dates', staffing: [{ id: booking.id, revision: booking.revision, personId: unpriced.id }] },
 ] })
 assert.equal(reassignment.alternatives[0].offered, false)
 assert.equal(reassignment.alternatives[0].status, 'refused')
 assert.match(reassignment.alternatives[0].refusals.join(' '), /worker refused hours on these dates/)
 const refused = await cmd('recovery:staffing-preview', { ...bookingInput, workerId: firstWorker.id }, lead.cookie, 409)
 assert.match(refused.error, /worker refused hours on these dates/)
 const bypass = await cmd('save:staffing', { ...bookingDraft, ...booking, personId: unpriced.id }, lead.cookie, 409)
 assert.match(bypass.error, /worker refused hours on these dates/)
 const split = await cmd('staffing:preview', { id: booking.id, revision: booking.revision, operation: 'split',
  splitDate: replacementDates.to, secondPersonId: unpriced.id }, lead.cookie, 409)
 assert.match(split.error, /Staffing recovery confirmations|worker refused hours on these dates/)

 const nextInput = { ...bookingInput, workerId: nextWorker.id }
 const candidate = await cmd('recovery:staffing-preview', nextInput, lead.cookie)
 assert.equal(candidate.previousId, offered.id)
 await cmd('recovery:staffing-offer', nextInput, lead.cookie, 409)
 await cmd('recovery:staffing-offer', { ...nextInput, fingerprint: candidate.fingerprint }, nextWorker.cookie, 403)
 const unapproved = await cmd('save:staffing', { ...bookingDraft, ...booking, personId: foreign.id }, lead.cookie, 409)
 assert.match(unapproved.error, /Staffing recovery confirmations/)
 assert.deepEqual(await recoveryOffers(nextWorker.cookie), [], 'A feasible replacement requires a new lead approval')
 const nextOffer = await cmd('recovery:staffing-offer', { ...nextInput, fingerprint: candidate.fingerprint }, lead.cookie)
 assert.equal((await recoveryOffers(nextWorker.cookie))[0].value.previousId, offered.id)
 const confirmation = await cmd('recovery:staffing-respond', { ...nextOffer, outcome: 'confirmed' }, nextWorker.cookie)
 assert.equal((await savedBooking()).revision, booking.revision, 'The worker confirms hours without changing staffing')
 await cmd('recovery:staffing-apply', nextOffer, lead.cookie, 409)
 await cmd('recovery:staffing-apply', confirmation, nextWorker.cookie, 403)
 await cmd('save:rates', { personId: foreign.id, service: '*', effective: replacementDates.from, costMinor: 8500, billMinor: 16000 })
 const stale = await cmd('recovery:staffing-apply', confirmation, lead.cookie, 409)
 assert.match(stale.error, /inputs changed/)
 assert.equal((await savedBooking()).revision, booking.revision)
 await cmd('recovery:staffing-withdraw', { ...confirmation, reason: 'Native pricing changed after confirmation' }, lead.cookie)
 const refreshed = await cmd('recovery:staffing-preview', nextInput, lead.cookie)
 await cmd('recovery:staffing-offer', { ...nextInput, fingerprint: candidate.fingerprint }, lead.cookie, 409)
 const reviewed = await cmd('recovery:staffing-offer', { ...nextInput, fingerprint: refreshed.fingerprint }, lead.cookie)
 const accepted = await cmd('recovery:staffing-respond', { ...reviewed, outcome: 'confirmed' }, nextWorker.cookie)
 await cmd('save:clients', { name: 'Unrelated customer after confirmation' })
 assert.equal((await recoveryOffers(nextWorker.cookie)).find(r => r.id === reviewed.id).revision, accepted.revision)
 await leadReview.page.goto(h.origin + '/app/review')
 const confirmedCard = leadReview.panel.locator(`[id="${reviewed.id}"]`)
 await confirmedCard.getByRole('button', { name: 'Apply confirmed replacement' }).click()
 await confirmedCard.getByText('Replacement booked').waitFor({ state: 'visible' })
 const applied = await savedBooking()
 assert.equal(applied.value.personId, foreign.id)
 assert.equal(applied.value.commitment, 'committed')
 assert.equal(applied.value.from, replacementDates.from); assert.equal(applied.value.to, replacementDates.to)
 assert.equal(applied.value.dailySeconds, dailySeconds)
 assert.equal((await recoveryOffers(nextWorker.cookie)).find(r => r.id === reviewed.id).value.status, 'applied')
 assert((await h.state(nextWorker.cookie)).data.engagements.some(r => r.id === replacementProject.id),
  'The confirmed worker gains project access only when the lead applies the recovery')
 await leadReview.context.close()
 console.log('PASS native staffing recovery: exact browser offer and refusal, blocked reassignment, fresh lead approval, worker confirmation and native staffing apply')

 const pendingInput = { bookingId: booking.id, bookingRevision: applied.revision, workerId: lead.id }
 const pendingPreview = await cmd('recovery:staffing-preview', pendingInput)
 const pending = await cmd('recovery:staffing-offer', { ...pendingInput, fingerprint: pendingPreview.fingerprint })
 const offerHistory = async app => {
  const response = await app.request(`/api/gauge/history/staffingRecoveries/${reviewed.id}`, app.owner)
  assert.equal(response.status, 200)
  return response.json()
 }
 const originalOffers = await recoveryOffers(owner), originalHistory = await offerHistory(h)
 await restoreInstallation(h, async restored => {
  const restoredState = await restored.state()
  assert.deepEqual(restoredState.data.staffingRecoveries, originalOffers, 'Every staffing offer field survives restore')
  assert.deepEqual(await offerHistory(restored), originalHistory, 'Exact offer decision revisions survive restore')
  assert.deepEqual(restoredState.data.staffing.find(r => r.id === booking.id), applied, 'Restore does not apply pending staffing')
  await restored.cmd('recovery:staffing-respond', { ...pending, outcome: 'confirmed' }, lead.cookie, 401)
  await restored.cmd('recovery:staffing-apply', pending, restored.owner, 409)
 })
 console.log('PASS staffing recovery installation restore: exact decisions and revisions, fresh authority and no pending application replay')

 console.log('PASS native two-project recovery: approved delivery warnings, one owned case across retries, stale schedule refusal, independent margin and monthly cash, dated capacity and predecessor checks, exact commercial exceptions, authorization and read-only Review forms')
} finally { await browser?.close(); await h.dispose() }
