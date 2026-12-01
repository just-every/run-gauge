import { Buffer } from 'node:buffer'
import type { Bindings } from '../auth.server'
import {
 applyD1ImportBatches, createD1ImportJob, planD1Import, readD1ImportJob, readD1ImportOriginals,
 resumeD1Import, rollbackD1Import, undoD1Import, type D1ImportContext,
} from '../modules/import-kit/src/d1/index'
import { clockifyDestination, clockifyFileLimit, clockifyMappingVersion, clockifyPackage } from './clockify'
import { targets } from './import-targets'
import { need, text, type Value } from './model'
import { authority, fence, type Actor } from './store'

export async function clockifyCommand(env: Bindings, a: Actor, action: string, input: Value) {
 need(a.role === 'owner' && a.session.kind === 'native', 'Only the native owner can move in Clockify data', 403)
 await fence(env, a)
 const context = (namespace: string): D1ImportContext => ({
  destination: clockifyDestination, namespace, mappingVersion: clockifyMappingVersion,
  batchSize: 10, maxBatches: 1, storage: { database: env.DB, targets },
  authorization: { principalId: a.session.operator.id, predicate: () => authority(a, true) },
 })

 if (action === 'preview' || action === 'create') {
  let source = input.package
  if (action === 'preview' && input.clockifyCsv instanceof File) {
   const file = input.clockifyCsv
   need(file.size > 0 && file.size <= clockifyFileLimit, 'Upload a Clockify CSV up to 2 MiB')
   source = { ...input, filename: file.name, base64: Buffer.from(await file.arrayBuffer()).toString('base64') }
  }
  const parsed = clockifyPackage(source, a.currency)
  const ctx = context(parsed.namespace)
  const plan = await planD1Import(parsed.bundle, parsed.mapping, ctx).catch(error => {
   if (error instanceof Error && error.message === 'CREDENTIAL_IN_DURABLE_DATA') need(false, 'Remove credential fields or credential-shaped text from the CSV')
   throw error
  })
  const findings = parsed.findings
  const required = (a.customDefinitions ?? []).filter(field => field.value.required && !field.value.retired)
  for (const field of required) {
   const effects = plan.entries.flatMap(entry => entry.effects).filter(effect => effect.targetKind === field.value.scope)
   for (const effect of effects) {
    if (await targets.read(env.DB, ctx.destination, effect.targetKind, effect.targetId)) continue
    findings.push(`Required ${field.value.scope} field “${field.value.name}” needs a value before these records can be imported`)
    break
   }
  }
  const canApply = !findings.length
  if (action === 'preview') {
   await fence(env, a)
   return {
    provider: 'clockify', namespace: parsed.namespace, leadName: parsed.leadName, canApply, findings,
    fingerprint: plan.fingerprint, counts: parsed.counts, projects: parsed.projects,
    duplicates: parsed.duplicates, package: parsed.package,
   }
  }
  need(canApply, 'Resolve the Clockify preview findings before applying')
  need(input.fingerprint === plan.fingerprint, 'Source or settings changed. Review a fresh Clockify preview', 409)
  const job = await createD1ImportJob(plan, { ...ctx, reviewedFingerprint: plan.fingerprint, operationKey: text(input.key, 'Request key') })
  return applyD1ImportBatches(job.id, ctx)
 }

 const id = text(input.id, 'Clockify import job')
 const meta = await env.DB.prepare('SELECT namespace FROM ik_jobs WHERE id=? AND principal_id=? AND destination=?')
  .bind(id, a.session.operator.id, clockifyDestination).first<{ namespace: string }>()
 need(meta, 'Clockify import job unavailable', 404)
 const ctx = context(meta.namespace)
 switch (action) {
  case 'read': return readD1ImportJob(id, ctx)
  case 'originals': return readD1ImportOriginals(id, ctx)
  case 'resume': return resumeD1Import(id, ctx)
  case 'undo': return undoD1Import(id, ctx)
  case 'rollback': return rollbackD1Import(id, ctx)
  default: need(false, 'Unknown Clockify import action')
 }
}
