import type { Bindings } from '../auth.server'
import {
 canonicalJson, createD1ImportJob, planD1Import, readD1ImportJob, readD1ImportOriginals,
 resumeD1Import, rollbackD1Import, sha256, undoD1Import, type D1ImportContext, type ImportPlan
} from '../modules/import-kit/src/d1/index'
import { targets } from './import-targets'
import { integer, need, text, type Value } from './model'
import { authority, fence, type Actor } from './store'
import { togglDestination, togglMappingVersion, togglReport } from './toggl-report'

function context(env: Bindings, a: Actor, namespace: string): D1ImportContext {
 return {
  destination: togglDestination, namespace, mappingVersion: togglMappingVersion, batchSize: 10, maxBatches: 1,
  storage: { database: env.DB, targets },
  authorization: { principalId: a.session.operator.id, predicate: () => authority(a, true) }
 }
}

export const togglStepKey = (id: string, action: string, state: string, revision: number) => `${id}:${action}:${state}:${revision}`

async function advance(env: Bindings, ctx: D1ImportContext, action: 'resume' | 'rollback' | 'undo', id: string, input: Value) {
 const revision = integer(input.revision, 'Reviewed import revision')
 const state = text(input.state, 'Reviewed import state', 20)
 need(input.key === togglStepKey(id, action, state, revision), 'Use the request key for this reviewed import step', 409)
 const verb = action === 'resume' ? state === 'undoing' ? 'undo' : state === 'rolling_back' ? 'rollback' : 'apply' : action
 const reversing = verb === 'undo' ? 'undoing' : 'rolling_back'
 // The kit journals reversal intent separately from the first reversal batch.
 const startsReversal = verb !== 'apply' && state !== reversing
 const lastFence = revision + (startsReversal ? 2 : 1)
 const receipt = await env.DB.prepare('SELECT end_position FROM ik_batches WHERE job_id=? AND action=? AND fence=?')
  .bind(id, verb, lastFence).first<{end_position: number}>()
 const job = await readD1ImportJob(id, ctx)
 if (receipt) {
  const checkpoint = verb === 'apply' ? receipt.end_position : job.checkpoint
  const resultState = verb === 'apply' ? checkpoint === job.total ? 'completed' : 'applying' : job.fence > lastFence ? reversing : job.state
  return { ...job, state: resultState, checkpoint, fence: lastFence, error: null }
 }
 need(job.fence === revision && job.state === state || startsReversal && job.fence === revision + 1 && job.state === reversing,
  'Import job changed; reload and review its current step', 409)
 const predicate = ctx.authorization.predicate
 ctx.authorization.predicate = (operation, destination) => {
  const permitted = predicate(operation, destination)
  return { sql: `(${permitted.sql}) AND EXISTS(SELECT 1 FROM ik_jobs WHERE id=? AND fence BETWEEN ? AND ?)`, params: [...permitted.params ?? [], id, revision, lastFence] }
 }
 if (verb === 'undo') return undoD1Import(id, ctx)
 if (verb === 'rollback') return rollbackD1Import(id, ctx)
 return resumeD1Import(id, ctx)
}

async function reviewTargets(env: Bindings, a: Actor, plan: ImportPlan, findings: Set<string>) {
 const reused: Record<string, number> = {}
 const lock = await env.DB.prepare("SELECT json_extract(data,'$.lockThrough') AS day FROM g_timePolicies WHERE id='agency'").first<{day: string | null}>()
 for (const kind of ['clients', 'people', 'engagements', 'tasks', 'time']) {
  const entries = plan.entries.filter(entry => entry.source.kind === kind)
  if (!entries.length) continue
  const native = (await env.DB.prepare(`SELECT wanted.key AS ordinal,t.id,t.revision,s.source_hash,s.mapping_version,s.effects_hash,
    json_extract(p.record_json,'$.appliedRevision') AS applied_revision
   FROM json_each(?) wanted
   LEFT JOIN g_${kind} t ON t.id=json_extract(wanted.value,'$[1]')
   LEFT JOIN ik_sources s ON s.identity=json_extract(wanted.value,'$[0]')
   LEFT JOIN ik_provenance p ON p.job_id=s.job_id AND p.source_identity=s.identity AND p.target_id=t.id AND p.reversed=0`)
   .bind(JSON.stringify(entries.map(entry => [entry.identity, entry.effects[0].targetId])))
   .all<{ordinal: number; id: string | null; revision: string | null; source_hash: string | null; mapping_version: string | null; effects_hash: string | null; applied_revision: string | null}>()).results
  reused[kind] = 0
  for (const row of native) {
   const entry = entries[row.ordinal], line = entry.source.location.row
   if (row.source_hash || row.id) {
    if (row.source_hash !== entry.source.payloadHash || row.mapping_version !== plan.mappingVersion || row.effects_hash !== sha256(canonicalJson(entry.effects))) {
     findings.add(`CSV line ${line} conflicts with an existing ${kind} source identity. Review the earlier import and settings.`)
    } else if (!row.id || row.revision !== row.applied_revision) {
     findings.add(`CSV line ${line} maps to a ${kind} record that changed in Gauge. Review the existing record before reimporting.`)
    } else reused[kind]++
   } else if (kind === 'time' && lock?.day && (entry.effects[0].value as Value).workDate <= lock.day) {
    findings.add(`Timesheets through ${lock.day} are locked. Reopen the period with a reason before importing new time.`)
   }
  }
  if (reused[kind] !== entries.length) {
   for (const field of a.customDefinitions ?? []) {
    if (field.value.scope === kind && field.value.required && !field.value.retired) findings.add(`${kind} require the custom field "${field.value.name}", which this CSV cannot supply`)
   }
  }
 }
 return reused
}

export async function togglImportCommand(env: Bindings, a: Actor, action: string, input: Value) {
 need(a.role === 'owner', 'Only the owner can import Toggl Track history', 403)
 await fence(env, a)
 if (action === 'preview' || action === 'create') {
  const report = togglReport(input.package, a.currency)
  const ctx = context(env, a, report.namespace)
  if (!report.leadInReport) {
   const lead = await env.DB.prepare("SELECT 1 FROM g_people WHERE id=? AND json_extract(data,'$.source.namespace')=? AND COALESCE(json_extract(data,'$.privacyErased'),0)=0").bind(report.leadId, report.namespace).first()
   need(lead, 'Choose a responsible user in this Toggl Track report or already imported from this workspace')
  }
  const plan = await planD1Import(report.bundle, report.mapping, ctx).catch(error => {
   if (error instanceof Error && error.message === 'CREDENTIAL_IN_DURABLE_DATA') need(false, 'Remove credential-shaped text from the report before importing')
   throw error
  })
  if (action === 'preview') {
   const reused = await reviewTargets(env, a, plan, report.findings)
   await fence(env, a)
   return {
    fingerprint: plan.fingerprint, canApply: report.findings.size === 0, findings: [...report.findings],
    namespace: report.namespace, settings: report.settings, counts: plan.counts.byKind, reused,
    rows: report.rows, totalSeconds: report.totalSeconds, totals: report.totals, breakdown: report.breakdown,
    duplicates: report.duplicateLines, evidenceColumns: report.evidenceColumns, internalBillableLines: report.internalBillableLines,
    package: { ...report.settings, filename: report.filename, base64: report.base64 }
   }
  }
  need(input.fingerprint === plan.fingerprint, 'Report or import settings changed; review a fresh preview', 409)
  const operationKey = text(input.key, 'Request key', 200)
  const prior = await env.DB.prepare('SELECT state,fingerprint FROM ik_jobs WHERE destination=? AND principal_id=? AND operation_key=?')
   .bind(togglDestination, a.session.operator.id, operationKey).first<{state: string; fingerprint: string}>()
  if (!prior || prior.state === 'queued' && prior.fingerprint === plan.fingerprint) {
   await reviewTargets(env, a, plan, report.findings)
   need(!report.findings.size, report.findings.values().next().value ?? 'Resolve all preview findings before importing', 409)
  }
  await fence(env, a)
  const job = await createD1ImportJob(plan, { ...ctx, reviewedFingerprint: plan.fingerprint, operationKey })
  return advance(env, ctx, 'resume', job.id, { revision: 0, state: 'queued', key: togglStepKey(job.id, 'resume', 'queued', 0) })
 }
 const id = text(input.id, 'Toggl Track import job')
 const job = await env.DB.prepare('SELECT namespace FROM ik_jobs WHERE id=? AND principal_id=? AND destination=?')
  .bind(id, a.session.operator.id, togglDestination).first<{ namespace: string }>()
 need(job, 'Toggl Track import job unavailable', 404)
 const ctx = context(env, a, job.namespace)
 switch (action) {
  case 'read': return readD1ImportJob(id, ctx)
  case 'originals': return readD1ImportOriginals(id, ctx)
  case 'resume':
  case 'rollback':
  case 'undo': return advance(env, ctx, action, id, input)
  default: need(false, 'Unknown Toggl Track import action')
 }
}
