import { type Actor, finance } from './store'
import { reviewSettings } from './time-review'
import type { Report } from './ui-describe'
import { escape as e, input as i, duration, area, choices as c, select as s, check, form, decision } from './ui-forms'
import { chip, elapsed, nameOf, period } from './ui-format'

export function timePolicySection(a:Actor,report:Report) {
 const d=report.data,policy=d.timePolicies[0],v=reviewSettings(policy)
 const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
 const defaults=Object.entries(v.serviceBillability).map(([service,billable])=>`${service} | ${billable?'billable':'nonbillable'}`).join('\n')
 const fields=i('lockThrough','Locked through (blank reopens all)',policy?.value.lockThrough??'','date',false)+s('dueWeekday','Weekly due weekday',weekdays.map((name,id)=>({id:String(id),revision:'',value:{name}})),String(v.dueWeekday))+i('dueTime','Weekly due time',v.dueTime,'time')+i('minimumNotes','Minimum note characters',v.minimumNotes,'number')+duration('maxEntryHours','Maximum hours per entry',v.maxEntrySeconds)+duration('maxDayHours','Maximum hours per day',v.maxDaySeconds)+c('reviewLevels','Review levels (lead, then finance)',['1','2'],String(v.reviewLevels))+check('separation','Require separation: nobody approves their own time',v.separation)+`<label class="g-field g-field--wide"><span>Service defaults (one Service | billable or nonbillable per line)</span><textarea name="serviceDefaults" rows="3">${e(defaults)}</textarea></label>`+area('reason','Policy change or reopening reason')
 let body=`<section class="g-card" id="timesheet-policy"><h2>Timesheet policy</h2><p>${policy?.value.lockThrough?`Locked through ${e(policy.value.lockThrough)} (inclusive).`:'No period is locked.'} Weekly submissions are due the following week on ${e(weekdays[v.dueWeekday])} at ${e(v.dueTime)} · ${e(report.agency.timezone)}.</p><p>Notes: ${e(v.minimumNotes)} characters minimum. Entry: ${v.maxEntrySeconds/3600} h; day: ${v.maxDaySeconds/3600} h maximum. ${v.reviewLevels} review level(s). ${v.separation?'Self-approval refused.':'Self-approval permitted.'} Service defaults may be overridden when recording actual work.</p>${policy?`<p>${e(policy.value.reason)}</p>`:''}</section>`
 if(finance(a))body+=form('time:policy','Set timesheet policy',fields,policy,'Save policy')
 if(a.role==='lead')body+=form('time:delegate','Delegate timesheet review',s('engagementId','Engagement',d.engagements.filter(r=>r.value.leadId===a.personId))+s('delegateId','Delegate (active lead or finance)',report.timeReviewers.filter(r=>r.id!==a.personId))+i('from','From','', 'date')+i('to','Through','', 'date')+area('reason','Delegation reason'),undefined,'Delegate review')
 if(d.timeDelegations.length)body+=`<section class="g-card"><h2>Dated review delegations</h2><p>Inclusive dates cover both the review day and the work date. Only time review is delegated.</p><ul>${d.timeDelegations.map(r=>`<li>${e(nameOf(d.engagements,r.value.engagementId))} · ${e(nameOf(d.people,r.value.delegateId))} · ${e(r.value.from)} through ${e(r.value.to)} · ${r.value.revokedAt?'revoked':e(r.value.reason)}${a.role==='lead'&&r.value.leadId===a.personId&&!r.value.revokedAt?decision('time:revoke-delegate','Revoke delegation',r,true):''}</li>`).join('')}</ul></section>`
 return body
}
export function timeReviewSection(report: Report) {
 const d = report.data
 if (!d.time.length) return ''
 const entries = new Map(d.time.map(t => [t.id, t.value]))
 const current: string[] = [], other: string[] = []
 for (const q of report.timeReview) {
  const v = entries.get(q.id)!
  const submitted = v.status === 'submitted'
  const stale = submitted && (v.reviewPolicyRevision ?? null) !== (d.timePolicies[0]?.revision ?? null)
  const reviewer = q.reviewLevels === 1 ? 'Lead or finance' : q.completedLevels ? 'Finance' : 'Lead or delegate'
  const next = v.durationSeconds === null ? 'Worker to stop timer'
   : v.status === 'returned' ? 'Worker to correct'
   : stale ? 'Policy changed · return for resubmission'
   : q.flags.length ? (submitted ? 'Reviewer to check flags' : 'Worker to resolve flags')
   : !submitted ? 'Worker to check and submit'
   : `${reviewer} to review · ${q.completedLevels}/${q.reviewLevels} reviews`
  const reason = v.status === 'returned' && v.reviewNote ? ` · ${e(v.reviewNote)}` : ''
  const duration = v.durationSeconds === null ? 'Timer running' : elapsed(v.durationSeconds)
  const target = v.workDate >= report.from && v.workDate <= report.to ? current : other
  target.push(`<li><span>${chip(v.status)} ${next}${reason}</span>
   <a href="/app/time?edit=${e(q.id)}&amp;sheetFrom=${e(v.workDate)}&amp;sheetView=day#${e(q.id)}">${e(nameOf(d.people,v.personId))} · ${e(nameOf(d.engagements,v.engagementId))} · ${e(nameOf(d.tasks,v.taskId))} · ${e(v.workDate)} · ${duration}</a>
   <span class="g-note">${q.flags.length ? e(q.flags.join(' · ')) : 'No duration or notes flags'} · Due ${e(q.dueLocal.replace('T',' '))} ${e(report.agency.timezone)}${q.overdue?' · overdue':''}${q.ageDays===null?'':` · awaiting review ${q.ageDays} whole agency-calendar day(s)`}</span></li>`)
 }
 return `<section class="g-card" id="time-review-queue"><h2>Timesheet policy and reviewer queue</h2>
  <h3>${period(report.from,report.to)}</h3>${current.length ? `<ul class="g-exceptions">${current.join('')}</ul>` : '<p>No time awaiting action in this period.</p>'}
  ${other.length ? `<details><summary>Other work dates (${other.length})</summary><ul class="g-exceptions">${other.join('')}</ul></details>` : ''}</section>`
}
