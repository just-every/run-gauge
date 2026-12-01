import { Buffer } from 'node:buffer'
import type { Bindings } from '../auth.server'
import {
 createD1ImportJob, planD1Import, readD1ImportJob, readD1ImportOriginals, type D1ImportContext,
} from '../modules/import-kit/src/d1/index'
import { clockifyDestination, clockifyFileLimit, clockifyMappingVersion, clockifyPackage } from './clockify'
import { advanceClockify } from './clockify-progress'
import { reviewClockifyPlan } from './clockify-review'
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
  if (action === 'preview') {
   const review = await reviewClockifyPlan(env, a, plan, parsed.leadId, parsed.leadName)
   const findings = [...parsed.findings, ...review.findings]
   await fence(env, a)
   return {
    provider: 'clockify', namespace: parsed.namespace, leadName: review.leadName, canApply: !findings.length, findings,
    fingerprint: plan.fingerprint, counts: parsed.counts, projects: parsed.projects,
    duplicates: parsed.duplicates, previouslyImported: review.previouslyImported, package: parsed.package,
    totals: parsed.totals, evidenceColumns: parsed.evidenceColumns,
   }
  }
  need(input.fingerprint === plan.fingerprint, 'Source or settings changed. Review a fresh Clockify preview', 409)
  const key = text(input.key, 'Request key', 200)
  const findJob = () => env.DB.prepare('SELECT id, fingerprint FROM ik_jobs WHERE principal_id=? AND destination=? AND operation_key=?')
   .bind(ctx.authorization.principalId, ctx.destination, key).first<{ id: string; fingerprint: string }>()
  const existing = await findJob()
  if (existing) {
   need(existing.fingerprint === plan.fingerprint, 'Request key already used for different Clockify work', 409)
   return advanceClockify(env, a, ctx, existing.id, 'resume', 0, key)
  }
  need(!await env.DB.prepare('SELECT 1 FROM g_clockify_requests WHERE request_key=?').bind(key).first(),
   'Request key already used for different Clockify work', 409)
  need(!parsed.findings.length && !(await reviewClockifyPlan(env, a, plan, parsed.leadId, parsed.leadName)).findings.length,
   'Resolve the Clockify preview findings before applying')
  const ownerAccess = authority(a, true)
  const job = await createD1ImportJob(plan, {
   ...ctx, reviewedFingerprint: plan.fingerprint, operationKey: key,
   authorization: { ...ctx.authorization, predicate: () => ({
    sql: `(${ownerAccess.sql}) AND NOT EXISTS(SELECT 1 FROM g_clockify_requests WHERE request_key=?)`,
    params: [...ownerAccess.params, key],
   }) },
  }).catch(async error => {
   const concurrent = await findJob()
   if (!concurrent) throw error
   need(concurrent.fingerprint === plan.fingerprint, 'Request key already used for different Clockify work', 409)
   return concurrent
  })
  return advanceClockify(env, a, ctx, job.id, 'resume', 0, key)
 }

 const id = text(input.id, 'Clockify import job')
 const meta = await env.DB.prepare('SELECT namespace FROM ik_jobs WHERE id=? AND principal_id=? AND destination=?')
  .bind(id, a.session.operator.id, clockifyDestination).first<{ namespace: string }>()
 need(meta, 'Clockify import job unavailable', 404)
 const ctx = context(meta.namespace)
 switch (action) {
  case 'read': return readD1ImportJob(id, ctx)
  case 'originals': return readD1ImportOriginals(id, ctx)
  case 'resume':
  case 'undo':
  case 'rollback': return advanceClockify(env, a, ctx, id, action, input.revision, input.key)
  default: need(false, 'Unknown Clockify import action')
 }
}

export async function clockifyOriginalCsv(env: Bindings, a: Actor, id: string) {
 const artifacts = await clockifyCommand(env, a, 'originals', { id })
 const file = Array.isArray(artifacts) && artifacts.find(artifact => /\.csv$/i.test(artifact.name))
 need(file && file.original.status === 'retained', 'Original Clockify CSV unavailable', 404)
 return Buffer.from(file.original.base64, 'base64')
}
