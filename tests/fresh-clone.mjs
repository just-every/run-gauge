// Opt-in full acceptance journey. Run after committing the candidate, with Chromium
// installed (`pnpm exec playwright install chromium`). All records are synthetic.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,rm,readFile,mkdir,copyFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import {freePort,journeyCli} from './gauge-cli-journey.mjs'
const require=createRequire(import.meta.url),{chromium}=require('@playwright/test')
const root=await mkdtemp(join(tmpdir(),'gauge-fresh-')),source=join(root,'source'),restore=join(root,'restore'),evidence=process.env.GAUGE_EVIDENCE_DIR
let browser,stage='clone';const viewportWidth=Number(process.env.GAUGE_VIEWPORT_WIDTH??1440);assert([1440,390].includes(viewportWidth),'Choose acceptance viewport 1440 or 390')
const cli=journeyCli(value=>stage=value),{run,stop}=cli

try{
 execFileSync('git',['clone','--quiet','--no-hardlinks',resolve('.'),source],{stdio:'pipe'});run(source,['check']);run(source,['describe']);run(source,['install'])
 const sourcePort=await freePort();run(source,['setup','--owner-email','journey@example.test','--host','127.0.0.1','--port',String(sourcePort)])
 const entry=await cli.start(source,'dev',sourcePort)
 browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});const context=await browser.newContext({viewport:{width:viewportWidth,height:1000}}),page=await context.newPage();stage='native entry and first-run setup';await page.goto(entry);await page.getByRole('checkbox').check();await page.getByRole('button',{name:'Finish setup'}).click();await page.waitForURL('**/app')
 const origin=new URL(page.url()).origin
 const cmd=async(action,input={})=>{stage=`command ${action}`;const response=await context.request.post(origin+'/api/gauge/command',{headers:{origin},data:{action,key:randomUUID(),...input}});assert(response.ok(),`${action} status ${response.status()}`);return response.json()}
 const state=async()=>(await context.request.get(origin+'/api/gauge/state')).json()
 const person=await cmd('save:people',{name:'Journey person',timezone:'Australia/Brisbane'}),client=await cmd('save:clients',{name:'Journey client'}),eng=await cmd('save:engagements',{name:'Journey engagement',clientId:client.id,leadId:person.id,members:[person.id],scope:'Synthetic browser acceptance work',timezone:'Australia/Brisbane'}),task=await cmd('save:tasks',{engagementId:eng.id,name:'Design',remainingSeconds:3600}),budget=await cmd('save:budgets',{engagementId:eng.id,mode:'hourly',amountMinor:100000,effortSeconds:36000,roundingSeconds:60,reason:'Journey agreement'});await cmd('budget:approve',budget)
 // Wrapping native-select labels include their options; use the public form field name.
 stage='rate form';await page.goto(origin+'/app/rates');let form=page.locator('section').filter({has:page.getByRole('heading',{name:'Add rate version',exact:true})}).locator('form');await form.locator('select[name="personId"]').selectOption(person.id);await form.getByLabel('Effective date').fill('2026-01-01');await form.getByLabel('Cost per hour').fill('50.00');await form.getByLabel('Bill per hour').fill('100.00');await form.getByRole('button',{name:'Save'}).click();await page.waitForURL('**/app/rates?saved=1')
 stage='manual time form';await page.goto(origin+'/app/time');form=page.locator('section').filter({has:page.getByRole('heading',{name:'Manual time',exact:true})}).locator('form');await form.locator('select[name="engagementId"]').selectOption(eng.id);await form.locator('select[name="personId"]').selectOption(person.id);await form.locator('select[name="taskId"]').selectOption(task.id);await form.getByLabel('Start',{exact:true}).fill('2026-10-01T09:00');await form.getByLabel('End',{exact:true}).fill('2026-10-01T10:00');await form.getByLabel('Work timezone').fill('Australia/Brisbane');await form.getByLabel('Work notes').fill('Original draft');await form.getByRole('button',{name:'Save'}).click()
 let time=(await state()).data.time[0];time=await cmd('time:submit',time);time=await cmd('time:return',{...time,reason:'Clarify notes'});stage='returned time correction form';await page.goto(origin+'/app/time?edit='+time.id);form=page.locator('section').filter({has:page.getByRole('heading',{name:'Correct time entry',exact:true})}).locator('form');await form.getByLabel('Work notes').fill('Reviewed delivery');await form.getByRole('button',{name:'Save'}).click();time=(await state()).data.time[0];time=await cmd('time:submit',time);await cmd('time:approve',time)
 await cmd('save:rates',{personId:person.id,service:'*',effective:'2026-10-02',costMinor:7000,billMinor:12000});assert.equal((await state()).data.time[0].value.economics.billMinor,10000)
 await cmd('save:calendars',{personId:person.id,from:'2026-10-01',to:'2026-11-30',dailySeconds:28800,weekdays:'1,2,3,4,5',timezone:'Australia/Brisbane'});await cmd('save:staffing',{personId:person.id,engagementId:eng.id,from:'2026-11-02',to:'2026-11-06',dailySeconds:14400,commitment:'committed'});await cmd('save:staffing',{personId:person.id,engagementId:eng.id,from:'2026-11-02',to:'2026-11-06',dailySeconds:7200,commitment:'tentative'})
 stage='review missing time and source link';await page.goto(origin+'/app/review?from=2026-10-01&to=2026-10-07');assert(await page.getByText('missing time',{exact:false}).count()>0);await page.locator('.g-exceptions li').filter({has:page.getByText('missing time',{exact:true})}).getByRole('link').click();await page.waitForURL('**/app/time');await page.locator(`a.g-record[href="/app/time?edit=${time.id}"]`).first().click();await page.waitForURL('**/app/time?edit=*');stage='capacity committed staffing';await page.goto(origin+'/app/capacity?from=2026-11-01&to=2026-11-30');assert(await page.getByText('Scheduled 20 h committed + 10 h tentative',{exact:false}).count()>0)
 stage='billing packet form';await page.goto(origin+'/app/billing');form=page.locator('section').filter({has:page.getByRole('heading',{name:'Prepare packet',exact:true})}).locator('form');await form.locator('select[name="engagementId"]').selectOption(eng.id);await form.getByLabel('Packet title').fill('Journey packet');await form.locator(`input[name="sources"][value="time:${time.id}"]`).check();await form.getByRole('button',{name:'Save'}).click();await page.getByRole('button',{name:'Approve exact packet',exact:true}).click();const download=page.waitForEvent('download');await page.getByRole('link',{name:'Download approved CSV'}).click();const artifact=await download;assert(artifact.suggestedFilename().endsWith('.csv'))
 const anonymous=await browser.newContext({viewport:{width:viewportWidth,height:1000}});assert.equal((await anonymous.request.get(origin+'/api/gauge/state')).status(),401)
 if(evidence){await mkdir(evidence,{recursive:true});const visitor=await anonymous.newPage();for(const [name,path] of [['lobby','/'],['signin','/signin']]){stage=`public ${name} ${viewportWidth}`;await visitor.goto(origin+path);await visitor.screenshot({path:join(evidence,`${name}-${viewportWidth}.png`),fullPage:true})}}
 await anonymous.close()
 stage='ungranted development staff'
 const staffContext=await browser.newContext({viewport:{width:viewportWidth,height:1000}}),staffPage=await staffContext.newPage()
 await staffPage.goto(entry);await staffPage.waitForURL('**/app')
 await staffPage.goto(origin+'/auth/dev/enter?as=signed-out')
 await staffPage.goto(origin+'/signin?returnTo=%2Fapp')
 await staffPage.getByRole('link',{name:/Dev staff/}).click()
 assert.equal(await staffPage.getByRole('heading',{name:'Workspace access required'}).count(),1)
 assert.equal((await staffContext.request.get(origin+'/api/gauge/state')).status(),403)
 const staffId=(await(await staffContext.request.get(origin+'/auth/session')).json()).operator.id
 await cmd('grant',{operatorId:staffId,personId:person.id,role:'staff',enabled:true})
 assert.equal((await staffPage.reload()).status(),200)
 assert.equal((await staffContext.request.get(origin+'/api/gauge/state')).status(),200)
 assert.equal((await staffContext.request.get(origin+'/app/billing')).status(),404)
 await cmd('grant',{operatorId:staffId,personId:person.id,role:'staff',enabled:false})
 assert.equal((await staffContext.request.get(origin+'/api/gauge/state')).status(),403)
 await staffContext.close()
 // Agent preparation: the dev agent persona prepares, the owner decides on the Review page.
 stage='agent persona and grant';await page.goto(origin+'/auth/dev/enter?as=agent');const agentId=(await(await context.request.get(origin+'/auth/session')).json()).operator.id;await page.goto(origin+'/auth/dev/enter?as=owner');await cmd('grant',{operatorId:agentId,role:'agent',enabled:true,purpose:'staffing',engagementIds:[eng.id]});await page.goto(origin+'/auth/dev/enter?as=agent')
 const evidenceItems=[{source:'calendar:journey-planning',summary:'Synthetic consented calendar entry'}],staffing=await cmd('proposal:prepare',{kind:'staffing',engagementId:eng.id,assumptions:'Synthetic browser acceptance proposal',evidence:evidenceItems,plan:{alternatives:[{personId:person.id,from:'2026-11-09',to:'2026-11-13',dailySeconds:7200,rationale:'Continues the design work'}]}})
 await page.goto(origin+'/auth/dev/enter?as=owner');stage='approve agent proposal on review';await page.goto(origin+'/app/review');await page.locator(`[id="${staffing.id}"]`).getByRole('button',{name:'Approve A'}).click();await page.waitForURL('**/app/review?saved=1')
 // Finish the staffing decision before changing purpose: a new grant fences old open proposals.
 await cmd('grant',{operatorId:agentId,role:'agent',enabled:true,purpose:'change-order',engagementIds:[eng.id]});await page.goto(origin+'/auth/dev/enter?as=agent')
 const change=await cmd('proposal:prepare',{kind:'change-order',engagementId:eng.id,assumptions:'Synthetic browser acceptance proposal',evidence:evidenceItems,plan:{mode:'hourly',amountMinor:20000,effortSeconds:7200,roundingSeconds:60,brief:'Synthetic extra scope awaiting a decision'}})
 await page.goto(origin+'/auth/dev/enter?as=owner')
 const proposals=(await state()).data.proposals;assert.equal(proposals.find(r=>r.id===staffing.id).value.status,'approved');assert.equal(proposals.find(r=>r.id===change.id).value.status,'proposed')
 const fixture=join(source,'tests/fixtures/harvest'),files={};for(const name of['clients.csv','people.csv','projects.csv','time.csv','finance.json'])files[name]=await readFile(join(fixture,name),'utf8');const pack={manifest:{...JSON.parse(await readFile(join(fixture,'manifest.json'),'utf8')),currency:'USD'},files},preview=await cmd('import:preview',{package:pack});let job=await cmd('import:create',{package:pack,fingerprint:preview.fingerprint});while(job.state!=='completed')job=await cmd('import:resume',{id:job.id});job=await cmd('import:undo',{id:job.id});while(job.state!=='undone')job=await cmd('import:resume',{id:job.id})
 for(const width of[viewportWidth]){await page.setViewportSize({width,height:1000});for(const section of['review','engagements','time','expenses','capacity','rates','billing','imports','access']){stage=`responsive ${section} ${width}`;await page.goto(origin+'/app/'+section+(section==='review'?'?from=2026-10-01&to=2026-10-07':section==='capacity'?'?from=2026-11-01&to=2026-11-30':''));assert.equal(await page.locator('h1').count(),1);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${section} fits ${width}px`);if(evidence){await mkdir(evidence,{recursive:true});await page.screenshot({path:join(evidence,`${section}-${width}.png`),fullPage:true})}}}
 await browser.close();browser=undefined;await stop()
 run(source,['build']);await cli.start(source,'preview',sourcePort);await stop()
 const archive=join(source,'exports/dataset.rer');run(source,['export','--output','exports/dataset.rer'])
 const verifyScript=['run','--script','scripts/installer/verify-backup.mjs']
 assert.match(run(source,[...verifyScript,archive]),/Archive 1 passed integrity checks/)
 execFileSync('git',['clone','--quiet','--no-hardlinks',resolve('.'),restore],{stdio:'pipe'});run(restore,['check']);run(restore,['describe']);run(restore,['install']);await mkdir(join(restore,'exports'),{recursive:true});await copyFile(archive,join(restore,'exports/dataset.rer'));run(restore,['import','--input','exports/dataset.rer','--yes']);run(restore,['export','--output','exports/restored.rer'])
 assert.match(run(restore,[...verifyScript,archive,'exports/restored.rer']),/The archives (match|have identical schema)/)
 const restorePort=await freePort();run(restore,['setup','--owner-email','journey@example.test','--host','127.0.0.1','--port',String(restorePort)])
 const restoredEntry=await cli.start(restore,'dev',restorePort)
 browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});const restoredContext=await browser.newContext({viewport:{width:viewportWidth,height:1000}}),restoredPage=await restoredContext.newPage();stage='restored native entry';await restoredPage.goto(restoredEntry);await restoredPage.waitForURL(url=>!url.pathname.startsWith('/__dev/'));await restoredPage.goto(new URL('/app/billing',restoredPage.url()).href);stage=`restored billing at ${new URL(restoredPage.url()).pathname}`;assert(await restoredPage.getByRole('link',{name:'Download approved CSV'}).count()>0);await restoredPage.goto(new URL('/app/review',restoredPage.url()).href);stage=`restored proposal at ${new URL(restoredPage.url()).pathname}`;assert.equal(await restoredPage.locator(`article[id="${change.id}"]`).count(),1)
 await browser.close();browser=undefined;await stop();await cli.reset(restore)
 console.log('Fresh-clone rer check, describe, setup, build, preview health/stop, native entry, correction, rate history, billing, privacy, Harvest undo, responsive UI, archive restore and disposable reset completed, with agent preparation and review.')
}catch(error){console.error(`Fresh-clone journey failed at ${stage} (${error?.name??'Error'}). Credential-bearing URLs and child output are withheld.`);process.exitCode=1}finally{await browser?.close().catch(()=>{});await stop();await rm(root,{recursive:true,force:true})}
