import surface from '../../../agent-surface.json'
import branding from '../../branding.json'
import { defineTool, ToolRefusal, type ToolDefinition } from '../../modules/agent-door/index.ts'
import { agency } from '../agency'

const noArguments = { type: 'object' as const, additionalProperties: false, properties: {} }
const string = { type: 'string' }
const count = { type: 'integer', minimum: 0 }

async function requireOwner(db: D1Database, operatorId: string) {
  const owner = await db.prepare("SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role='owner'").bind(operatorId).first()
  if (!owner) throw new ToolRefusal('owner_required')
}

const operations = {
  'gauge.workspace.get': {
    title: 'Read workspace settings',
    description: 'Read the agency name, currency code and time zone used by Gauge.',
    outputSchema: {
      type: 'object', additionalProperties: false,
      required: ['name', 'currency', 'timezone'],
      properties: { name: string, currency: string, timezone: string },
    },
    untrusted: true,
    async run(_args, { db, person }) {
      const result = { name: branding.name, ...await agency({ DB: db }) }
      await requireOwner(db, person.id)
      return { result }
    },
  },
  'gauge.engagements.summary': {
    title: 'Summarize engagements',
    description: 'Count client engagements and internal work in the agency.',
    outputSchema: {
      type: 'object', additionalProperties: false,
      required: ['client', 'internal'],
      properties: { client: count, internal: count },
    },
    async run(_args, { db, person }) {
      const result = await db.prepare(`SELECT count(*) FILTER (WHERE json_extract(data, '$.type') IS NOT 'internal') AS client,
        count(*) FILTER (WHERE json_extract(data, '$.type') = 'internal') AS internal
        FROM g_engagements`).first()
      await requireOwner(db, person.id)
      return { result }
    },
  },
} satisfies Record<string, Pick<ToolDefinition, 'title' | 'description' | 'outputSchema' | 'run' | 'untrusted'>>

export const tools = surface.tools.map(({ name, scope, readOnly, clauses }) => defineTool({
  name, scope, readOnly, clauses, classes: ['standard'], inputSchema: noArguments,
  ...operations[name as keyof typeof operations],
  async classify(_args, { db, person }) {
    await requireOwner(db, person.id)
    return [{ class: 'standard', facts: { measure: 1 } }]
  },
}))
