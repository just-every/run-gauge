import type { Bindings } from '../auth.server'
import { resumeD1Import, rollbackD1Import, undoD1Import, type D1ImportContext, type ImportJob } from '../modules/import-kit/src/d1/index'
import { integer, need, text } from './model'
import { authority, fence, type Actor } from './store'

const progress = { resume: resumeD1Import, rollback: rollbackD1Import, undo: undoD1Import }
const allowedStates = {
 resume: ['queued', 'applying', 'failed', 'rolling_back', 'undoing'],
 rollback: ['queued', 'applying', 'failed', 'rolling_back'],
 undo: ['completed', 'undoing'],
}
export type ClockifyProgress = keyof typeof progress
type Claim = {
 principal_id: string; job_id: string; action: ClockifyProgress; start_fence: number; end_fence: number; result: string | null
}

export async function advanceClockify(env: Bindings, a: Actor, ctx: D1ImportContext, id: string, action: ClockifyProgress, revision: unknown, requestKey: unknown): Promise<ImportJob> {
 const start = integer(revision, 'Clockify job revision')
 const key = text(requestKey, 'Request key', 200), owner = a.session.operator.id
 const access = authority(a, true)
 const readClaim = () => env.DB.prepare('SELECT * FROM g_clockify_requests WHERE request_key=?').bind(key).first<Claim>()
 let claim = await readClaim()
 if (!claim) {
  const job = await env.DB.prepare('SELECT state,fence FROM ik_jobs WHERE id=? AND principal_id=? AND destination=?')
   .bind(id, owner, ctx.destination).first<{ state: string; fence: number }>()
  need(job, 'Clockify import job unavailable', 404)
  if (job.fence === start && allowedStates[action].includes(job.state)) {
   const startsReversal = action !== 'resume' && !['rolling_back', 'undoing'].includes(job.state)
   const end = start + (startsReversal ? 2 : 1)
   await env.DB.prepare(`
    INSERT INTO g_clockify_requests(request_key,principal_id,job_id,action,start_fence,end_fence)
    SELECT ?,?,?,?,?,? WHERE (${access.sql}) AND EXISTS(
     SELECT 1 FROM ik_jobs WHERE id=? AND principal_id=? AND destination=? AND fence=? AND state=?
    ) AND NOT EXISTS(
     SELECT 1 FROM ik_jobs WHERE principal_id=? AND destination=? AND operation_key=? AND id<>?
    ) ON CONFLICT DO NOTHING
   `).bind(key, owner, id, action, start, end, ...access.params, id, owner, ctx.destination, start, job.state,
    owner, ctx.destination, key, id).run()
  }
  claim = await readClaim()
 }
 need(claim, 'Clockify import advanced or another request is pending. Reload Imports to continue', 409)
 need(claim.principal_id === owner && claim.job_id === id && claim.action === action && claim.start_fence === start,
  'Request key already used for different Clockify work', 409)
 if (!claim.result) {
  const guarded = { ...ctx, authorization: { ...ctx.authorization, predicate: () => ({
   sql: `(${access.sql}) AND EXISTS(
    SELECT 1 FROM g_clockify_requests r JOIN ik_jobs j ON j.id=r.job_id
    WHERE r.request_key=? AND r.principal_id=j.principal_id AND j.principal_id=? AND j.destination=?
      AND j.fence BETWEEN r.start_fence AND r.end_fence
   )`,
   params: [...access.params, key, owner, ctx.destination],
  }) } }
  try {
   await progress[action](id, guarded)
  } catch (error) {
   // A failed batch leaves the checkpoint unchanged. A concurrent successful
   // retry leaves its receipt, including when our response could not be read.
   await env.DB.prepare(`DELETE FROM g_clockify_requests WHERE request_key=? AND result IS NULL AND (${access.sql})`)
    .bind(key, ...access.params).run()
   claim = await readClaim()
   if (!claim?.result) throw error
  }
  claim = await readClaim()
 }
 need(claim?.result, 'Clockify batch did not reach its recorded checkpoint. Reload Imports to continue', 409)
 await fence(env, a)
 return JSON.parse(claim.result) as ImportJob
}
