import type { Actor } from './store'
import { finance } from './store'
import type { Value } from './model'
import type { Report } from './ui-describe'
import { escape as e, input, select, form } from './ui-forms'
import { money, hours } from './ui-format'
import { deliveryPlansFor } from './delivery-drift'

const hidden = (name: string, value: unknown) => `<input type="hidden" name="${e(name)}" value="${e(typeof value === 'string' ? value : JSON.stringify(value))}">`
const amount = (minor: number | null, currency: string) => minor === null ? 'Unknown' : money(minor, currency)
const refusal = (value: string) => value.startsWith('Name the required commercial') ? 'A required client or commercial decision is not named. Review the listed exception and amount.' : value.startsWith('Unpriced or unnamed capacity') ? 'Dated capacity excess is unpriced or is not listed for separate lead acceptance.' : value

function teamLoad(report: Report, baseline: Value[], scenario: Value[]) {
 const people = new Map([...baseline, ...scenario].map(p => [p.personId, p.name]))
 return [...people].map(([id, name]) => {
  const before = baseline.find(p => p.personId === id), after = scenario.find(p => p.personId === id)
  const capacity = (after ?? before)!.availableSeconds
  const committed = (person?: Value) => person ? hours(person.committedSeconds) : '—'
  const dated = (after ?? before)!.days.map((d: Value, index: number) => {
   const old = before?.days[index], next = after?.days[index]
   if (!old?.committedSeconds && !next?.committedSeconds) return ''
   const projects = Object.keys(d.projectSeconds).map(projectId =>
    `${e(report.data.engagements.find(p => p.id === projectId)?.value.name)} ${hours(old?.projectSeconds[projectId] ?? 0)} → ${hours(next?.projectSeconds[projectId] ?? 0)}`).join(' · ')
   return `<li>${e(d.date)} · ${committed(old)} → ${committed(next)} committed · ${d.availableSeconds === null ? 'capacity unknown' : hours(d.availableSeconds) + ' available'} · ${projects}</li>`
  }).join('')
  return `<p>${e(name)} · ${committed(before)} → ${committed(after)} committed · ${capacity === null ? 'dated capacity unknown' : hours(capacity) + ' available'} · ${before?.conflicts.length ?? '—'} → ${after?.conflicts.length ?? '—'} dated conflicts.</p><details><summary>Dated team load for ${e(name)}</summary><ul>${dated}</ul></details>`
 }).join('')
}

export function feasibilityPanel(a: Actor, report: Report, options: Value) {
 if (a.session.kind !== 'native' || !finance(a)) return ''
 const d = report.data, basis = options.recoveryBasis, request = options.recoveryInput ?? {}, result = options.recoveryResult
 const projects = d.engagements.filter(p => p.value.type !== 'internal')
 const recoveryCase = d.operationalCases.find(c => c.id === basis?.caseId)
 const capture = recoveryCase
  ? `<p>Recovery case <a href="#case-${e(recoveryCase.id)}">${e(recoveryCase.value.title)}</a></p>`
  : form('recovery:baseline', 'Compare recovery options', `${input('asOf', 'Forecast as of', basis?.asOf ?? report.forecast?.asOf ?? report.to, 'date')}${select('projectIds', 'First project', projects, basis?.projectIds[0])}${select('projectIds', 'Second project', projects, basis?.projectIds[1])}<p>Choose two projects and capture their current source revisions. This human-triggered preview changes no business records.</p>`, undefined, 'Capture comparison baseline', 'g-bare')
 let builder = ''
 if (basis) {
  const projectFields = basis.projectIds.map((id: string, n: number) => {
   const project = projects.find(p => p.id === id)!, plan = deliveryPlansFor(d.deliveryPlans, id).at(-1)
   const nodes = (plan?.value.schedule.nodes ?? []).filter((node: Value) => node.kind === 'task' && node.start > basis.asOf).map((node: Value) => ({ id: node.id, revision: '', value: { name: node.name } }))
   const bookings = d.staffing.filter(s => s.value.engagementId === id && s.value.commitment === 'committed' && s.value.from > basis.asOf).map(s => ({ ...s, value: { name: `${d.people.find(p => p.id === s.value.personId)?.value.name ?? 'Person'} · ${s.value.from} through ${s.value.to}` } }))
   return `<fieldset class="g-checklist"><legend>${e(project.value.name)}</legend>${select(`node${n}`, `Delivery to delay for project ${n + 1}`, nodes, request[`node${n}`])}${select(`booking${n}`, `Booking to compare for project ${n + 1}`, bookings, request[`booking${n}`])}${input(`scopeHours${n}`, `Remaining hours per day for project ${n + 1}`, request[`scopeSeconds${n}`] === undefined ? 2 : request[`scopeSeconds${n}`] / 3600, 'number').replace('<input ', '<input step="any" ')}${input(`taskHours${n}`, `Remaining task hours for project ${n + 1}`, request[`taskSeconds${n}`] === undefined ? (d.tasks.find(t => t.id === plan?.value.schedule.nodes.find((node: Value) => node.id === (request[`node${n}`] ?? nodes[0]?.id))?.sourceId)?.value.remainingSeconds ?? 0) / 3600 : request[`taskSeconds${n}`] / 3600, 'number').replace('<input ', '<input step="any" ')}${input(`scope${n}`, `Revised scope for project ${n + 1}`, request[`scope${n}`] ?? project.value.scope)}</fieldset>`
  }).join('')
  const declarations = (result?.alternatives ?? []).map((o: Value) => `<fieldset class="g-checklist"><legend>${e(o.name)} · required decisions</legend>${(o.requirements ?? []).map((r: Value) => `<p>${e(d.engagements.find(project => project.id === r.engagementId)?.value.name ?? 'Project')} · ${e(r.description)}. ${e(r.requires)}.</p><label class="g-check"><input type="checkbox" name="${e(`nameCommercial:${o.id}:${r.key}`)}"${r.named ? ' checked' : ''}> List this required commercial decision</label>${input(`changeAmount:${o.id}:${r.key}`, `Proposed change amount in ${r.currency}`, r.amountMinor === null ? '' : r.amountMinor / 100, 'number', false).replace('<input ', '<input step="any" ')}${input(`changeReason:${o.id}:${r.key}`, 'Commercial change reason', request.declarations?.[o.id]?.commercialChanges?.find((c: Value) => c.key === r.key)?.reason ?? '', 'text', false)}`).join('')}${(o.capacityCosts ?? []).map((c: Value) => `<p>${e(c.date)} · ${hours(c.seconds)} excess · ${amount(c.amountMinor, c.currency)}. Already included in labor cost. ${e(c.requires)}.</p><label class="g-check"><input type="checkbox" name="${e(`nameCapacity:${o.id}:${c.key}`)}"> List this priced excess as requiring lead acceptance</label>`).join('')}</fieldset>`).join('')
  builder = form('recovery:preview', 'Prepare read-only alternatives', `${hidden('recoveryInput', { ...basis, recoveryForm: true })}${hidden('recoveryDeclarations', result?.alternatives ?? [])}${input('delayBusinessDays', 'Delay in business days', request.delayBusinessDays ?? 1, 'number')}${select('contractorId', 'Contractor to compare', d.people.filter(p => p.value.employmentType === 'contractor' && !p.value.privacyErased), request.contractorId, 'Skip contractor option')}${projectFields}${declarations}<p>Date, contractor and revised-scope options use one captured baseline. Naming an exception requests a decision; it approves nothing.</p>`, undefined, 'Compare recovery alternatives', 'g-bare')
 }
 const comparisons = (result?.alternatives ?? []).map((o: Value) => `<article class="g-card" data-recovery-option="${e(o.id)}"><h3>${e(o.name)} · ${e(o.status)}</h3>${(o.refusals ?? []).length ? `<ul>${o.refusals.map((r: string) => `<li>${e(r)}</li>`).join('')}</ul>` : ''}${(o.deltas ?? []).map((delta: Value) => {
  const p = o.scenario.projects.find((p: Value) => p.engagementId === delta.engagementId), before = result.baseline.projects.find((p: Value) => p.engagementId === delta.engagementId), dates = o.scenario.dates.find((p: Value) => p.engagementId === delta.engagementId), oldDates = result.baseline.dates.find((p: Value) => p.engagementId === delta.engagementId)
  return `<h4>${e(p.name)}</h4><p>Finish ${e(oldDates.finish ?? 'Unknown')} → ${e(dates.finish ?? 'Unknown')}. Margin ${amount(before.marginMinor, p.currency)} → ${amount(p.marginMinor, p.currency)}; change ${amount(delta.marginMinor, p.currency)}. Cost change ${amount(delta.costMinor, p.currency)}.</p><ul>${(o.projectCashDeltas ?? []).filter((m: Value) => m.engagementId === p.engagementId).map((m: Value) => `<li>${e(m.month)} · expected cash change ${amount(m.expectedMinor, m.currency)}; historical timing change ${amount(m.historicalExpectedMinor, m.currency)}</li>`).join('')}</ul>`
 }).join('')}<h4>Combined expected cash</h4><ul>${(o.cashDeltas ?? []).map((m: Value) => `<li>${e(m.month)} · ${e(m.currency)} expected cash change ${amount(m.expectedMinor, m.currency)}; historical timing change ${amount(m.historicalExpectedMinor, m.currency)}</li>`).join('')}</ul>${o.scenario ? teamLoad(report, result.baseline.loads, o.scenario.loads) : ''}<ul>${(o.requirements ?? []).map((r: Value) => `<li>${e(d.engagements.find(project => project.id === r.engagementId)?.value.name ?? 'Project')} · ${e(r.description)} · ${amount(r.amountMinor, r.currency)} · ${e(r.requires)}</li>`).join('')}${(o.capacityCosts ?? []).map((c: Value) => `<li>${e(c.date)} · ${hours(c.seconds)} excess costs ${amount(c.amountMinor, c.currency)} · ${e(c.requires)}</li>`).join('')}${(o.unknowns ?? []).map((s: string) => `<li>Unknown: ${e(s)}</li>`).join('')}</ul></article>`).join('')
 return `<section class="g-card" id="recovery-comparison"><h2>Recovery comparison</h2><p>Compare contractor, scope and date options across two native projects. No option adopts staffing, terms or payment instructions.</p>${capture}${builder}${result ? `<div id="recovery-results">${comparisons}<h3>Assumptions and boundaries</h3><ul>${result.assumptions.map((s: string) => `<li>${e(s)}</li>`).join('')}</ul><details><summary>Exact baseline source revisions</summary><ul>${result.sources.map((s: Value) => `<li>${e(s.kind)} · ${e(s.id)} · revision ${e(s.revision)}</li>`).join('')}</ul></details></div>` : ''}</section>`
}
