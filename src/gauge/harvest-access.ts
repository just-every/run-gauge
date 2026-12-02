import { sha256 } from '../modules/import-kit/src/d1/index'
import type { Bindings } from '../auth.server'
import { need, text, uuid, type Value } from './model'
import { get, type Actor, type Transaction } from './store'

// Separate, explicit owner admission. Source exports never change sign-in state.
export async function activateHarvestPeople(env: Bindings, a: Actor, tx: Transaction, input: Value) {
 need(a.role === 'owner', 'Only the Gauge owner can authorize imported staff access', 403)
 const reason = text(input.reason, 'Owner’s access review reason', 500)
 const people = input.people
 need(Array.isArray(people) && people.length > 0 && people.length <= 20, 'Supply 1–20 reviewed imported people')
 const seen = new Set<string>(), activated: string[] = [], alreadyActive: string[] = []
 for (const item of people) {
  need(item && typeof item === 'object', 'Supply the person, revision, email and reviewed role')
  const person = await get(env, 'people', text(item.id, 'Imported person'))
  need(!seen.has(person.id), 'Duplicate person in access review')
  seen.add(person.id)
  need(person.revision === item.revision && !person.value.privacyErased, 'Imported person changed; review the current revision', 409)
  const email = text(item.email, 'Reviewed sign-in email', 254).toLowerCase()
  const role = item.role
  need((role === 'staff' || role === 'lead') && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'Review a valid sign-in email and staff or lead role')
  const source = person.value.source
  need(source?.namespace?.startsWith('harvest:') && source.active === true && source.emailHash === sha256(email),
   'The reviewed email must match an active Harvest person', 409)
  // Imported JSON uses canonical key order. Match its identity fields directly so
  // edits, reimports and privacy erasure cannot race admission.
  tx.guard("EXISTS(SELECT 1 FROM g_people WHERE id=? AND revision=? AND json_extract(data,'$.source.active')=1 AND json_extract(data,'$.source.emailHash')=? AND COALESCE(json_extract(data,'$.privacyErased'),0)=0)", person.id, person.revision, source.emailHash)
  tx.guard("EXISTS(SELECT 1 FROM ik_jobs WHERE destination='gauge' AND namespace=? AND state='completed') AND NOT EXISTS(SELECT 1 FROM ik_jobs WHERE destination='gauge' AND namespace=? AND state IN ('queued','applying','undoing','rolling_back'))", source.namespace, source.namespace)
  const existing = await env.DB.prepare('SELECT o.id,o.role,o.status,g.person_id,g.role AS grant_role,g.enabled FROM oa_operators o LEFT JOIN g_grants g ON g.operator_id=o.id WHERE lower(o.email)=?').bind(email).all<Value>()
  if (existing.results.length) {
   const [operator] = existing.results
   need(existing.results.length === 1 && operator.status === 'active' && (operator.id === a.session.operator.id ||
    (operator.role === 'member' && operator.person_id === person.id && operator.grant_role === role && operator.enabled === 1)),
   'Existing operator or grant differs; review it through native Access', 409)
   tx.guard("EXISTS(SELECT 1 FROM oa_operators o LEFT JOIN g_grants g ON g.operator_id=o.id WHERE o.id=? AND lower(o.email)=? AND o.status='active' AND (o.id=? OR (o.role='member' AND g.person_id=? AND g.role=? AND g.enabled=1)))", operator.id, email, a.session.operator.id, person.id, role)
   alreadyActive.push(person.id)
   continue
  }
  const operator = uuid(), now = Date.now()
  tx.guard('NOT EXISTS(SELECT 1 FROM oa_operators WHERE lower(email)=?) AND NOT EXISTS(SELECT 1 FROM g_grants WHERE person_id=?)', email, person.id)
  tx.sql("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,?,?,'member','active',?)", operator, email, person.value.name, now)
  tx.sql('INSERT INTO g_grants(operator_id,person_id,role,granted_by) VALUES(?,?,?,?)', operator, person.id, role, a.session.operator.id)
  tx.sql('INSERT INTO g_grant_audit(operator_id,person_id,role,enabled,actor,at) VALUES(?,?,?,1,?,?)', operator, person.id, role, a.session.operator.id, now)
  tx.audit('harvest-access:activate', 'grants', operator, { personId: person.id, revision: person.revision, role, enabled: true, reason })
  activated.push(person.id)
 }
 return { activated, alreadyActive }
}
