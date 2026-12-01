import type { Bindings } from '../auth.server'
import {
 mayPublishStatus, statusProjection, statusReplies, statusReport, statusReportPath, statusSummaries,
 type StatusForecast, type StatusReply, type StatusReport, type StatusSummary,
} from './client-status-reports'
import { need, uuid, workDate, type Row } from './model'
import { finance, get, type Actor } from './store'
import { day, hours, money, period, when } from './ui-format'
import { area, escape as e, form, input, select } from './ui-forms'

const hidden = (name: string, value: unknown) => `<input type="hidden" name="${name}" value="${e(value)}">`
const statusLabel = (row: StatusSummary) => `Week ending ${day(row.report_date)} · Version ${row.version}`
const staffPath = (projectId: string, reportId?: string, revise = false) => {
 const params = new URLSearchParams({edit: projectId})
 if (reportId) params.set('statusReport', reportId)
 if (revise) params.set('reviseStatus', '1')
 return `/app/engagements?${params}#weekly-status`
}
const narrative = (label: string, value: string) => `<h3>${e(label)}</h3><p class="g-status-narrative">${e(value)}</p>`

type ClientStatus = ReturnType<typeof statusProjection>
function statusBody(report: ClientStatus, timezone: string) {
 return `<p>Published ${e(when(report.published_at, timezone))}</p>
  ${narrative('Delivered work', report.delivered)}
  ${narrative('Remaining work', report.remaining)}
  <h3>Forecast dates</h3>
  ${report.forecastDate ? `<p>Project · ${e(day(report.forecastDate))}</p>` : ''}
  ${report.forecasts.map(f => `<p>${e(f.name)} · ${e(day(f.forecastDate))}</p>`).join('')}
  ${!report.forecastDate && !report.forecasts.length ? '<p>No forecast dates published.</p>' : ''}
  ${narrative('Risks', report.risks)}
  ${narrative('Next decisions', report.decisions)}
  ${report.burn ? `<h3>Budget burn at publication</h3>
   <p>Approved effort ${e(hours(report.burn.approvedSeconds))} · Approved hourly work value ${e(money(report.burn.hourlyValueMinor, report.burn.currency))}</p>
   ${report.burn.unknownHourlyValues ? `<p>Known subtotal ${e(money(report.burn.knownHourlyValueMinor, report.burn.currency))} · ${report.burn.unknownHourlyValues} approved entries without a known value</p>` : ''}` : ''}
  ${report.balances.length ? `<h3>Retainer balances at publication</h3>${report.balances.map(b =>
   `<p>${e(b.name)} · ${e(period(b.periodStart, b.periodEnd))} · Remaining ${e(b.unit === 'hours' ? hours(b.remaining) : money(b.remaining, b.currency))}${b.provisional ? ' · Provisional' : ''}</p>`).join('')}` : ''}`
}

function replyList(replies: StatusReply[], forecasts: Pick<StatusForecast, 'milestoneId' | 'name'>[], timezone: string, title: string) {
 return `<section class="g-card"><h2>${title}</h2>${replies.map(reply => {
  const label = reply.outcome === 'acknowledged' ? 'Acknowledged' : reply.outcome === 'comment' ? 'Comment'
   : `Question about ${forecasts.find(f => f.milestoneId === reply.milestone_id)?.name ?? 'milestone'}`
  return `<article><h3>${e(label)}</h3><p>${e(when(reply.replied_at, timezone))}</p>
   ${reply.message ? `<p class="g-status-narrative">${e(reply.message)}</p>` : ''}</article>`
 }).join('') || '<p>No responses yet.</p>'}</section>`
}

function statusLinks(rows: StatusSummary[], href: (id: string) => string) {
 return rows.length ? `<ul>${rows.map(row => `<li><a href="${e(href(row.id))}">${e(statusLabel(row))}</a></li>`).join('')}</ul>` : '<p>No weekly status reports published.</p>'
}

export function clientStatusIndex(projectId: string, rows: StatusSummary[]) {
 return `<section class="g-card" id="weekly-status"><h2>Weekly status reports</h2>${statusLinks(rows, id => statusReportPath(projectId, id))}</section>`
}

export function clientStatusDetail(project: Row, report: ClientStatus, replies: StatusReply[], timezone: string, saved: boolean) {
 const path = statusReportPath(project.id, report.id)
 const respond = (outcome: string, fields: string, button: string) =>
  `<form method="post" action="${e(path)}" class="g-form">
   ${hidden('key', uuid())}${hidden('revision', report.revision)}${hidden('outcome', outcome)}${fields}
   <div class="g-actions"><button class="g-btn g-btn--primary">${e(button)}</button></div></form>`
 const options = report.forecasts.map(f => ({id: f.milestoneId, revision: '', value: {name: f.name}}))
 return `<p><a href="/app/client-projects/${e(project.id)}#weekly-status">All reports for ${e(project.value.name)}</a></p>
  ${saved ? '<p role="status">Response saved.</p>' : ''}
  <section class="g-card"><h2>${e(statusLabel(report))}</h2>${statusBody(report, timezone)}</section>
  ${replyList(replies, report.forecasts, timezone, 'Your responses')}
  <section class="g-card"><h2>Respond to this version</h2>
   ${replies.some(r => r.outcome === 'acknowledged') ? '' : respond('acknowledged', '', 'Acknowledge report')}
   <details><summary>Leave a comment</summary>${respond('comment', area('message', 'Comment'), 'Send comment')}</details>
   ${options.length ? `<details><summary>Ask about a milestone</summary>
    ${respond('question', select('milestoneId', 'Milestone', options) + area('message', 'Milestone question'), 'Send question')}</details>` : ''}
  </section>`
}

function statusEditor(project: Row, milestones: Row[], timezone: string, previous?: StatusReport) {
 const content = previous?.content
 const forecasts = new Map(content?.forecasts.map(f => [f.milestoneId, f.forecastDate]))
 const milestoneFields = milestones.map(row =>
  hidden('milestoneRevision:' + row.id, row.revision)
  + input('milestoneForecast:' + row.id, `Forecast for ${row.value.name}`, forecasts.get(row.id) ?? '', 'date', false)).join('')
 const fields = hidden('engagementId', project.id) + hidden('engagementRevision', project.revision)
  + (previous ? `<p>${e(statusLabel(previous))}</p>` : input('reportDate', 'Week ending', workDate(Date.now(), timezone), 'date'))
  + area('delivered', 'Delivered work', content?.delivered)
  + area('remaining', 'Remaining work', content?.remaining)
  + input('forecastDate', 'Project forecast date', content?.forecastDate ?? '', 'date', false)
  + (milestones.length ? `<details class="g-field g-field--wide"${forecasts.size ? ' open' : ''}><summary>Milestone forecast dates</summary>${milestoneFields}</details>` : '')
  + area('risks', 'Risks', content?.risks)
  + area('decisions', 'Next decisions', content?.decisions)
  + '<p class="g-field--wide">Publish text intended for invited clients. Finance sharing settings control which recipients can see the captured budget burn and retainer balances.</p>'
 return form('client:publish-status', previous ? 'Revise weekly status report' : 'Publish weekly status report', fields,
  previous ? {id: previous.id, revision: previous.revision, value: {}} : undefined,
  previous ? 'Publish revision' : 'Publish weekly report')
}

export async function staffStatusSection(env: Bindings, a: Actor, project: Row, milestones: Row[], selectedId?: string, revise?: boolean) {
 if (!mayPublishStatus(a, project) || !project.value.clientId) return ''
 const rows = await statusSummaries(env, project)
 const selected = selectedId ? rows.find(row => row.id === selectedId) : rows[0]
 const canRevise = selected && rows.find(row => row.report_date === selected.report_date)?.id === selected.id
 const report = selected ? await statusReport(env, project, selected.id) : undefined
 const replies = report ? await statusReplies(env, report.id) : []
 need((await get(env, 'engagements', project.id)).revision === project.revision, 'Project changed; reload', 409)
 const detail = report ? `<section class="g-card"><h2>${e(statusLabel(report))}</h2>
   ${statusBody(statusProjection(report, finance(a), finance(a)), project.value.timezone)}
   ${canRevise ? `<p><a href="${e(staffPath(project.id, report.id, true))}">Revise this week</a></p>` : ''}</section>
  ${replyList(replies, report.content.forecasts, project.value.timezone, 'Client responses')}` : ''
 return `<section class="g-card" id="weekly-status"><h2>Weekly status reports</h2>
  ${statusLinks(rows, id => staffPath(project.id, id))}</section>
  ${detail}
  ${revise && canRevise && report ? statusEditor(project, milestones, project.value.timezone, report)
   : `<details${rows.length ? '' : ' open'}><summary>Publish a new week</summary>${statusEditor(project, milestones, project.value.timezone)}</details>`}`
}
