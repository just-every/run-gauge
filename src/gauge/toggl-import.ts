import type { Bindings } from '../auth.server'
import {
 applyD1ImportBatches, createD1ImportJob, planD1Import, readD1ImportJob, readD1ImportOriginals,
 resumeD1Import, rollbackD1Import, undoD1Import, type D1ImportContext
} from '../modules/import-kit/src/d1/index'
import { targets } from './import-targets'
import { need, text, type Value } from './model'
import { authority, fence, type Actor } from './store'
import { togglDestination, togglMappingVersion, togglReport } from './toggl-report'

function context(env: Bindings, a: Actor, namespace: string): D1ImportContext {
 return {
  destination: togglDestination, namespace, mappingVersion: togglMappingVersion, batchSize: 10, maxBatches: 1,
  storage: { database: env.DB, targets },
  authorization: { principalId: a.session.operator.id, predicate: () => authority(a, true) }
 }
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
  const findings = new Set<string>()
  for (const field of a.customDefinitions ?? []) {
   if (!field.value.required || field.value.retired) continue
   for (const effect of report.effects.filter(effect => effect.targetKind === field.value.scope)) {
    if (await targets.read(env.DB, togglDestination, effect.targetKind, effect.targetId)) continue
    findings.add(`${field.value.scope} require the custom field "${field.value.name}", which this CSV cannot supply`)
    break
   }
  }
  const plan = await planD1Import(report.bundle, report.mapping, ctx).catch(error => {
   if (error instanceof Error && error.message === 'CREDENTIAL_IN_DURABLE_DATA') need(false, 'Remove credential-shaped text from the report before importing')
   throw error
  })
  if (action === 'preview') {
   await fence(env, a)
   return {
    fingerprint: plan.fingerprint, canApply: findings.size === 0, findings: [...findings],
    namespace: report.namespace, settings: report.settings, counts: plan.counts.byKind,
    rows: report.rows, totalSeconds: report.totalSeconds, duplicates: report.duplicateLines, evidenceColumns: report.evidenceColumns,
    package: { ...report.settings, filename: report.filename, base64: report.base64 }
   }
  }
  need(!findings.size, 'Resolve required custom fields before importing')
  need(input.fingerprint === plan.fingerprint, 'Report or import settings changed; review a fresh preview', 409)
  const job = await createD1ImportJob(plan, { ...ctx, reviewedFingerprint: plan.fingerprint, operationKey: text(input.key, 'Request key') })
  return applyD1ImportBatches(job.id, ctx)
 }
 const id = text(input.id, 'Toggl Track import job')
 const job = await env.DB.prepare('SELECT namespace FROM ik_jobs WHERE id=? AND principal_id=? AND destination=?')
  .bind(id, a.session.operator.id, togglDestination).first<{ namespace: string }>()
 need(job, 'Toggl Track import job unavailable', 404)
 const ctx = context(env, a, job.namespace)
 switch (action) {
  case 'read': return readD1ImportJob(id, ctx)
  case 'originals': return readD1ImportOriginals(id, ctx)
  case 'resume': return resumeD1Import(id, ctx)
  case 'rollback': return rollbackD1Import(id, ctx)
  case 'undo': return undoD1Import(id, ctx)
  default: need(false, 'Unknown Toggl Track import action')
 }
}
