import type { Bindings } from '../auth.server'
import { clientBurn } from './client-portal-finance'
import { date, decode, need, text, uuid, type Kind, type RecordRow, type Row, type Value } from './model'
import { retainerStatements } from './retainer-statements'
import { access, finance, get, type Actor, type Transaction } from './store'

export type StatusSummary = { id: string; revision: string; reportDate: string; version: number; publishedAt: number }
type StoredStatus = StatusSummary & { data: string }
export type StatusForecast = { milestoneId: string; milestoneRevision: string; name: string; forecastDate: string }
type StatusBalance = {
 name: string; periodStart: string; periodEnd: string; unit: 'hours' | 'value'; currency: string;
 remaining: number | null; provisional: boolean;
}
type StatusContent = {
 delivered: string; remaining: string; forecastDate: string | null; forecasts: StatusForecast[];
 risks: string; decisions: string; burn: ReturnType<typeof clientBurn>; balances: StatusBalance[];
}
export type StatusReport = StatusSummary & { content: StatusContent }
export type StatusReply = {
 id: string; outcome: 'acknowledged' | 'comment' | 'question'; repliedAt: number; milestoneId: string | null; message: string | null;
}
type StatusProject = { id: string; value: Value }
export const mayPublishStatus = (a: Actor, project: StatusProject) =>
 a.session.kind === 'native' && !!project.value.clientId && !a.clientPortal && (finance(a) || a.role === 'lead' && a.personId === project.value.leadId)

export function statusReportPath(projectId: string, reportId: string, prefix = '/app') {
 return `${prefix}/client-projects/${encodeURIComponent(projectId)}/status-reports/${encodeURIComponent(reportId)}`
}

const summaryFields = 'id,revision,report_date AS reportDate,version,published_at AS publishedAt'
const statusScope = 'engagement_id=? AND client_id=?'

export async function statusSummaries(env: Bindings, project: StatusProject) {
 return (await env.DB.prepare(`SELECT ${summaryFields} FROM g_client_status_reports WHERE ${statusScope} ORDER BY report_date DESC,version DESC`)
  .bind(project.id, project.value.clientId).all<StatusSummary>()).results
}

export async function statusReport(env: Bindings, project: StatusProject, id: string): Promise<StatusReport> {
 const row = await env.DB.prepare(`SELECT ${summaryFields},data FROM g_client_status_reports WHERE ${statusScope} AND id=?`)
  .bind(project.id, project.value.clientId, id).first<StoredStatus>()
 need(row, 'Status report not found', 404)
 const {data, ...summary} = row
 return {...summary, content: JSON.parse(data)}
}

export async function statusReplies(env: Bindings, reportId: string, recipientId?: string) {
 return (await env.DB.prepare(`SELECT id,outcome,replied_at AS repliedAt,milestone_id AS milestoneId,message FROM g_client_status_replies WHERE report_id=?${recipientId ? ' AND recipient_id=?' : ''} ORDER BY replied_at,id`)
  .bind(reportId, ...(recipientId ? [recipientId] : [])).all<StatusReply>()).results
}

export function statusProjection(report: StatusReport, shareBurn: boolean, shareBalance: boolean) {
 const {content: {delivered, remaining, forecastDate, forecasts, risks, decisions, burn, balances}, ...summary} = report
 return {...summary, delivered, remaining, forecastDate, forecasts: forecasts.map(({milestoneId, name, forecastDate}) => ({milestoneId, name, forecastDate})),
  risks, decisions, burn: shareBurn ? burn : null, balances: shareBalance ? balances : []}
}

async function statusFinances(env: Bindings, tx: Transaction, project: Row, reportDate: string) {
 // Bind the complete set of source revisions, including newly arriving rows, to the publication batch.
 const read = async (kind: Kind) => {
  const scope = "json_extract(data,'$.engagementId')=?"
  const rows = (await env.DB.prepare(`SELECT id,revision,data FROM g_${kind} WHERE ${scope} ORDER BY id`)
   .bind(project.id).all<RecordRow>()).results
  tx.guard(`(SELECT json_group_array(json_array(id,revision)) FROM (SELECT id,revision FROM g_${kind} WHERE ${scope} ORDER BY id))=?`,
   project.id, JSON.stringify(rows.map(row => [row.id, row.revision])))
  return rows.map(decode)
 }
 const [time, retainers, retainerPeriods, retainerCloses, retainerAdjustments] = await Promise.all([
  read('time'), read('retainers'), read('retainerPeriods'), read('retainerCloses'), read('retainerAdjustments'),
 ])
 const periodById = new Map(retainerPeriods.map(row => [row.id, row.value]))
 const retainerById = new Map(retainers.map(row => [row.id, row.value]))
 const balances: StatusBalance[] = []
 for (const balance of retainerStatements({time, retainers, retainerPeriods, retainerCloses, retainerAdjustments})) {
  const period = periodById.get(balance.periodId)!
  if (period.activeStart > reportDate || period.activeEnd < reportDate) continue
  balances.push({
   name: retainerById.get(balance.retainerId)!.terms.name,
   periodStart: period.periodStart, periodEnd: period.periodEnd,
   unit: balance.unit, currency: balance.currency, remaining: balance.remaining, provisional: balance.provisional,
  })
 }
 return {burn: clientBurn(time, project.value.currency), balances}
}

async function publishStatus(env: Bindings, a: Actor, tx: Transaction, input: Value) {
 const project = await access(env, a, text(input.engagementId, 'Project'), true)
 need(mayPublishStatus(a, project), 'Native project lead or finance required', 403)
 need(project.revision === input.engagementRevision, 'Project changed; reload', 409)
 tx.observe('engagements', project)
 const previous = input.id ? await statusReport(env, project, text(input.id, 'Status report')) : null
 need(!previous || previous.revision === input.revision, 'Report version changed; reload', 409)
 const reportDate = previous?.reportDate ?? date(input.reportDate)
 need(!previous || input.reportDate === undefined || date(input.reportDate) === reportDate, 'A revision keeps the original week ending')
 const latest = await env.DB.prepare(`SELECT id FROM g_client_status_reports WHERE ${statusScope} AND report_date=? ORDER BY version DESC LIMIT 1`)
  .bind(project.id, project.value.clientId, reportDate).first<{id: string}>()
 need((latest?.id ?? null) === (previous?.id ?? null), 'Reopen the latest publication for this week before revising', 409)
 tx.guard(`(SELECT id FROM g_client_status_reports WHERE ${statusScope} AND report_date=? ORDER BY version DESC LIMIT 1) IS ?`,
  project.id, project.value.clientId, reportDate, previous?.id ?? null)

 const delivered = text(input.delivered, 'Delivered work')
 const remaining = text(input.remaining, 'Remaining work')
 const risks = text(input.risks, 'Risks')
 const decisions = text(input.decisions, 'Next decisions')
 const forecastDate = input.forecastDate ? date(input.forecastDate) : null
 const forecasts: StatusForecast[] = []
 const entries = input.forecasts ?? []
 need(Array.isArray(entries) && entries.length <= 30, 'Use up to 30 milestone forecasts')
 const seen = new Set<string>()
 for (const entry of entries) {
  const id = text(entry?.milestoneId, 'Milestone')
  need(!seen.has(id), 'Choose each milestone once')
  seen.add(id)
  const milestone = await get(env, 'milestones', id)
  need(milestone.value.engagementId === project.id, 'Milestone is outside this project', 403)
  need(milestone.revision === entry.milestoneRevision, 'Milestone changed; reload', 409)
  tx.observe('milestones', milestone)
  forecasts.push({milestoneId: id, milestoneRevision: milestone.revision, name: milestone.value.name, forecastDate: date(entry.forecastDate)})
 }

 const content: StatusContent = {delivered, remaining, forecastDate, forecasts, risks, decisions, ...await statusFinances(env, tx, project, reportDate)}
 const id = uuid(), revision = uuid(), version = (previous?.version ?? 0) + 1
 tx.sql('INSERT INTO g_client_status_reports(id,revision,engagement_id,client_id,report_date,version,published_at,data) VALUES(?,?,?,?,?,?,?,?)',
  id, revision, project.id, project.value.clientId, reportDate, version, Date.now(), JSON.stringify(content))
 tx.audit('client:publish-status', 'clientStatusReports', id, {engagementId: project.id, reportDate, version, previousId: previous?.id ?? null},
  {previousRevision: previous?.revision, revision})
 return {id, revision}
}

async function replyToStatus(env: Bindings, a: Actor, tx: Transaction, input: Value) {
 assertMayReplyToStatus(a)
 const project = await get(env, 'engagements', text(input.engagementId, 'Project'))
 const report = await statusReport(env, project, text(input.id, 'Status report'))
 need(report.revision === input.revision, 'Report version changed; reopen the publication', 409)
 tx.observe('engagements', project)
 tx.guard('EXISTS(SELECT 1 FROM g_client_portal_authority WHERE id=? AND engagement_id=? AND client_id=?)',
  a.clientPortal.id, project.id, project.value.clientId)
 tx.guard('EXISTS(SELECT 1 FROM g_client_status_reports WHERE id=? AND revision=? AND engagement_id=? AND client_id=?)',
  report.id, report.revision, project.id, project.value.clientId)

 const outcome = text(input.outcome, 'Response')
 need(['acknowledged','comment','question'].includes(outcome), 'Choose acknowledgement, comment or milestone question')
 const milestoneId = outcome === 'question' ? text(input.milestoneId, 'Milestone') : null
 need(!milestoneId || report.content.forecasts.some(row => row.milestoneId === milestoneId), 'Choose a milestone in this publication')
 const message = outcome === 'acknowledged' ? null : text(input.message, 'Message')
 const recipientId = a.session.operator.id
 if (outcome === 'acknowledged') {
  const exists = await env.DB.prepare("SELECT 1 FROM g_client_status_replies WHERE report_id=? AND recipient_id=? AND outcome='acknowledged'")
   .bind(report.id, recipientId).first()
  need(!exists, 'You already acknowledged this publication', 409)
 }
 const id = uuid(), revision = uuid()
 tx.sql('INSERT INTO g_client_status_replies(id,revision,report_id,recipient_id,outcome,replied_at,milestone_id,message) VALUES(?,?,?,?,?,?,?,?)',
  id, revision, report.id, recipientId, outcome, Date.now(), milestoneId, message)
 tx.audit('client:reply-status', 'clientStatusReplies', id, {engagementId: project.id, reportId: report.id, reportRevision: report.revision, outcome, milestoneId}, {revision})
 return {id, revision}
}

export function assertMayReplyToStatus(a: Actor): asserts a is Actor & {clientPortal: NonNullable<Actor['clientPortal']>} {
 need(a.session.kind === 'native' && a.role === 'client' && a.clientPortal, 'Only invited project recipients can reply', 403)
}

export async function statusReportCommand(env: Bindings, a: Actor, tx: Transaction, action: string, input: Value) {
 if (action === 'client:publish-status') return publishStatus(env, a, tx, input)
 if (action === 'client:reply-status') return replyToStatus(env, a, tx, input)
 return null
}
