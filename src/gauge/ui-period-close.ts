import { needsIndependentReview } from './approval-policy'
import type { Actor } from './store'
import { finance } from './store'
import type { Report } from './ui-describe'
import type { Kind,Row,Value } from './model'
import { form,input,area,amount,check,decision,escape as e } from './ui-forms'
import { nextBillingMonth,rollForwardSources } from './period-close'
import { authorizedDelivery } from './milestone-delivery'
import { latestBudget } from './budget-caps'
import { money } from './ui-format'

function rollForwardSection(close:Row,report:Report,reopened:boolean){
 const d=report.data,month=nextBillingMonth(close)
 const drafts=d.packets.filter(p=>p.value.closeId===close.id)
 const links=drafts.map(p=>`<p><a href="/app/billing#${e(p.id)}">${e(p.value.title)}</a> · ${e(p.value.status)} · ${money(p.value.totalMinor,p.value.currency)}</p>`).join('')
 if(reopened)return links
 if(d.periodCloses.some(c=>c.value.month===month&&!d.periodReopens.some(r=>r.value.closeId===c.id)))return links+`<p>${e(month)} is closed.</p>`
 const unreserved=new Set(report.exceptions.filter(x=>x.type==='unbilled approved work').map(x=>x.source))
 const groups=new Map<Row,string[]>()
 for(const [key,line] of rollForwardSources(close)){
  const row=d[line.kind as Kind].find(r=>r.id===line.id)
  if(!row||row.revision!==line.revision)continue
  const v=row.value,project=d.engagements.find(p=>p.id===v.engagementId)
  if(!project||project.value.type==='internal'||line.currency!==project.value.currency)continue
  if(line.kind==='retainerCharges'){
   if(d.retainerSchedules.some(s=>s.id===v.scheduleId&&s.value.heldPeriodIds.includes(v.periodId)))continue
   if(d.packets.some(p=>p.value.status!=='cancelled'&&p.value.lines.some((l:Value)=>l.kind===line.kind&&l.sourceId===row.id)))continue
  }else if(!unreserved.has(key))continue
  if(line.kind==='time'&&latestBudget(d.budgets,project.id)?.value.notToExceed)continue
  if(line.kind==='milestones'&&!authorizedDelivery(v))continue
  if(line.kind==='expenses'&&(v.clientRecoveryMinor??v.amountMinor)!==line.amountMinor)continue
  const label=[v.notes||v.description||v.name||'Time entry',v.workDate??v.due??v.date,money(line.amountMinor,line.currency)].join(' · ')
  const fields=groups.get(project)??[]
  fields.push(check('sources',label,false,key))
  groups.set(project,fields)
 }
 const forms=[...groups].map(([project,fields])=>form('period:roll-forward',`${month} billing draft · ${project.value.name}`,
  `<input type="hidden" name="engagementId" value="${e(project.id)}"><fieldset class="g-checklist"><legend>Unbilled work from ${e(close.value.month)}</legend>${fields.join('')}</fieldset>`,close,'Create next-month draft')).join('')
 return links+(forms||'<p>No eligible unbilled work remains to carry forward.</p>')
}
export function periodCloseSection(a:Actor,report:Report,preview?:Value){
 if(!finance(a))return ''
 const d=report.data,month=preview?.month??report.from.slice(0,7)
 const closed=d.periodCloses.map(c=>{const reopened=d.periodReopens.find(r=>r.value.closeId===c.id);return `<article class="g-card"><h3>${e(c.value.month)} · ${reopened?'Reopened':'Closed'}</h3><p>${e(c.value.reason)}</p><p>${e(c.value.wipReconciliation)}</p><p>Time held through ${e(c.value.snapshot.timeLock.lockThrough)} · retainer snapshots linked ${c.value.snapshot.checklist.retainers.map((r:Value)=>r.periods.filter((p:Value)=>p.closeId).length).reduce((n:number,v:number)=>n+v,0)}</p><a href="/api/gauge/closes/${e(c.id)}">Download immutable reconciliation</a>${rollForwardSection(c,report,!!reopened)}${reopened?`<p>Reopened: ${e(reopened.value.reason)}</p>`:form('period:reopen-prepare','Prepare an agency reopen',area('reason','Agency reopening reason'),c,'Prepare reopen')}</article>`}).join('')
 const prepared=d.periodCloseDrafts.filter(x=>x.value.status==='prepared'&&!d.periodCloses.some(c=>c.value.month===x.value.month&&c.value.closedAt>=x.value.createdAt)).map(x=>`<p>${e(x.value.month)} · ${e(x.value.reason)} · reviewed reconciliation snapshot</p>${needsIndependentReview(d.approvalPolicies[0],x.value.review)&&x.value.createdBy===a.session.operator.id?'<p>Needs an independent approver</p>':decision('period:approve','Close reviewed period',x)}`).join('')
 const reopens=d.periodReopenRequests.filter(x=>x.value.status==='prepared').map(x=>`<p>${e(x.value.reason)} · Time cutoff ${e(x.value.timePolicy.lockThrough)} → ${e(x.value.proposedLockThrough)}</p>${needsIndependentReview(d.approvalPolicies[0],x.value.review)&&x.value.createdBy===a.session.operator.id?'<p>Needs an independent approver</p>':decision('period:reopen','Authorize agency reopen',x)}`).join('')
 const families=[...new Map(d.retainers.map(r=>[r.value.rootId,r])).values()]
 const exceptionFields=families.map(r=>area('retainerException:'+r.value.rootId,`Open retainer exception: ${r.value.terms.name}`,preview?.input.retainerExceptions[r.value.rootId]??'',false)).join('')
 const invoices=d.invoices.filter(i=>i.value.issueDate.slice(0,7)===month&&!d.periodMatches.some(m=>m.value.invoiceId===i.id))
 const matches=invoices.map(i=>form('period:match',`Reconcile invoice ${i.value.number}`,`<input type="hidden" name="invoiceId" value="${e(i.id)}"><input type="hidden" name="invoiceRevision" value="${e(i.revision)}">`+input('month','Agency month',month,'month')+input('system','Accounting system')+input('externalId','External invoice identity')+amount('amountDollars',`External net amount (${i.value.currency})`,i.value.totalMinor)+input('currency','Currency',i.value.currency)+input('reference','Reconciliation evidence reference')+area('reason','Reconciliation reason'),undefined,'Record reconciliation')).join('')
 let review=''
 if(preview){const x=preview.snapshot.checklist;review=`<h3>Review ${e(month)}</h3><ul>${x.blocking.map((b:Value)=>`<li>${e(b.reason)} · ${e(b.kind)} ${e(b.id)}</li>`).join('')||'<li>No blocking checklist items.</li>'}</ul><p>WIP tasks: ${x.wip.length} · Unbilled sources: ${x.unbilled.length}. Calendars with unknown expectations: ${x.unknownCalendarPeople.length}; unknown is not zero.</p><ul>${x.retainers.map((r:Value)=>`<li>${e(r.rootId)} · ${e(r.exception??'immutable snapshots linked')}</li>`).join('')}</ul>`+form('period:prepare','Prepare immutable agency close',`<input type="hidden" name="closeInput" value="${e(JSON.stringify(preview.input))}"><input type="hidden" name="fingerprint" value="${e(preview.fingerprint)}">`+check('acknowledgeWip','I reconciled WIP and unbilled work')+area('wipReconciliation','WIP and unbilled reconciliation note')+area('reason','Close preparation reason'),undefined,'Prepare close')}
 return `<section id="period-close" class="g-card"><h2>Agency period close</h2><p>Operational reconciliation for finance. Holds the finance time cutoff and links immutable retainer closes or named open exceptions. Reopening is audited and follows the owner’s independent review limit. Manual matches are not provider verification or statutory accountant close.</p>${form('period:preview','Review the monthly close',input('month','Agency month',month,'month')+exceptionFields,undefined,'Review close checklist')}${review}${matches}${prepared}${reopens}${closed}</section>`
}
