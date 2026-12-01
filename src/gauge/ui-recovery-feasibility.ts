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
 if (!baseline.length && !scenario.length) return '<p>No staffing is scheduled in the comparison window.</p>'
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

function changedDates(report: Report, before: Value, after: Value) {
 const tasks = after.tasks.flatMap((task: Value) => {
  const old = before.tasks.find((t: Value) => t.id === task.id)
  if (task.from === old.from && task.to === old.to) return []
  const name = report.data.tasks.find(t => t.id === task.id)?.value.name ?? 'Task'
  return [`<li>${e(name)} · ${e(old.from)} through ${e(old.to)} → ${e(task.from)} through ${e(task.to)}</li>`]
 })
 const milestones = after.milestones.flatMap((milestone: Value) => {
  const old = before.milestones.find((m: Value) => m.id === milestone.id)
  if (milestone.due === old.due) return []
  const name = report.data.milestones.find(m => m.id === milestone.id)?.value.name ?? 'Milestone'
  return [`<li>${e(name)} · ${e(old.due)} → ${e(milestone.due)}</li>`]
 })
 const changes = [...tasks, ...milestones]
 return changes.length ? `<ul>${changes.join('')}</ul>` : ''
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
  const hasBookings = d.staffing.some(s => basis.projectIds.includes(s.value.engagementId) && s.value.commitment === 'committed' && s.value.from > basis.asOf)
  const projectFields = basis.projectIds.map((id: string, n: number) => {
   const project = projects.find(p => p.id === id)!, plan = deliveryPlansFor(d.deliveryPlans, id).at(-1)
   const futureNodes: Value[] = (plan?.value.schedule.nodes ?? []).filter((node: Value) => node.start > basis.asOf &&
    (node.kind === 'milestone' || (node.kind === 'task' && d.tasks.some(t => t.id === node.sourceId && t.value.status !== 'done'))))
   const nodes = futureNodes.map(node => ({ id: node.id, revision: '', value: { name: node.name } }))
   const caseNode = futureNodes.find(node => node.kind === 'milestone' && node.sourceId === recoveryCase?.value.source.id)
   const selectedNode = request[`node${n}`] ?? caseNode?.id ?? nodes[0]?.id
   const task = d.tasks.find(t => t.id === futureNodes.find(node => node.id === selectedNode)?.sourceId)
   const bookings = d.staffing.filter(s => s.value.engagementId === id && s.value.commitment === 'committed' && s.value.from > basis.asOf).map(s => ({ ...s, value: { name: `${d.people.find(p => p.id === s.value.personId)?.value.name ?? 'Person'} · ${s.value.from} through ${s.value.to}` } }))
   const delivery = nodes.length
    ? select(`node${n}`, `Delivery to delay for project ${n + 1}`, nodes, selectedNode, 'Keep current dates')
    : '<p>No future tasks or milestones in the approved schedule.</p>'
   const staffing = bookings.length
    ? select(`booking${n}`, `Booking to compare for project ${n + 1}`, bookings, request[`booking${n}`] ?? bookings[0].id, 'Keep current booking') +
      input(`scopeHours${n}`, `Remaining hours per day for project ${n + 1}`, request[`scopeSeconds${n}`] === undefined ? 2 : request[`scopeSeconds${n}`] / 3600, 'number').replace('<input ', '<input step="any" ')
    : '<p>No future committed booking to change.</p>'
   const effort = futureNodes.some(node => node.kind === 'task')
    ? input(`taskHours${n}`, `Remaining task hours for project ${n + 1}`, request[`taskSeconds${n}`] === undefined ? (task ? task.value.remainingSeconds / 3600 : '') : request[`taskSeconds${n}`] / 3600, 'number', false).replace('<input ', '<input step="any" ')
    : ''
   return `<fieldset class="g-checklist"><legend>${e(project.value.name)}</legend>${delivery}${staffing}${effort}${input(`scope${n}`, `Revised scope for project ${n + 1}`, request[`scope${n}`] ?? project.value.scope)}</fieldset>`
  }).join('')
  const declarations = (result?.alternatives ?? []).map((o: Value) => `<fieldset class="g-checklist"><legend>${e(o.name)} · required decisions</legend>${(o.requirements ?? []).map((r: Value) => `<p>${e(d.engagements.find(project => project.id === r.engagementId)?.value.name ?? 'Project')} · ${e(r.description)}. ${e(r.requires)}.</p><label class="g-check"><input type="checkbox" name="${e(`nameCommercial:${o.id}:${r.key}`)}"${r.named ? ' checked' : ''}> List this required commercial decision</label>${input(`changeAmount:${o.id}:${r.key}`, `Proposed change amount in ${r.currency}`, r.amountMinor === null ? '' : r.amountMinor / 100, 'number', false).replace('<input ', '<input step="any" ')}${input(`changeReason:${o.id}:${r.key}`, 'Commercial change reason', request.declarations?.[o.id]?.commercialChanges?.find((c: Value) => c.key === r.key)?.reason ?? '', 'text', false)}`).join('')}${(o.capacityCosts ?? []).map((c: Value) => `<p>${e(c.date)} · ${hours(c.seconds)} excess · ${amount(c.amountMinor, c.currency)}. Already included in labor cost. ${e(c.requires)}.</p><label class="g-check"><input type="checkbox" name="${e(`nameCapacity:${o.id}:${c.key}`)}"> List this priced excess as requiring lead acceptance</label>`).join('')}</fieldset>`).join('')
  const contractor = hasBookings ? select('contractorId', 'Contractor to compare', d.people.filter(p => p.value.employmentType === 'contractor' && !p.value.privacyErased), request.contractorId, 'Skip contractor option') : ''
  builder = form('recovery:preview', 'Prepare read-only alternatives', `${hidden('recoveryInput', { ...basis, recoveryForm: true })}${hidden('recoveryDeclarations', result?.alternatives ?? [])}${input('delayBusinessDays', 'Delay in business days', request.delayBusinessDays ?? 1, 'number')}${contractor}${projectFields}${declarations}<p>Date, contractor and revised-scope options use one captured baseline. Naming an exception requests a decision; it approves nothing.</p>`, undefined, 'Compare recovery alternatives', 'g-bare', 'recovery-results')
 }
 const comparisons = (result?.alternatives ?? []).map((o: Value) => `<article class="g-card" data-recovery-option="${e(o.id)}"><h3>${e(o.name)} · ${e(o.status)}</h3>${(o.refusals ?? []).length ? `<ul>${o.refusals.map((r: string) => `<li>${e(r)}</li>`).join('')}</ul>` : ''}${(o.deltas ?? []).map((delta: Value) => {
  const p = o.scenario.projects.find((p: Value) => p.engagementId === delta.engagementId), before = result.baseline.projects.find((p: Value) => p.engagementId === delta.engagementId), dates = o.scenario.dates.find((p: Value) => p.engagementId === delta.engagementId), oldDates = result.baseline.dates.find((p: Value) => p.engagementId === delta.engagementId)
   return `<h4>${e(p.name)}</h4><p>Finish ${e(oldDates.finish ?? 'Unknown')} → ${e(dates.finish ?? 'Unknown')}. Margin ${amount(before.marginMinor, p.currency)} → ${amount(p.marginMinor, p.currency)}. Change ${amount(delta.marginMinor, p.currency)}. Cost change ${amount(delta.costMinor, p.currency)}.</p>${changedDates(report, oldDates, dates)}<ul>${(o.projectCashDeltas ?? []).filter((m: Value) => m.engagementId === p.engagementId).map((m: Value) => `<li>${e(m.month)} · expected cash change ${amount(m.expectedMinor, m.currency)}. Historical timing change ${amount(m.historicalExpectedMinor, m.currency)}</li>`).join('')}</ul>`
 }).join('')}<h4>Combined expected cash</h4><ul>${(o.cashDeltas ?? []).map((m: Value) => `<li>${e(m.month)} · ${e(m.currency)} expected cash change ${amount(m.expectedMinor, m.currency)}; historical timing change ${amount(m.historicalExpectedMinor, m.currency)}</li>`).join('')}</ul>${o.scenario ? teamLoad(report, result.baseline.loads, o.scenario.loads) : ''}<ul>${(o.requirements ?? []).map((r: Value) => `<li>${e(d.engagements.find(project => project.id === r.engagementId)?.value.name ?? 'Project')} · ${e(r.description)} · ${amount(r.amountMinor, r.currency)} · ${e(r.requires)}</li>`).join('')}${(o.capacityCosts ?? []).map((c: Value) => `<li>${e(c.date)} · ${hours(c.seconds)} excess costs ${amount(c.amountMinor, c.currency)} · ${e(c.requires)}</li>`).join('')}${(o.unknowns ?? []).map((s: string) => `<li>Unknown: ${e(s)}</li>`).join('')}</ul></article>`).join('')
 return `<section class="g-card" id="recovery-comparison"><h2>Recovery comparison</h2><p>Compare contractor, scope and date options across two native projects. No option adopts staffing, terms or payment instructions.</p>${capture}${builder}${result ? `<div id="recovery-results">${comparisons}<h3>Assumptions and boundaries</h3><ul>${result.assumptions.map((s: string) => `<li>${e(s)}</li>`).join('')}</ul><details><summary>Exact baseline source revisions</summary><ul>${result.sources.map((s: Value) => `<li>${e(s.kind)} · ${e(s.id)} · revision ${e(s.revision)}</li>`).join('')}</ul></details></div>` : ''}</section>`
}
