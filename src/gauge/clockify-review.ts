import type { Bindings } from '../auth.server'
import type { ImportPlan } from '../modules/import-kit/src/d1/index'
import type { Actor } from './store'

const targetKinds = ['clients', 'people', 'engagements', 'tasks', 'time'] as const

export async function reviewClockifyPlan(env: Bindings, a: Actor, plan: ImportPlan, leadId: string, leadName?: string) {
 const findings: string[] = [], previouslyImported: number[] = []
 const required = (a.customDefinitions ?? []).filter(field => field.value.required && !field.value.retired)
 const latestLock = await env.DB.prepare("SELECT max(json_extract(data,'$.lockThrough')) AS day FROM g_timePolicies").first<{ day: string | null }>()
 if (!leadName) {
  const saved = await env.DB.prepare(`
   SELECT json_extract(data,'$.name') AS name FROM g_people
   WHERE id=? AND json_extract(data,'$.source.namespace')=? AND COALESCE(json_extract(data,'$.privacyErased'),0)=0
  `).bind(leadId, plan.namespace).first<{ name: string }>()
  leadName = saved?.name
  if (!leadName) findings.push('Choose a responsible lead listed in this report or already imported from this Clockify workspace')
 }

 for (const kind of targetKinds) {
  const entries = plan.entries.filter(entry => entry.source.kind === kind)
  if (!entries.length) continue
  const lookup = entries.map(entry => [entry.identity, entry.effects[0].targetId])
  const records = (await env.DB.prepare(`
   SELECT s.source_hash, s.mapping_version, p.record_json IS NOT NULL AS has_provenance,
          json_extract(p.record_json,'$.appliedRevision') AS applied_revision, r.revision
   FROM json_each(?) e
   LEFT JOIN ik_sources s ON s.identity=json_extract(e.value,'$[0]')
   LEFT JOIN g_${kind} r ON r.id=json_extract(e.value,'$[1]')
   LEFT JOIN ik_provenance p ON p.source_identity=s.identity AND p.job_id=s.job_id
     AND p.destination=? AND p.target_kind=? AND p.target_id=r.id AND p.reversed=0
   ORDER BY e.key
  `).bind(JSON.stringify(lookup), plan.destination, kind).all<{
   source_hash: string | null; mapping_version: string | null; has_provenance: number
   applied_revision: string | null; revision: string | null
  }>()).results
  let createsRecords = false
  for (const [index, entry] of entries.entries()) {
   const row = entry.source.location.row
   const record = records[index]
   if (record.source_hash !== null) {
    if (record.source_hash !== entry.source.payloadHash || record.mapping_version !== plan.mappingVersion) {
     findings.push(`CSV record ${row}: the Clockify ${kind} mapping differs from an earlier import`)
    } else if (!record.has_provenance || record.revision !== record.applied_revision) {
     findings.push(`CSV record ${row}: the earlier Clockify ${kind} record has native changes`)
    } else if (kind === 'time') {
     previouslyImported.push(row!)
    }
   } else if (record.revision !== null) {
    findings.push(`CSV record ${row}: the Clockify ${kind} mapping would overwrite a native record`)
   } else {
    createsRecords = true
    if (kind === 'time' && latestLock?.day && (entry.source.payload as { workDate: string }).workDate <= latestLock.day) {
     findings.push(`CSV record ${row}: time is locked through ${latestLock.day}`)
    }
   }
  }
  if (createsRecords) {
   for (const field of required.filter(field => field.value.scope === kind)) {
    findings.push(`Required ${kind} field “${field.value.name}” needs a value before these records can be imported`)
   }
  }
 }
 return { findings, previouslyImported, leadName }
}
