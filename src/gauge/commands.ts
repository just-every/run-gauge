import { recoveryOutcome } from './recovery-outcomes'
import { calendarEvidenceCommand } from './calendar-evidence'
import { vendorCommand } from './vendor-commitments'
import { lateFeePreview, lateFeeCommand } from './late-fees'
import { invoiceReminderCommand } from './invoice-reminders'
import { cashAssumptionCommand } from './cash-assumptions'
import { recoveryBaseline, recoveryFormPreview } from './recovery-feasibility'
import { learningPreview, learningCommand } from './learning'
import { analystCapture } from './analyst-snapshots'
import { scopeReviewCommand } from './scope-review'
import { intakeCommand } from './intake'
import { statusReportCommand, mayPublishStatus, assertMayReplyToStatus } from './client-status-reports'
import { retainerReviewCommand } from './retainer-overage-review'
import { clientPortalCommand } from './client-portal'
import { stripeCommand } from './stripe'
import { milestoneReviewCommand } from './milestone-review'
import { scopeChangePreview, scopeChangeCommand } from './scope-changes'
import { floatDeletionPreview, floatDeletionCommand } from './float-deletions'
import { floatAdoptionPreview, floatAdoptionCommand } from './float-native'
import { resourceActions } from './resource-manager'
import { revenueCommand } from './revenue-schedules'
import { invoiceMailCommand, dispatchInvoice } from './invoice-delivery'
import { readInvoiceDelivery } from './invoice-delivery-readback'
import { invoiceAccessCommand } from './invoice-access'
import { invoiceSettingsCommand } from './invoice-presentation'
import { nativeAdoptionPreview,nativeAdoptionCommand } from './kantata-native'
import { kantataCommand,kantataReport } from './kantata'
import { caseCommand,caseClosePreview,caseRecoveryPreview } from './operational-cases'
import { privacyCommand,privacyPreview } from './privacy'
import { verifyProviderFollowup,applyProviderFollowup } from './provider-followups'
import { syncCommand, advanceProviderSync } from './provider-health'
import { readCommercialDelivery, readCommercialSignature } from './commercial-readback'
import { jobCommand, dispatchProviderJob } from './provider-jobs'
import { providerRequest } from './provider-request'
import { githubCommand } from './github'
import { commercialCommand } from './commercial-proposals'
import { sendCommercial,dispatchCommercial } from './commercial-delivery'
import type { Bindings } from '../auth.server'
import { canonicalJson, sha256 } from '../modules/import-kit/src/d1/index'
import { type Value, need, text } from './model'
import { type Actor, Transaction, fence, get, finance } from './store'
import { scheduleCommand as retainerScheduleCommand } from './retainer-schedule'
import { phaseCommand, observeBudgetAlerts, recordBudgetAlerts } from './budget-phases'
import { budgetRiskCommand, canManageBudgetRisk } from './budget-risk-rules'
import { capCommand } from './budget-caps'
import { periodCommand,periodPreview } from './period-close'
import { catalog, approveTerms } from './catalog'
import { specialistHandoffCommand } from './specialist-handoff'
import { desktopTimerScope, timeCommand } from './time'
import { expenseCommand } from './expenses'
import { billingCommand } from './billing'
import { harvestCutoverAdopt, importCommand } from './imports'
import { proposalCommand, staffingRecoveryPreview } from './proposals'
import { opportunityCommand } from './pipeline'
import { resourceCommand } from './resources'
import { scheduleCommand } from './schedule'
import { delegationCommand } from './time-review'
import { timePolicyCommand } from './time-policy'
import { timesheetCommand } from './timesheets'
import { favoriteCommand } from './time-favorites'
import { taskCommand } from './tasks'
import { retainerPreview, retainerCommand } from './retainers'
import { deliveryPreview, deliveryCommand } from './delivery-schedule'
import { schedulePreview } from './schedule-preview'
import { templateCommand } from './delivery-templates'
import { rateCommand } from './rate-cards'
import { conversionCommand } from './sales-conversion'
import { targetCommand } from './billability'
import { approvalCommand } from './approval-policy'
import { projectScenarioCommand, projectScenarioPreview } from './project-scenarios'
import { demandScenarioCommand } from './demand-scenarios'
import { seal } from './audit'
import { milestoneDeliveryCommand, proofCommand, proofSource } from './milestone-delivery'
import { invoiceCommand } from './invoices'
import { invoiceCorrectionCommand } from './invoice-corrections'
import { receiptCommand } from './receipts'
import { fixedChargeCommand } from './fixed-charges'
import { estimateCommand,estimateCompare } from './estimates'
import { customCommand,customPreview } from './custom-fields'
import { clientCommand } from './clients'
import { leaveCommand } from './leave-approvals'
import { agencyProfileCommand } from './agency-profile'
import { fxCommand, consolidate } from './fx-rates'
import { browserTimerScope } from './browser-timer'
export async function command(env:Bindings,a:Actor,action:string,input:Value,draftRetry=0):Promise<any> {
 await fence(env,a)
 if(a.appKey){
  const {scope}=a.appKey
  const permitted=(scope===browserTimerScope&&action==='timer:start')
   ||(scope===desktopTimerScope&&(action==='timer:start'||action==='timer:stop'))
   ||(scope.split(' ').includes('time:write')&&action==='time:save')
  need(permitted,'Command is outside this app credential',403)
 }
 need(!a.clientScope||action==='scope:respond','Client scope review permits only its exact response',403)
 need(!a.clientChange||action==='change:respond','Client change review permits only its exact response',403)
 need(!a.clientPortal||['intake:submit','client:reply-status','retainer:approve-overage'].includes(action)||(!!a.clientScope&&action==='scope:respond')||(!!a.clientChange&&action==='change:respond')||(!!a.clientInvoice&&action==='invoice:client-dispute'),'Command is outside this project invitation',403)
 need(!a.clientInvoice||action==='invoice:client-dispute','Invoice access permits only an exact invoice dispute',403)
 need(!a.clientMilestone||action==='milestone:respond','Client review authorizes only an exact delivery response',403)
 need(a.role!=='resource-manager'||resourceActions.includes(action),'Resource managers plan permitted staffing only',403)
 need(a.role!=='accountant','Accountants have read-only access',403)
 // An agent grant prepares and withdraws proposals; every other effect needs a person.
 need(a.role!=='agent'||['proposal:prepare','proposal:withdraw'].includes(action),'Agents prepare proposals; a person approves them',403)
 if (['import:toggl:preview', 'import:toggl:read', 'import:toggl:originals'].includes(action)) return importCommand(env,a,action,input)
 if(action.startsWith('budgetRisk:'))need(canManageBudgetRisk(a),'Only the native owner can manage budget-risk rules',403)
 if(action==='client:reply-status')assertMayReplyToStatus(a)
 if(action==='client:publish-status'){
  need(!a.clientPortal&&a.session.kind==='native'&&(finance(a)||a.role==='lead'),'Native project lead or finance required',403)
  need(mayPublishStatus(a,await get(env,'engagements',text(input.engagementId,'Project'))),'This engagement is not assigned to you',403)
 }
 // GOVERN-005: earlier commands' audit rows join the chain before this one writes.
 await seal(env,action.startsWith('import:'))
 if(action.startsWith('stripe:'))return stripeCommand(env,a,action,input)
 if(action.startsWith('provider:'))return providerRequest(env,a,action,input)
 if(action==='providerJob:dispatch'){need(a.role==='owner','Only the owner dispatches provider jobs',403);const job=await get(env,'providerJobs',text(input.id,'Provider job'));return job.value.operation==='email:send'?(job.value.source.kind==='invoiceAccess'?dispatchInvoice(env,a,input):dispatchCommercial(env,a,input)):dispatchProviderJob(env,a,input)}
 if(action==='providerSync:advance')return advanceProviderSync(env,a,input)
 if(action.startsWith('github:'))return githubCommand(env,a,action,input)
 if(action==='invoice:delivery-readback')return readInvoiceDelivery(env,a,input)
 if(action==='commercial:delivery-readback')return readCommercialDelivery(env,a,input)
 if(action==='commercial:signature-readback')return readCommercialSignature(env,a,input)
 if(action==='commercial:send')return sendCommercial(env,a,input)
 if(action.startsWith('invoice:late-fee-')||action==='invoice:reminder-draft')need(finance(a),'Finance access required',403)
 if(action.startsWith('receipt:bank-'))need(finance(a),'Finance access required',403)
 if(action==='invoice:late-fee-preview')return lateFeePreview(env,a,input)
 if(action==='learning:preview')return learningPreview(env,a,input)
 if(action==='estimate:compare')return estimateCompare(env,a,input)
 if(action==='fx:consolidate')return consolidate(env,a,input)
 if(action==='floatAdopt:deletion-preview')return floatDeletionPreview(env,a,input)
 if(action==='floatAdopt:preview')return floatAdoptionPreview(env,a,input)
 if(action==='kantataAdopt:preview')return nativeAdoptionPreview(env,a,input)
 if(action==='kantata:report')return kantataReport(env,a,input)
 if(action.startsWith('kantata:')){const result=await kantataCommand(env,a,action,input);await seal(env,true);return result}
 if(action==='case:preview-close')return caseClosePreview(env,a,input)
 if(action==='case:preview-recovery')return caseRecoveryPreview(env,a,input)
 if(action==='privacy:preview'){const {snapshot,...preview}=await privacyPreview(env,a,input);return preview}
 if(action==='field:import-preview')return customPreview(env,a,input)
 if(action==='period:preview')return periodPreview(env,a,input)
 if(action==='change:preview')return scopeChangePreview(env,a,input)
 if(action==='recovery:outcome-capture'||action==='recovery:outcome-compare')return recoveryOutcome(env,a,action,input)
 if(action==='recovery:baseline')return recoveryBaseline(env,a,input)
 if(action==='recovery:preview')return recoveryFormPreview(env,a,input)
 if(action==='recovery:staffing-preview')return staffingRecoveryPreview(env,a,input)
 if(action==='projectScenario:preview')return projectScenarioPreview(env,a,input)
 if(action==='retainer:preview')return retainerPreview(env,a,input)
 if(action==='delivery:preview')return deliveryPreview(env,a,input)
 if(action==='staffing:preview')return schedulePreview(env,a,input)
 if(action.startsWith('import:')&&action!==harvestCutoverAdopt){const result=await importCommand(env,a,action,input);await seal(env,true);return result}
 if(action===harvestCutoverAdopt)need(a.role==='owner'&&a.session.kind==='native','Only the native owner can adopt a Harvest opening balance',403)
 const deliverable=await proofSource(env,a,action,input)
 const followupProof=action==='providerJob:apply-followup'?await verifyProviderFollowup(env,a,input):null
 const digestInput=followupProof?{...input,signature:'verified-workflow-proof'}:input
 const key=text(input.key,'Unique request key',200),digest=sha256(canonicalJson({...digestInput,file:input.file instanceof File?{name:input.file.name,size:input.file.size,hash:sha256(new Uint8Array(await input.file.arrayBuffer()))}:null,action}))
 const replay=async()=>{
  const previous=await env.DB.prepare('SELECT actor,digest,result FROM g_receipts WHERE key=?').bind(key).first<{actor:string;digest:string;result:string}>()
  if(!previous)return null
  need(previous.actor===a.session.operator.id&&previous.digest===digest,'Request key already used for different work',409)
  await fence(env,a)
  return JSON.parse(previous.result)
 }
 const previous=await replay()
 if(previous)return previous
 const tx=followupProof?.tx??new Transaction(env,a)
 tx.key=key;tx.action=action
 if(['save:clients','save:people','save:engagements','save:tasks'].includes(action))tx.customWrite={scope:action.slice(5),id:input.id,values:input.customFields}
 if(action==='opportunity:convert')tx.customWrite={scope:'engagements',values:input.customFields}
 const budgetAction=action==='calendarEvidence:confirm'?'time:save':action
 const alertInputs=await observeBudgetAlerts(env,tx,budgetAction)
 let result:Value|null=action.startsWith('privacy:')?await privacyCommand(env,a,tx,action,input):followupProof?await applyProviderFollowup(env,a,tx,input,followupProof):await retainerCommand(env,a,tx,action,input)
 if(action===harvestCutoverAdopt){
  try {result=await importCommand(env,a,action,input,tx)}
  catch(error){const duplicate=await replay();if(duplicate)return duplicate;throw error}
 }
 if(!result)result=await vendorCommand(env,a,tx,action,input)
 if(!result)result=await analystCapture(env,a,tx,action,input)
 if(!result)result=await learningCommand(env,a,tx,action,input)
 if(!result&&action==='invoice:reminder-draft')result=await invoiceReminderCommand(env,a,tx,input)
 if(!result)result=await lateFeeCommand(env,a,tx,action,input)
 if(!result)result=await cashAssumptionCommand(env,a,tx,action,input)
 if(!result)result=await floatDeletionCommand(env,a,tx,action,input)
 if(!result)result=await floatAdoptionCommand(env,a,tx,action,input)
 if(!result)result=await nativeAdoptionCommand(env,a,tx,action,input)
 if(!result)result=await caseCommand(env,a,tx,action,input)
 if(!result)result=await retainerReviewCommand(env,a,tx,action,input)
 if(!result)result=await retainerScheduleCommand(env,a,tx,action,input)
 if(!result)result=await intakeCommand(env,a,tx,action,input)
 if(!result)result=await statusReportCommand(env,a,tx,action,input)
 if(!result)result=await clientPortalCommand(env,a,tx,action,input)
 if(!result)result=await milestoneReviewCommand(env,a,tx,action,input)
 if(!result&&deliverable)result=await proofCommand(tx,deliverable,action,input)
 if(!result)result=await milestoneDeliveryCommand(env,a,tx,action,input)
 if(!result)result=await deliveryCommand(env,a,tx,action,input)
 if(!result)result=await templateCommand(env,a,tx,action,input)
 if(!result)result=await scheduleCommand(env,a,tx,action,input)
 if(!result)result=await resourceCommand(env,a,tx,action,input)
 if(!result)result=await opportunityCommand(env,a,tx,action,input)
 if(!result)result=await conversionCommand(env,a,tx,action,input)
 if(!result)result=await revenueCommand(env,a,tx,action,input)
 if(!result)result=await specialistHandoffCommand(env,a,tx,action,input)
 if(!result)result=await delegationCommand(env,a,tx,action,input)
 if(!result)result=await timePolicyCommand(env,a,tx,action,input)
 if(!result)result=await timesheetCommand(env,a,tx,action,input)
 if(!result)result=await favoriteCommand(env,a,tx,action,input)
 if(!result)result=await calendarEvidenceCommand(env,a,tx,action,input)
 if(!result)result=await taskCommand(env,a,tx,action,input)
 if(!result)result=await rateCommand(env,a,tx,action,input)
 if(!result)result=await targetCommand(env,a,tx,action,input)
 if(!result)result=await approvalCommand(env,a,tx,action,input)
 if(!result)result=await leaveCommand(env,a,tx,action,input)
 if(!result)result=await agencyProfileCommand(env,a,tx,action,input)
 if(!result)result=await fxCommand(env,a,tx,action,input)
 if(!result)result=await scopeReviewCommand(env,a,tx,action,input)
 if(!result)result=await scopeChangeCommand(env,a,tx,action,input)
 if(!result)result=await projectScenarioCommand(env,a,tx,action,input)
 if(!result)result=await demandScenarioCommand(env,a,tx,action,input)
 if(!result)result=await invoiceMailCommand(env,a,tx,action,input)
 if(!result)result=await invoiceAccessCommand(env,a,tx,action,input)
 if(!result)result=await invoiceSettingsCommand(env,a,tx,action,input)
 if(!result)result=await invoiceCommand(env,a,tx,action,input)
 if(!result)result=await invoiceCorrectionCommand(env,a,tx,action,input)
 if(!result)result=await receiptCommand(env,a,tx,action,input)
 if(!result)result=await fixedChargeCommand(env,a,tx,action,input)
 if(!result)result=await clientCommand(env,a,tx,action,input)
 if(!result)result=await periodCommand(env,a,tx,action,input)
 if(!result)result=await phaseCommand(env,a,tx,action,input)
 if(!result)result=await budgetRiskCommand(env,a,tx,action,input)
 if(!result)result=await capCommand(env,a,tx,action,input)
 if(!result)result=await syncCommand(env,a,tx,action,input)
 if(!result)result=await jobCommand(env,a,tx,action,input)
 if(!result)result=await commercialCommand(env,a,tx,action,input)
 if(!result)result=await estimateCommand(env,a,tx,action,input)
 if(!result)result=await customCommand(env,a,tx,action,input)
 if(!result)result=await catalog(env,a,tx,action,input)
 if(!result&&['budget:approve','milestone:approve'].includes(action))result=await approveTerms(env,a,tx,action==='budget:approve'?'budgets':'milestones',input)
 if(!result){
  try{result=await timeCommand(env,a,tx,action,input)}
  catch(error){
   // A concurrent stop or discard can change the timer before this request reads it.
   if(action.startsWith('timer:')){
    const receipt=await replay()
    if(receipt)return receipt
   }
   throw error
  }
 }
 if(!result)result=await expenseCommand(env,a,tx,action,input)
 if(!result)result=await billingCommand(env,a,tx,action,input)
 if(!result)result=await proposalCommand(env,a,tx,action,input)
 need(result,'Unknown action')
 await recordBudgetAlerts(tx,alertInputs,budgetAction,result)
 const acknowledgement={id:result.id??null,revision:result.revision??null,saved:true};
 tx.sql('INSERT INTO g_receipts(key,actor,digest,result) VALUES(?,?,?,?)',key,a.session.operator.id,digest,JSON.stringify(acknowledgement))
 try {await tx.commit()}catch(error){const receipt=await replay();if(receipt)return receipt
  // Drafts can race a source reservation or table observation. Rebuild the
  // failed atomic batch once, with the original request key and all checks.
  if(draftRetry===0&&(action==='retainer:draft-overage'||action==='vendorBill:save'&&!input.id))return command(env,a,action,input,1)
  throw error}

 // Mutations acknowledge identifiers only: private rate snapshots never leak through staff receipts.
 return {...acknowledgement,...(result.shownOnceToken?{token:result.shownOnceToken}:{})}
}
export function publicResult(value:any):any {if(value?.value){const v={...value.value};delete v.economics;return {...value,value:v}}return value}
