import type { Bindings } from '../auth.server'
import { customValueLabels } from './custom-values'
import { csv, need, type Row } from './model'
import { all, fence, finance, type Actor } from './store'

type RegisterData = { engagements: Row[]; clients: Row[]; people: Row[]; customFields: Row[] }
export const engagementSearchLimit = 200

/** The page passes the reader's already scoped records and field values. */
export function engagementRegister(data: RegisterData, query: string) {
 need(query.length <= engagementSearchLimit, `Use an engagement search of at most ${engagementSearchLimit} characters`)
 const term = query.trim().toLowerCase()
 const fields = data.customFields.filter(f => f.value.scope === 'engagements' && !f.value.retired)
  .sort((left, right) => left.value.name.localeCompare(right.value.name) || left.id.localeCompare(right.id))
 const clients = new Map(data.clients.map(c => [c.id, c.value.name]))
 const rows = data.engagements.map(row => {
  const client = row.value.type === 'internal' ? '' : clients.get(row.value.clientId) ?? ''
  const labels = fields.map(f => customValueLabels(f, row.value.customFields?.[f.id], data.people))
  return { row, client, labels }
 }).filter(({ row, client, labels }) => !term ||
  [row.value.name, client, ...labels.flat(), ...labels.map(values => values.join(', '))]
   .some(value => value.toLowerCase().includes(term)))
 return { fields, rows }
}

export async function engagementRegisterCsv(env: Bindings, actor: Actor, query: string) {
 need(finance(actor), 'Finance access required', 403)
 const [engagements, clients, people] = await Promise.all([
  all(env, 'engagements'), all(env, 'clients'), all(env, 'people'),
 ])
 const { fields, rows } = engagementRegister({ engagements, clients, people, customFields: actor.customDefinitions ?? [] }, query)
 const baseColumns = ['Engagement ID', 'Engagement', 'Client', 'Type']
 const columnCounts = new Map(baseColumns.map(name => [name.toLowerCase(), 1]))
 for (const { value } of fields) {
  const name = value.name.toLowerCase()
  columnCounts.set(name, (columnCounts.get(name) ?? 0) + 1)
 }
 const occupied = new Set([...columnCounts.keys()])
 const customColumns = fields.map(({ id, value }) => {
  if (columnCounts.get(value.name.toLowerCase()) === 1) return value.name
  let heading = `${value.name} (${id})`
  while (occupied.has(heading.toLowerCase())) heading += ' (custom field)'
  occupied.add(heading.toLowerCase())
  return heading
 })
 const body = csv([
  [...baseColumns, ...customColumns],
  ...rows.map(({ row, client, labels }) => [
   row.id, row.value.name, client, row.value.type ?? 'client', ...labels.map(values => values.join(', ')),
  ]),
 ])
 await fence(env, actor)
 return body
}
