import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from '@playwright/test'
import { harness } from './gauge-harness.mjs'

const h=await harness({currency:'USD',timezone:'America/New_York',now:'2026-12-01T17:00:00Z'})
const {cmd,post,request,state,owner}=h
let browser
try{
 const timezone='America/New_York',person=await cmd('save:people',{name:'Delivery reviewer',timezone})
 const staff=await h.invite('budget-risk-staff')
 await cmd('grant',{operatorId:staff.id,personId:person.id,role:'staff',enabled:true})
 const client=await cmd('save:clients',{name:'Budget-risk client'})
 const projectInput={clientId:client.id,leadId:person.id,members:[person.id],scope:'Approved delivery work',timezone}
 const project=await cmd('save:engagements',{...projectInput,name:'Field guide'})
 const other=await cmd('save:engagements',{...projectInput,name:'Unrelated project'})
 const task=await cmd('save:tasks',{engagementId:project.id,name:'Design',remainingSeconds:36000})
 const otherTask=await cmd('save:tasks',{engagementId:other.id,name:'Other design',remainingSeconds:36000})
 const terms={engagementId:project.id,mode:'hourly',amountMinor:100000,effortSeconds:36000,roundingSeconds:60,reason:'Original signed terms'}
 const budget=await cmd('budget:approve',await cmd('save:budgets',terms))
 const otherBudget=await cmd('budget:approve',await cmd('save:budgets',{...terms,engagementId:other.id,expenseBudgetMinor:10000}))
 const time=(day,end,engagement=project,work=task)=>cmd('time:save',{
  engagementId:engagement.id,taskId:work.id,personId:person.id,timezone,service:'Design',notes:'Documented design work',
  start:`2026-10-${day}T08:00:00-04:00`,end:`2026-10-${day}T${end}:00:00-04:00`,billable:false,
 },staff.cookie)
 const cases=async()=> (await state()).data.operationalCases.filter(row=>row.value.budgetRisk?.engagementId===project.id)
 const rule=async()=> (await state()).data.budgetRiskRules.find(row=>row.value.engagementId===project.id)
 const ruleInput={engagementId:project.id,metric:'hours',threshold:75,ownerId:person.id,reason:'Watch delivery hours'}
 const approvalInput=(r,b)=>({id:r.id,revision:r.revision,budgetId:b.id,budgetRevision:b.revision,confirm:'approve-budget-risk',reason:'Reviewed exact project terms'})
 await cmd('budgetRisk:save',ruleInput,staff.cookie,403)
 await cmd('budgetRisk:save',{...ruleInput,metric:'unrecognized'},owner,400)

 browser=await chromium.launch({headless:true})
 const context=await browser.newContext({ignoreHTTPSErrors:true})
 await context.addCookies(owner.split('; ').map(part=>{
  const at=part.indexOf('=')
  return {name:part.slice(0,at),value:part.slice(at+1),url:h.origin}
 }))
 const page=await context.newPage()
 page.setDefaultTimeout(10000)
 const rules=page.locator('#budget-risk-rules')
 await page.setViewportSize({width:1440,height:1000})
 const review=await page.goto(h.origin+'/app/review')
 assert.equal(review.status(),200)
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Review fits a 1440px viewport')
 await rules.locator('select[name=engagementId]').selectOption(project.id)
 await rules.getByLabel('Responsible person').selectOption(person.id)
 await rules.getByLabel('Configuration reason').fill(ruleInput.reason)
 await rules.getByRole('button',{name:'Save rule'}).click()
 await page.waitForURL('**/app/review?saved=1#budget-risk-rules')
 assert.match(await rules.innerText(),/Needs owner approval/)
 const saved=await rule()
 await cmd('budgetRisk:approve',approvalInput(saved,budget),staff.cookie,403)
 await rules.getByRole('checkbox').check()
 await rules.getByLabel('Approval reason').fill('Authorize one case for these exact terms')
 await rules.getByRole('button',{name:'Approve rule',exact:true}).click()
 assert.match(await rules.innerText(),/Active/)
 const approved=await rule()
 assert.equal(approved.value.approval.budgetRevision,budget.revision)
 assert.equal(approved.value.ownerId,person.id)

 await cmd('time:submit',await time('01','16',other,otherTask),staff.cookie)
 await cmd('time:submit',await time('02','12'),staff.cookie)
 const crossing=await time('03','12')
 assert.deepEqual(await cases(),[],'Other projects and unsubmitted work cannot trigger this rule')
 const payload={action:'time:submit',key:randomUUID(),id:crossing.id,revision:crossing.revision}
 const twin=await Promise.all([post('/api/gauge/command',payload,staff.cookie),post('/api/gauge/command',payload,staff.cookie)])
 assert.deepEqual(twin.map(r=>r.status),[200,200])
 const [submitted,replayed]=await Promise.all(twin.map(r=>r.json()))
 assert.deepEqual(replayed,submitted)
 await cmd('time:submit',crossing,staff.cookie,409)
 let [opened]=await cases()
 assert.equal((await cases()).length,1)
 assert.equal(opened.value.ownerId,person.id)
 assert.deepEqual(opened.value.source,{kind:'budgets',id:budget.id,revision:budget.revision})
 const evidence=opened.value.budgetRisk
 assert.deepEqual([evidence.ruleId,evidence.ruleRevision,evidence.threshold,evidence.previousActual,evidence.actual,evidence.limit],
  [approved.id,approved.revision,75,14400,28800,36000])
 assert(evidence.sources.some(row=>row.kind==='time'&&row.id===submitted.id&&row.revision===submitted.revision))
 const returned=await cmd('time:return',{...submitted,reason:'Clarify the review evidence'})
 await cmd('time:submit',returned,staff.cookie)
 assert.deepEqual(await cases(),[opened],'A second crossing on the same terms never opens another case')
 const visible=await state(staff.cookie)
 assert.deepEqual(visible.data.budgetRiskRules,[])
 assert.deepEqual(visible.data.operationalCases,[])
 for(const path of [`budgetRiskRules/${approved.id}`,`operationalCases/${opened.id}`])
  assert.equal((await request('/api/gauge/history/'+path,staff.cookie)).status,403)

 await page.setViewportSize({width:390,height:1000})
 await page.goto(h.origin+'/app/review#budget-risk-rules')
 const caseCard=page.locator('#case-'+opened.id)
 assert.match(await caseCard.innerText(),/Delivery reviewer/)
 assert.match(await caseCard.innerText(),/75%/)
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Review fits a 390px viewport')
 await rules.getByLabel('Pause reason').fill('Revisit after the change order')
 await rules.getByRole('button',{name:'Pause rule'}).click()
 assert.match(await rules.innerText(),/Paused/)
 const paused=await rule()

 const revised=await cmd('budget:approve',await cmd('save:budgets',{...terms,effortSeconds:57600,reason:'Additional approved delivery hours'}))
 await cmd('budgetRisk:approve',approvalInput(paused,budget),owner,409)
 await cmd('budgetRisk:approve',approvalInput(paused,revised),staff.cookie,403)
 const drafts=[await time('04','10'),await time('05','10')]
 await cmd('time:bulk-submit',{entries:drafts},staff.cookie)
 assert.deepEqual(await cases(),[opened],'The paused rule ignores a crossing under revised terms')
 const beforeApproval=(await state()).data.time.filter(row=>drafts.some(draft=>draft.id===row.id))
 await page.goto(h.origin+'/app/review#budget-risk-rules')
 assert.match(await rules.innerText(),/Paused/)
 await rules.getByRole('checkbox').check()
 await rules.getByLabel('Approval reason').fill('Review and authorize the new 16-hour budget')
 await rules.getByRole('button',{name:'Approve rule',exact:true}).click()
 assert.match(await rules.innerText(),/Active/)
 assert.deepEqual(await cases(),[opened],'Owner approval does not replay a crossing that happened while paused')
 const renewed=await rule()
 const returnedTogether=[]
 for(const row of beforeApproval) returnedTogether.push(await cmd('time:return',{id:row.id,revision:row.revision,reason:'Review corrected time evidence'}))
 await cmd('time:bulk-submit',{entries:returnedTogether},staff.cookie)
 const subsequent=await cases()
 assert.equal(subsequent.length,2)
 const newCase=subsequent.find(row=>row.id!==opened.id)
 assert.equal(newCase.value.source.revision,revised.revision)
 assert.equal(newCase.value.budgetRisk.ruleRevision,renewed.revision)
 assert.equal(newCase.value.budgetRisk.actual,43200,'Exact equality counts as reaching the rule threshold')

 const newer=await cmd('budget:approve',await cmd('save:budgets',{...terms,effortSeconds:72000,reason:'Another approved change order'}))
 await cmd('time:submit',await time('06','12'),staff.cookie)
 assert.equal((await cases()).length,2,'A changed budget disarms an active rule even without a manual pause')
 await page.goto(h.origin+'/app/review#budget-risk-rules')
 assert.match(await rules.innerText(),/Needs owner approval/)
 assert.equal(await rules.locator('[name=budgetRevision]').inputValue(),newer.revision)
 const history=await(await request('/api/gauge/history/budgetRiskRules/'+approved.id,owner)).json()
 assert(history.history.some(row=>row.revision===paused.revision&&row.value.status==='paused'))

 const expenseRule=await cmd('budgetRisk:save',{...ruleInput,engagementId:other.id,metric:'expenses',threshold:80,ownerId:''})
 await cmd('budgetRisk:approve',approvalInput(expenseRule,otherBudget))
 const expense=await cmd('expense:save',{engagementId:other.id,personId:person.id,date:'2026-10-01',description:'Project supplies',amountMinor:8000,reimbursable:false},staff.cookie)
 const submittedExpense=await cmd('expense:submit',expense,staff.cookie)
 const expenseCase=(await state()).data.operationalCases.find(row=>row.value.budgetRisk?.ruleId===expenseRule.id)
 assert.equal(expenseCase.value.ownerId,null,'The owner is responsible when nobody else is assigned')
 assert.deepEqual([expenseCase.value.budgetRisk.actual,expenseCase.value.budgetRisk.limit,expenseCase.value.budgetRisk.currency],[8000,10000,'USD'])
 assert.deepEqual(expenseCase.value.budgetRisk.sources,[{kind:'expenses',id:submittedExpense.id,revision:submittedExpense.revision}])
 assert.equal((await cases()).length,2,'A monetary crossing stays on its own project')
 assert.equal(h.providerRequests.length,h.mails.length,'No provider requests beyond test sign-in and invitations')
 console.log('PASS FOLLOWUP-003 budget-risk rule: native Review forms at 1440/390, exact crossing and replay, project and role scope, pause, and fresh approval for revised terms')
}finally{
 await browser?.close()
 await h.dispose()
}
