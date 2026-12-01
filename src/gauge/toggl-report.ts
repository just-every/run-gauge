import { Buffer } from 'node:buffer'
import { canonicalJson, sha256, type SourceBundle, type TargetEffect } from '../modules/import-kit/src/d1/index'
import type { Json } from '../modules/import-kit/src/types'
import { Fault, date, need, text, zone, type Value } from './model'

export const togglDestination = 'gauge-toggl'
export const togglMappingVersion = 'toggl-detailed-report-v1'
export const togglMaxBytes = 2 * 1024 * 1024
const maxRows = 1000

// Track exports commas, doubled quotes and multiline descriptions. Keep the
// starting line of each record so a finding points to the original file.
function csvRecords(csv: string) {
 const records: { line: number; cells: string[] }[] = []
 let line = 1, start = 1, cells: string[] = [], cell = ''
 let state: 'plain' | 'quoted' | 'closed' = 'plain'
 function endField() {
  cells.push(cell)
  cell = ''
  state = 'plain'
 }
 function endRecord() {
  endField()
  if (cells.length > 1 || cells[0].trim()) {
   records.push({ line: start, cells })
   need(records.length <= maxRows + 1, 'Export at most 1000 Toggl Track rows per file')
  }
  cells = []
 }
 for (let i = 0; i < csv.length; i++) {
  const c = csv[i]
  if (state === 'quoted') {
   if (c === '"' && csv[i + 1] === '"') { cell += '"'; i++; continue }
   if (c === '"') { state = 'closed'; continue }
   if (c === '\n' || c === '\r' && csv[i + 1] !== '\n') line++
   cell += c
   continue
  }
  if (c === ',') { endField(); continue }
  if (c === '\n' || c === '\r') {
   endRecord()
   if (c === '\r' && csv[i + 1] === '\n') i++
   start = ++line
   continue
  }
  need(state !== 'closed' && (c !== '"' || !cell), `CSV line ${line}: misplaced quote`)
  if (c === '"') state = 'quoted'
  else cell += c
 }
 need(state !== 'quoted', `CSV line ${start}: unclosed quote`)
 if (cells.length || cell || state === 'closed') endRecord()
 const header = records.shift()?.cells.map(h => h.trim())
 need(header && new Set(header).size === header.length, 'Supply a Toggl Track CSV with unique column headers')
 const name = header.includes('User') ? 'User' : 'Member'
 for (const column of [name, 'Email', 'Client', 'Project', 'Description', 'Billable', 'Start date', 'Start time', 'Duration']) {
  need(header.includes(column), `Toggl Track Detailed Report CSV is missing "${column}"`)
 }
 need(records.length, 'The Toggl Track Detailed Report CSV has no time entries')
 return { records, header, name }
}

function email(raw: unknown, label: string) {
 const value = text(raw, label, 254).toLowerCase()
 need(/^[^\s@]+@[^\s@]+$/.test(value), `${label} must be an email address`)
 return value
}

function startTime(raw: string) {
 const match = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?(?:\s+(AM|PM))?$/i.exec(raw.trim())
 need(match, 'Use the Toggl Track start time in 24-hour or AM/PM format')
 const [, hours, minutes, seconds = '00', period] = match
 const hour = Number(hours)
 need(period ? hour >= 1 && hour <= 12 : hour <= 23, 'Start time hour is outside its clock range')
 return `${String(period ? hour % 12 + (period.toLowerCase() === 'pm' ? 12 : 0) : hour).padStart(2, '0')}:${minutes}:${seconds}`
}

function duration(raw: string) {
 const match = /^(\d{1,2}):([0-5]\d):([0-5]\d)$/.exec(raw.trim())
 need(match, 'Set Toggl Track duration format to Improved (HH:MM:SS) and export again')
 const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
 need(seconds > 0 && seconds <= 86400, 'Duration must be positive and at most 24 hours')
 return seconds
}

export function togglReport(input: Value, currency: string) {
 need(input && typeof input === 'object' && !Array.isArray(input), 'Upload a Toggl Track Detailed Report CSV')
 const account = text(input.account, 'Toggl Track workspace ID', 100)
 need(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(account), 'Use the Toggl Track workspace ID (letters, numbers, hyphens or underscores)')
 const namespace = `toggl:${account}`
 const leadEmail = email(input.leadEmail, 'Responsible Toggl Track user email')
 const timezone = zone(input.timezone)
 const filename = text(input.filename, 'Original CSV filename', 200)
 need(/^[^/\\\x00-\x1F\x7F]+\.csv$/i.test(filename), 'Use the original .csv file')
 const base64 = input.base64
 need(typeof base64 === 'string' && base64.length <= Math.ceil(togglMaxBytes / 3) * 4, 'Upload one CSV file up to 2 MiB')
 const bytes = Buffer.from(base64, 'base64')
 need(bytes.length <= togglMaxBytes && bytes.toString('base64') === base64, 'Use an exact CSV file up to 2 MiB')
 let csv: string
 try { csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
 catch { throw new Fault('Use a UTF-8 Toggl Track CSV') }
 const { records, header, name: userColumn } = csvRecords(csv)
 const reportHash = sha256(bytes)
 const settings = { account, leadEmail, timezone, currency }
 const settingsBytes = Buffer.from(canonicalJson(settings))
 const bundle: SourceBundle = { diagnostics: [], records: [], artifacts: [
  { name: filename, size: bytes.length, sha256: reportHash, original: { status: 'available', base64 } },
  { name: 'toggl-import-settings.json', size: settingsBytes.length, sha256: sha256(settingsBytes), original: { status: 'available', base64: settingsBytes.toString('base64') } }
 ] }
 const groups = new Map<string, Map<string, { payload: Json; line: number; value: Json }>>(
  ['clients', 'people', 'engagements', 'tasks', 'time'].map(kind => [kind, new Map()])
 )
 const targetId = (kind: string, key: string) => 'tt_' + sha256(canonicalJson([namespace, kind, key])).slice(0, 32)
 const source = (externalId: string) => ({ namespace, externalId })
 const leadId = targetId('people', leadEmail)
 let totalSeconds = 0
 function add(kind: string, key: string, payload: Json, line: number, value: Json) {
  const group = groups.get(kind)!, prior = group.get(key)
  if (!prior) { group.set(key, { payload, line, value }); return true }
  need(canonicalJson(prior.payload) === canonicalJson(payload), `Conflicting ${kind} details for the same identity (first seen on line ${prior.line})`)
  return false
 }
 for (const { line, cells } of records) {
  try {
   need(cells.length === header.length, 'Column count does not match the header')
   const row = Object.fromEntries(header.map((h, i) => [h, cells[i]]))
   const personKey = email(row.Email, 'Email')
   const name = text(row[userColumn].trim() || personKey, userColumn)
   const client = row.Client.trim() ? text(row.Client, 'Client') : null
   const project = row.Project.trim() ? text(row.Project, 'Project') : null
   const task = row.Task?.trim() ? text(row.Task, 'Task') : null
   const day = date(row['Start date'])
   const clock = startTime(row['Start time'])
   const seconds = duration(row.Duration)
   const billableFlag = row.Billable.trim().toLowerCase()
   need(['yes', 'y', '1', 'no', 'n', '0'].includes(billableFlag), 'Billable must be Yes or No, Y or N, or 1 or 0')
   const billable = ['yes', 'y', '1'].includes(billableFlag)
   const notes = row.Description.replace(/\r\n?/g, '\n')
   need(notes.length <= 4000, 'Description is limited to 4000 characters')
   const tags = (row.Tags ?? '').trim()
   const projectKey = sha256(canonicalJson([client, project]))
   const taskKey = sha256(canonicalJson([projectKey, task]))
   const engagementId = targetId('engagements', projectKey)
   const payload = { personKey, projectKey, taskKey, day, clock, seconds, billable, notes, tags }
   const entryKey = sha256(canonicalJson(payload))
   if (client) add('clients', client, { name: client }, line, { name: client, source: source(client) })
   add('people', personKey, { name }, line, { name, timezone, contractor: false, source: source(personKey) })
   add('engagements', projectKey, { client, project }, line, {
    name: project ?? 'Unassigned Toggl Track time', type: client ? 'client' : 'internal',
    clientId: client ? targetId('clients', client) : null, leadId, members: [],
    scope: 'Imported Toggl Track time history', timezone, currency, source: source(projectKey)
   })
   const service = task ?? 'Unspecified task'
   add('tasks', taskKey, { projectKey, task }, line, { engagementId, name: service, remainingSeconds: 0, source: source(taskKey) })
   const inserted = add('time', entryKey, payload, line, {
    engagementId, personId: targetId('people', personKey), taskId: targetId('tasks', taskKey), service,
    notes, billable: Boolean(client) && billable, start: null, end: null, durationSeconds: seconds,
    workDate: day, timezone, status: 'draft', currency,
    source: { ...source(entryKey), clockInstants: 'not-supplied', localStartTime: clock, billingStatus: 'unknown', billable }
   })
   if (inserted) totalSeconds += seconds
   else bundle.diagnostics.push({ severity: 'warning', code: 'DUPLICATE_TIME', message: 'Identical time entry counted once', kind: 'time', location: { artifact: filename, row: line } })
  } catch (error) {
   if (!(error instanceof Fault)) throw error
   throw new Fault(`Toggl Track CSV line ${line}: ${error.message}`)
  }
 }
 const effects = new Map<string, TargetEffect>()
 for (const [kind, group] of groups) {
  // Make the lead available before any engagement batch, along with all other
  // people. Source identities are stable across separate period exports.
  for (const [sourceId, { line, payload, value }] of group) {
   const target = targetId(kind, sourceId)
   effects.set(target, { targetKind: kind, targetId: target, value })
   bundle.records.push({ namespace, kind, sourceId, payload, payloadHash: sha256(canonicalJson(payload)), artifactHash: reportHash, location: { artifact: filename, row: line } })
  }
 }
 return {
  settings, namespace, leadId, leadInReport: groups.get('people')!.has(leadEmail), totalSeconds,
  rows: records.length, duplicates: bundle.diagnostics, bundle,
  mapping: { version: togglMappingVersion, map: (r: { kind: string; sourceId: string }) => ({ effects: [effects.get(targetId(r.kind, r.sourceId))!] }) },
  effects: [...effects.values()]
 }
}
