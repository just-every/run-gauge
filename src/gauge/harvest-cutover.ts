import type { Bindings } from '../auth.server'
import { canonicalJson, sha256 } from '../modules/import-kit/src/d1/index'
import { harvestTargetId } from './harvest'
import { harvestInvoicePeriod } from './harvest-finance'
import { plusDays } from './invoices'
import { date, decode, Fault, integer, need, text, workDate, type RecordRow, type Value } from './model'
import { type Actor, type Transaction } from './store'

export type HarvestCutoverJob = { id:string; namespace:string; principal_id:string; fingerprint:string; fence:number; state:string }
const harvestOpeningAccount = "json_extract(data,'$.harvestOpening.account')"
const openingNamespace = "json_extract(data,'$.harvestOpening.namespace')"
const openingSourceId = "json_extract(data,'$.harvestOpening.invoiceId')"
const minor=(value:unknown,label:string)=>integer(typeof value==='string'&&/^-?\d+$/.test(value)?Number(value):value,label,-Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER)

function originalDueDate(value:unknown,issueDate:string) {
 try {
  const dueDate=date(value)
  return dueDate>=issueDate?dueDate:null
 } catch(error) {
  if(error instanceof Fault)return null
  throw error
 }
}

export async function harvestCutoverJobs(env:Bindings) {
 return (await env.DB.prepare("SELECT id,namespace FROM ik_jobs WHERE destination='gauge' AND state='completed' ORDER BY rowid DESC").all<{id:string;namespace:string}>()).results
}

export async function harvestCutoverHeld(env:Bindings,namespace:string) {
 return !!await env.DB.prepare(`SELECT 1 FROM g_invoices WHERE ${openingNamespace}=? LIMIT 1`).bind(namespace).first()
}

export async function planHarvestCutover(env:Bindings,a:Actor,input:Value,job:HarvestCutoverJob,manifest:Value,invoices:Value[],payments:Value[]) {
 const cutoverDate=date(input.cutoverDate)
 need(cutoverDate.endsWith('-01'),'Choose the first day after the complete comparison month')
 const priorDay=plusDays(cutoverDate,-1),month=priorDay.slice(0,7),from=date(month+'-01')
 const account=text(manifest.sourceCoverage?.invoices?.account,'Reviewed Harvest account')
 const comparison={
  invoiceCount:integer(input.invoiceCount,'Shadow invoice count'),
  invoiceMinor:minor(input.invoiceMinor,'Shadow invoice total'),
  paymentCount:integer(input.paymentCount,'Shadow payment count'),
  paymentMinor:minor(input.paymentMinor,'Shadow payment total'),
 }
 const {totals,openings}=harvestInvoicePeriod(invoices,payments,from,cutoverDate)
 const findings=[]
 if(a.currency!=='USD'||manifest.currency!=='USD')findings.push('Cutover requires a USD agency and USD Harvest capture.')
 if(cutoverDate>workDate(Date.now(),a.timezone))findings.push('Cutover can be confirmed once the comparison month has ended in the agency timezone.')
 const paymentRange=manifest.sourceCoverage?.payments?.historyRange
 if(['invoices','payments'].some(kind=>{
  const range=manifest.sourceCoverage?.[kind]?.historyRange
  return !range||range.from>from||range.to<priorDay
 }))findings.push('Harvest invoice and payment coverage must include the complete comparison month.')
 if(canonicalJson(comparison)!==canonicalJson(totals))findings.push('Monthly invoice or payment totals differ. Reconcile the comparison before adopting.')
 const [projects,clients,archives,existing,reversal]=await env.DB.batch<RecordRow>([
  env.DB.prepare("SELECT id,revision,data FROM g_engagements WHERE json_extract(data,'$.source.namespace')=?").bind(job.namespace),
  env.DB.prepare("SELECT id,revision,data FROM g_clients WHERE json_extract(data,'$.source.namespace')=?").bind(job.namespace),
  env.DB.prepare("SELECT id,revision,data FROM g_archives WHERE json_extract(data,'$.source.namespace')=? AND json_extract(data,'$.harvestFinance.kind')='invoices'").bind(job.namespace),
  env.DB.prepare(`SELECT id,revision,data FROM g_invoices WHERE ${harvestOpeningAccount}=? OR ${openingNamespace}=?`).bind(account,job.namespace),
  env.DB.prepare("SELECT id FROM ik_jobs WHERE destination='gauge' AND namespace=? AND state IN ('undoing','rolling_back') LIMIT 1").bind(job.namespace),
 ])
 if(reversal.results.length)findings.push('Finish the pending Harvest reversal before cutover.')
 const openingsInScope=existing.results.map(decode)
 if(openingsInScope.some(row=>row.value.harvestOpening.account!==account))findings.push('This import namespace is already linked to a different Harvest account.')
 const adopted=new Map(openingsInScope.filter(row=>row.value.harvestOpening.account===account).map(row=>[row.value.harvestOpening.invoiceId,row]))
 if([...adopted.values()].some(row=>row.value.harvestOpening.cutoverDate!==cutoverDate))findings.push('This Harvest account already has a different cutover date.')
 const byId=(rows:RecordRow[])=>new Map(rows.map(decode).map(row=>[row.id,row]))
 const projectRows=byId(projects.results),clientRows=byId(clients.results),archiveRows=byId(archives.results)
 const candidates=openings.map(({invoice,openingMinor,paidMinor,problems})=>{
  const archive=archiveRows.get(harvestTargetId(job.namespace,'archives','invoices:'+invoice.id))
  const project=projectRows.get(harvestTargetId(job.namespace,'engagements',invoice.projectId))
  const client=clientRows.get(harvestTargetId(job.namespace,'clients',invoice.clientId))
  const prior=adopted.get(invoice.id)
  const reference=typeof invoice.reference==='string'&&invoice.reference.trim()&&invoice.reference.length<=200?invoice.reference:null
  const dueDate=originalDueDate(invoice.dueDate,invoice.date)
  if(paymentRange?.from>invoice.date){
   problems.push(`Harvest payment history starts on ${paymentRange.from}. Include payment history back to the original invoice date, ${invoice.date}.`)
  }
  if(!reference)problems.push('Map the original Harvest invoice reference before adoption.')
  if(invoice.currency!=='USD'||!dueDate)problems.push('A USD invoice with a valid original due date on or after issue is required.')
  if(!client||client.value.merge||!project||project.value.clientId!==client.id||project.value.currency!=='USD'||project.value.type==='internal')problems.push('Link the invoice to an active Harvest client and its USD engagement.')
  if(!archive||canonicalJson(archive.value.harvestFinance.record)!==canonicalJson(invoice))problems.push('The retained source invoice is unavailable or changed.')
  const fingerprint=sha256(canonicalJson({job,account,cutoverDate,comparison,totals,invoice,archive:archive??null,project:project??null,client:client??null,currency:a.currency,timezone:a.timezone}))
  const review={invoiceId:invoice.id,reference,sourceIssueDate:invoice.date,dueDate,openingMinor,adoptedId:prior?.id??null,problems,fingerprint}
  return {review,archive,project,client,invoice,paidMinor}
 })
 return {jobId:job.id,namespace:job.namespace,account,month,cutoverDate,totals,comparison,findings,candidates}
}

export async function commitHarvestOpening(tx:Transaction,input:Value,job:HarvestCutoverJob,plan:Awaited<ReturnType<typeof planHarvestCutover>>) {
 const invoiceId=text(input.invoiceId,'Harvest invoice ID',200)
 const candidate=plan.candidates.find(c=>c.review.invoiceId===invoiceId)
 need(!plan.findings.length,plan.findings.join(' '),409)
 need(candidate,'Choose an open invoice from the comparison',409)
 const {review,archive,project,client,invoice,paidMinor}=candidate
 need(!review.adoptedId,'This Harvest invoice was already adopted',409)
 need(!review.problems.length&&archive&&project&&client&&review.reference&&review.dueDate&&review.openingMinor>0,review.problems.join(' ')||'Invoice is not eligible',409)
 need(input.fingerprint===review.fingerprint,'Cutover inputs changed. Review a fresh comparison.',409)
 need(input.confirm==='adopt-harvest-opening','Explicitly confirm the Harvest opening balance')
 const reason=text(input.reason,'Cutover reason')
 tx.guard("EXISTS(SELECT 1 FROM ik_jobs WHERE id=? AND state='completed' AND fingerprint=? AND fence=?)",job.id,job.fingerprint,job.fence)
 tx.guard("NOT EXISTS(SELECT 1 FROM ik_jobs WHERE destination='gauge' AND namespace=? AND state IN ('undoing','rolling_back'))",job.namespace)
 tx.guard('EXISTS(SELECT 1 FROM g_agency WHERE singleton=1 AND currency=? AND timezone=?)',tx.actor.currency,tx.actor.timezone)
 tx.guard(`NOT EXISTS(SELECT 1 FROM g_invoices WHERE ${harvestOpeningAccount}=? AND (${openingSourceId}=? OR json_extract(data,'$.harvestOpening.cutoverDate')<>?))`,plan.account,invoiceId,plan.cutoverDate)
 tx.guard(`NOT EXISTS(SELECT 1 FROM g_invoices WHERE ${openingNamespace}=? AND ${harvestOpeningAccount}<>?)`,job.namespace,plan.account)
 tx.observe('archives',archive);tx.observe('clients',client);tx.observe('engagements',project)
 const identity=sha256(canonicalJson([plan.account,invoiceId]))
 const harvestOpening={
  account:plan.account,namespace:job.namespace,invoiceId,reference:review.reference,sourceIssueDate:invoice.date,
  cutoverDate:plan.cutoverDate,sourceAmountMinor:invoice.amountMinor,priorPaidMinor:paidMinor,openingMinor:review.openingMinor,
  jobId:job.id,archiveId:archive.id,archiveRevision:archive.revision,reviewFingerprint:review.fingerprint,
  month:plan.month,sourceTotals:plan.totals,shadowTotals:plan.comparison,reason,adoptedBy:tx.actor.session.operator.id,adoptedAt:Date.now(),
 }
 // The ledger requires a packet foreign key. This custody row has no work,
 // billing reservations, approval, export or issuance path.
 const packet=await tx.record('packets',{engagementId:project.id,clientId:client.id,title:'Harvest opening balance',status:'opening-balance',currency:'USD',lines:[],totalMinor:review.openingMinor},undefined,'harvest-packet-'+identity)
 return tx.record('invoices',{
  packetId:packet.id,packetRevision:packet.revision,engagementId:project.id,clientId:client.id,clientSnapshot:client,
  number:'HARVEST-'+identity.slice(0,20),reference:review.reference,issueDate:plan.cutoverDate,dueDate:review.dueDate,
  currency:'USD',totalMinor:review.openingMinor,lines:[],harvestOpening,
 },undefined,'harvest-invoice-'+identity)
}
