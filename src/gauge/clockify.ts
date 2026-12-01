import { Buffer } from 'node:buffer'
import { canonicalJson, sha256, type SourceBundle, type SourceRecord, type TargetEffect } from '../modules/import-kit/src/d1/index'
import { parseCsv } from './harvest'
import { date, Fault, need, text, zone, type Value } from './model'

export const clockifyDestination = 'gauge-clockify'
export const clockifyMappingVersion = 'clockify-detailed-csv-v1'
export const clockifyDateFormats = ['MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD', 'DD.MM.YYYY'] as const
export const clockifyFileLimit = 2 * 1024 * 1024
const rowLimit = 1000
const requiredColumns = ['Project', 'Client', 'Description', 'Task', 'User', 'Email', 'Billable', 'Start Date', 'Start Time', 'End Date', 'End Time', 'Duration (h)']

function reportDate(raw: string, format: string) {
 const match = format === 'YYYY-MM-DD' ? /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw)
  : format === 'DD.MM.YYYY' ? /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(raw)
  : /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw)
 need(match, `Use ${format} dates for this report`)
 const [, first, second, third] = match
 const [year, month, day] = format === 'YYYY-MM-DD' ? [first, second, third]
  : format === 'MM/DD/YYYY' ? [third, first, second] : [third, second, first]
 return date(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`)
}

function reportClock(raw: string, label: string) {
 const match = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?(?:\s+(AM|PM))?$/i.exec(raw)
 need(match, `${label} must be a report clock time`)
 const [, hour, minute, second = '00', meridiem] = match
 const h = Number(hour)
 need(meridiem ? h >= 1 && h <= 12 : h <= 23, `${label} has an invalid hour`)
 const hour24 = meridiem ? h % 12 + (meridiem.toUpperCase() === 'PM' ? 12 : 0) : h
 return `${String(hour24).padStart(2, '0')}:${minute}:${second}`
}

function email(raw: unknown, label: string) {
 const address = text(raw, label, 254).toLowerCase()
 need(/^[^\s@]+@[^\s@]+$/.test(address), `${label} must be an email address`)
 return address
}

function reportRow(row: Record<string, string>, format: string) {
 const workDate = reportDate(row['Start Date'].trim(), format)
 const endDate = reportDate(row['End Date'].trim(), format)
 need(endDate >= workDate, 'End Date precedes Start Date')
 const duration = /^(\d{1,2}):([0-5]\d):([0-5]\d)$/.exec(row['Duration (h)'].trim())
 need(duration, 'Duration (h) must use hours:minutes:seconds. Export with Full duration')
 const durationSeconds = Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3])
 need(durationSeconds > 0 && durationSeconds <= 86400, 'Duration must be over zero and at most 24 hours')
 const billable = row.Billable.trim().toLowerCase()
 need(billable === 'yes' || billable === 'no', 'Billable must be Yes or No')
 const client = row.Client.trim(), project = row.Project.trim(), task = row.Task.trim()
 need([client, project, task].every(name => name.length <= 2000), 'Client, Project and Task names must be at most 2000 characters')
 need(row.Description.length <= 4000, 'Description must be at most 4000 characters')
 return {
  client, project, task, name: text(row.User, 'User'), email: email(row.Email, 'Email'), notes: row.Description,
  workDate, endDate, startTime: reportClock(row['Start Time'].trim(), 'Start Time'), endTime: reportClock(row['End Time'].trim(), 'End Time'),
  durationSeconds, billable: billable === 'yes',
 }
}

export function clockifyPackage(input: Value, currency: string) {
 const workspace = text(input?.workspace, 'Clockify workspace ID', 100)
 need(/^[a-z0-9_-]+$/i.test(workspace), 'Use the Clockify workspace ID (letters, digits, hyphens and underscores)')
 const namespace = `clockify:${workspace}`
 const timezone = zone(input.timezone)
 need(clockifyDateFormats.some(format => format === input.dateFormat), 'Choose the date format used in the report')
 const dateFormat = input.dateFormat as typeof clockifyDateFormats[number]
 const leadEmail = email(input.leadEmail, 'Import lead email')
 const filename = text(input.filename, 'CSV filename', 200)
 need(/^[^/\\\u0000-\u001f]+\.csv$/i.test(filename), 'Upload a Detailed Report .csv file')
 need(typeof input.base64 === 'string' && input.base64.length <= Math.ceil(clockifyFileLimit / 3) * 4, 'Upload a Clockify CSV up to 2 MiB')
 const bytes = Buffer.from(input.base64, 'base64')
 need(bytes.length <= clockifyFileLimit && bytes.toString('base64') === input.base64, 'Invalid or oversized Clockify CSV')
 let csv: string
 try { csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
 catch { throw new Fault('Export the Clockify report as UTF-8 CSV') }
 need(!csv.includes('\0'), 'Clockify CSV contains a NUL character')
 const rows = parseCsv(csv)
 need(rows.length > 0 && rows.length <= rowLimit, `Upload a Detailed Report with 1–${rowLimit} time rows`)
 const missing = requiredColumns.filter(column => !Object.hasOwn(rows[0], column))
 need(!missing.length, `Enable these Clockify export columns: ${missing.join(', ')}`)

 const artifact = { name: filename, sha256: sha256(bytes), size: bytes.length, original: { status: 'available' as const, base64: input.base64 as string } }
 const settings = Buffer.from(canonicalJson({ workspace, timezone, dateFormat, leadEmail, currency }))
 const bundle: SourceBundle = { records: [], artifacts: [artifact, { name: 'clockify-settings.json', sha256: sha256(settings), size: settings.length, original: { status: 'available', base64: settings.toString('base64') } }], diagnostics: [] }
 const ids = new Set<string>(), effects = new Map<string, TargetEffect>()
 const findings: string[] = [], duplicates: number[] = []
 const clients = new Map<string, string>(), people = new Map<string, string>(), projects = new Map<string, { client: string; project: string; entries: number; seconds: number }>(), tasks = new Set<string>()
 const entries = new Map<string, { row: ReturnType<typeof reportRow>; number: number }>()
 const identity = (parts: string[]) => sha256(canonicalJson(parts))
 const nativeId = (kind: string, sourceId: string) => `ck_${identity([namespace, kind, sourceId]).slice(0, 32)}`
 const leadId = nativeId('people', identity([leadEmail]))

 for (const [index, raw] of rows.entries()) {
  const number = index + 2
  try {
   const row = reportRow(raw, dateFormat)
   const id = identity([row.email, row.workDate, row.startTime, row.endDate, row.endTime])
   const previous = entries.get(id)
   if (previous) {
    if (canonicalJson(previous.row) === canonicalJson(row)) duplicates.push(number)
    else findings.push(`CSV record ${number}: same person and interval as record ${previous.number}, with different details`)
   } else entries.set(id, { row, number })
  } catch (error) {
   if (!(error instanceof Fault)) throw error
   findings.push(`CSV record ${number}: ${error.message}`)
  }
 }

 const add = (kind: string, sourceId: string, row: number, value: Value) => {
  const key = `${kind}:${sourceId}`
  if (ids.has(key)) return
  ids.add(key)
  const payload = { ...value, source: { namespace, externalId: sourceId, ...value.source } }
  bundle.records.push({ namespace, kind, sourceId, payload, payloadHash: sha256(canonicalJson(payload)), artifactHash: artifact.sha256, location: { artifact: filename, row } })
  effects.set(key, { targetKind: kind, targetId: nativeId(kind, sourceId), value: payload })
 }
 for (const [id, { row, number }] of entries) {
  const clientId = identity([row.client]), personId = identity([row.email])
  const projectId = identity([row.client, row.project]), taskId = identity([row.client, row.project, row.task])
  const client = row.client || 'No client in Clockify', project = row.project || 'Unassigned Clockify work', task = row.task || 'No task in Clockify'
  const name = people.get(row.email)
  if (name !== undefined && name !== row.name) findings.push(`CSV record ${number}: one Clockify email has multiple names in this report`)
  people.set(row.email, row.name)
  clients.set(clientId, client)
  tasks.add(taskId)
  const total = projects.get(projectId) ?? { client, project, entries: 0, seconds: 0 }
  total.entries++
  total.seconds += row.durationSeconds
  projects.set(projectId, total)
  add('clients', clientId, number, { name: client })
  add('people', personId, number, { name: row.name, timezone, contractor: false })
  add('engagements', projectId, number, { name: project, clientId: nativeId('clients', clientId), leadId, members: [], scope: 'Imported from Clockify. Review scope and assignments.', timezone, currency })
  add('tasks', taskId, number, { name: task, engagementId: nativeId('engagements', projectId), remainingSeconds: 0 })
  add('time', id, number, {
   engagementId: nativeId('engagements', projectId), personId: nativeId('people', personId), taskId: nativeId('tasks', taskId),
   service: task, notes: row.notes, billable: row.billable, start: null, end: null, workDate: row.workDate,
   durationSeconds: row.durationSeconds, timezone, currency, status: 'draft', source: { clockInstants: 'not-supplied', billingStatus: 'unknown' },
  })
 }
 // The selected lead must exist before any new engagement can reference it.
 const peopleRecords = bundle.records.filter(record => record.kind === 'people')
 bundle.records = peopleRecords.concat(bundle.records.filter(record => record.kind !== 'people'))
 const leadName = people.get(leadEmail)
 if (!leadName) findings.push('Select a responsible lead whose Clockify email appears in this report')
 const mapping = { version: clockifyMappingVersion, map: (r: SourceRecord) => ({ effects: [effects.get(`${r.kind}:${r.sourceId}`)!] }) }
 return {
  bundle, mapping, findings, duplicates, namespace, leadName,
  counts: { rows: rows.length, clients: clients.size, people: people.size, engagements: projects.size, tasks: tasks.size, time: entries.size },
  projects: [...projects.values()],
  package: { workspace, timezone, dateFormat, leadEmail, filename, base64: input.base64 as string },
 }
}
