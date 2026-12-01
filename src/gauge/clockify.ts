import { Buffer } from 'node:buffer'
import { canonicalJson, sha256, type SourceBundle, type SourceRecord, type TargetEffect } from '../modules/import-kit/src/d1/index'
import { parseCsv } from './harvest'
import { date, Fault, flag, integer, need, text, zone, type Value } from './model'

export const clockifyDestination = 'gauge-clockify'
export const clockifyMappingVersion = 'clockify-detailed-csv-v1'
export const clockifyDateFormats = ['MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD', 'DD.MM.YYYY'] as const
export const clockifyFileLimit = 2 * 1024 * 1024
const rowLimit = 1000
const requiredColumns = ['Project', 'Client', 'Description', 'Task', 'User', 'Email', 'Billable', 'Start Date', 'Start Time', 'End Date', 'End Time', 'Duration (h)']
const nativeColumns = new Set(['Project', 'Client', 'Description', 'Task', 'User', 'Billable', 'Start Date', 'Duration (h)'])

function durationSeconds(raw: unknown, label: string, max: number) {
 const match = /^(\d{1,5}):([0-5]\d):([0-5]\d)$/.exec(typeof raw === 'string' ? raw.trim() : '')
 need(match, `${label} must use hours:minutes:seconds. Use Full duration in Clockify`)
 const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
 return integer(seconds, label, 0, max)
}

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
 const seconds = durationSeconds(row['Duration (h)'], 'Duration (h)', 86400)
 need(seconds > 0, 'Duration must be over zero')
 const billable = row.Billable.trim().toLowerCase()
 need(billable === 'yes' || billable === 'no', 'Billable must be Yes or No')
 const client = row.Client.trim(), project = row.Project.trim(), task = row.Task.trim()
 need([client, project, task].every(name => name.length <= 2000), 'Client, Project and Task names must be at most 2000 characters')
 need(row.Description.length <= 4000, 'Description must be at most 4000 characters')
 return {
  client, project, task, name: text(row.User, 'User'), email: email(row.Email, 'Email'), notes: row.Description,
  workDate, endDate, startTime: reportClock(row['Start Time'].trim(), 'Start Time'), endTime: reportClock(row['End Time'].trim(), 'End Time'),
  durationSeconds: seconds, billable: billable === 'yes',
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
 const from = date(input.from), to = date(input.to)
 need(from <= to, 'The report end date must be on or after its start date')
 const administrator = flag(input.administrator), unfiltered = flag(input.unfiltered)
 const entryCount = integer(input.entryCount, 'Clockify entry count', 1, rowLimit)
 const worked = text(input.worked, 'Clockify worked duration', 12)
 const billableDuration = text(input.billableDuration, 'Clockify billable duration', 12)
 const controls = {
  entryCount, workedSeconds: durationSeconds(worked, 'Clockify worked duration', rowLimit * 86400),
  billableSeconds: durationSeconds(billableDuration, 'Clockify billable duration', rowLimit * 86400),
 }
 need(controls.billableSeconds <= controls.workedSeconds, 'Billable duration exceeds worked duration')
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
 const evidenceColumns = Object.keys(rows[0]).filter(column => !nativeColumns.has(column))
 const optionalColumns = evidenceColumns.filter(column => !requiredColumns.includes(column))

 const artifact = { name: filename, sha256: sha256(bytes), size: bytes.length, original: { status: 'available' as const, base64: input.base64 as string } }
 const settings = Buffer.from(canonicalJson({ workspace, timezone, dateFormat, leadEmail, currency, from, to, administrator, unfiltered, controls, evidenceColumns }))
 const bundle: SourceBundle = { records: [], artifacts: [artifact, { name: 'clockify-settings.json', sha256: sha256(settings), size: settings.length, original: { status: 'available', base64: settings.toString('base64') } }], diagnostics: [] }
 const ids = new Set<string>(), effects = new Map<string, TargetEffect>()
 const findings: string[] = [], duplicates: number[] = []
 const clients = new Map<string, string>(), people = new Map<string, string>(), projects = new Map<string, { client: string; project: string; entries: number; seconds: number }>(), tasks = new Set<string>()
 const entries = new Map<string, { row: ReturnType<typeof reportRow>; number: number; signature: string; evidenceHash: string }>()
 const identity = (parts: string[]) => sha256(canonicalJson(parts))
 const nativeId = (kind: string, sourceId: string) => `ck_${identity([namespace, kind, sourceId]).slice(0, 32)}`
 const leadId = nativeId('people', identity([leadEmail]))

 for (const [index, raw] of rows.entries()) {
  const number = index + 2
  try {
   const row = reportRow(raw, dateFormat)
   need(row.workDate >= from && row.workDate <= to, 'Start Date is outside the declared report window')
   const id = identity([row.email, row.workDate, row.startTime, row.endDate, row.endTime])
   const signature = canonicalJson(raw)
   const previous = entries.get(id)
   if (previous) {
    if (previous.signature === signature) duplicates.push(number)
    else findings.push(`CSV record ${number}: same person and interval as record ${previous.number}, with different details`)
   } else {
    const evidence = Object.fromEntries(optionalColumns.map(column => [column, raw[column]]))
    entries.set(id, { row, number, signature, evidenceHash: sha256(canonicalJson(evidence)) })
   }
  } catch (error) {
   if (!(error instanceof Fault)) throw error
   findings.push(`CSV record ${number}: ${error.message}`)
  }
 }

 const totals = { entries: entries.size, workedSeconds: 0, billableSeconds: 0 }
 const add = (kind: string, sourceId: string, row: number, value: Value, evidenceHash?: string) => {
  const key = `${kind}:${sourceId}`
  if (ids.has(key)) return
  ids.add(key)
  const native = { ...value, source: { namespace, externalId: sourceId, ...value.source } }
  const payload = evidenceHash ? { ...native, evidenceHash } : native
  bundle.records.push({ namespace, kind, sourceId, payload, payloadHash: sha256(canonicalJson(payload)), artifactHash: artifact.sha256, location: { artifact: filename, row } })
  effects.set(key, { targetKind: kind, targetId: nativeId(kind, sourceId), value: native })
 }
 for (const [id, { row, number, evidenceHash }] of entries) {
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
  totals.workedSeconds += row.durationSeconds
  if (row.billable) totals.billableSeconds += row.durationSeconds
  add('clients', clientId, number, { name: client })
  add('people', personId, number, { name: row.name, timezone, contractor: false })
  add('engagements', projectId, number, { name: project, clientId: nativeId('clients', clientId), leadId, members: [], scope: 'Imported from Clockify. Review scope and assignments.', timezone, currency })
  add('tasks', taskId, number, { name: task, engagementId: nativeId('engagements', projectId), remainingSeconds: 0 })
  add('time', id, number, {
   engagementId: nativeId('engagements', projectId), personId: nativeId('people', personId), taskId: nativeId('tasks', taskId),
   service: task, notes: row.notes, billable: row.billable, start: null, end: null, workDate: row.workDate,
   durationSeconds: row.durationSeconds, timezone, currency, status: 'draft', source: { clockInstants: 'not-supplied', billingStatus: 'unknown' },
  }, evidenceHash)
 }
 // The selected lead must exist before any new engagement can reference it.
 const peopleRecords = bundle.records.filter(record => record.kind === 'people')
 bundle.records = peopleRecords.concat(bundle.records.filter(record => record.kind !== 'people'))
 const leadName = people.get(leadEmail)
 if (!administrator) findings.push('Confirm you exported the report with Clockify administrator access')
 if (!unfiltered) findings.push('Clear report filters and confirm the export includes all entries for the selected dates')
 if (totals.entries !== controls.entryCount) findings.push(`Clockify entry count differs: CSV has ${totals.entries}, expected ${controls.entryCount}`)
 if (totals.workedSeconds !== controls.workedSeconds) findings.push(`Clockify worked duration differs: CSV has ${totals.workedSeconds} seconds, expected ${controls.workedSeconds}`)
 if (totals.billableSeconds !== controls.billableSeconds) findings.push(`Clockify billable duration differs: CSV has ${totals.billableSeconds} seconds, expected ${controls.billableSeconds}`)
 const mapping = { version: clockifyMappingVersion, map: (r: SourceRecord) => ({ effects: [effects.get(`${r.kind}:${r.sourceId}`)!] }) }
 return {
  bundle, mapping, findings, duplicates, namespace, leadName, leadId,
  counts: { rows: rows.length, clients: clients.size, people: people.size, engagements: projects.size, tasks: tasks.size, time: entries.size },
  projects: [...projects.values()], totals, evidenceColumns,
  package: { workspace, timezone, dateFormat, leadEmail, filename, base64: input.base64 as string, from, to, administrator, unfiltered, entryCount, worked, billableDuration },
 }
}
