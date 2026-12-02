import { Buffer } from 'node:buffer'
import { canonicalJson, sha256, type SourceBundle, type SourceRecord, type TargetEffect } from '../modules/import-kit/src/d1/index'
import { parseApiJson } from '../modules/import-kit/src/readers/numeric-lexemes'
import { ReaderError } from '../modules/import-kit/src/readers/errors'
import { type HarvestInput } from './harvest'
import { addHarvestTimeControl, harvestSeconds, type HarvestTimeControl } from './harvest-time'
import { charge, date, Fault, integer, need, text, zone, type Value } from './model'

const collections = ['clients', 'users', 'contacts', 'projects', 'tasks', 'user_assignments', 'task_assignments', 'time_entries', 'expenses', 'estimates', 'invoices'] as const
const decimals = new Set(['hours', 'rounded_hours', 'billable_rate', 'cost_rate', 'amount', 'due_amount', 'paid_amount', 'total_cost'])
const harvestZones = new Map([
 ['Pacific Time (US & Canada)', 'America/Los_Angeles'], ['Mountain Time (US & Canada)', 'America/Denver'],
 ['Central Time (US & Canada)', 'America/Chicago'], ['Eastern Time (US & Canada)', 'America/New_York'],
 ['London', 'Europe/London'], ['Berlin', 'Europe/Berlin'], ['Tokyo', 'Asia/Tokyo'], ['Sydney', 'Australia/Sydney'],
])
const nativeKinds: Record<string, string> = { clients: 'clients', users: 'people', projects: 'engagements', task_assignments: 'tasks', time_entries: 'time' }
const paymentEndpoint = /^invoices\/([1-9]\d*)\/payments$/
function currencyCode(value: unknown) {
 need(typeof value === 'string' && /^[A-Z]{3}$/.test(value), 'Missing or invalid Harvest currency')
 return value
}
const dateField: Record<string, string> = { time_entries: 'spent_date', expenses: 'spent_date', estimates: 'issue_date', invoices: 'issue_date', invoice_payments: 'paid_date' }

type Captured = { raw: Value; original: string; sourceId: string; artifact: string; hash: string; pointer: string; invoiceId?: string }
type Omission = { kind: string; sourceId?: string; reason: string; fields?: string[] }
type Tally = { input: number; carried: number; evidenceOnly: number; notCarried: number }

const object = (v: unknown): v is Value => !!v && typeof v === 'object' && !Array.isArray(v)
const sourceId = (v: unknown, label: string) => {
 need(typeof v === 'number', label + ' must be a Harvest integer ID')
 return String(integer(v, label, 1, Number.MAX_SAFE_INTEGER))
}
const ref = (v: Value, field: string) => sourceId(v[field]?.id, 'Harvest ' + field + ' ID')
const name = (v: Value) => text(v.name, 'Harvest name', 200)
const fullName = (v: Value) => text([v.first_name, v.last_name].filter(n => typeof n === 'string').join(' '), 'Harvest person name', 200)
const decimalHours = (v: unknown) => { need(typeof v === 'string', 'Harvest hours must be a JSON number'); return harvestSeconds(v) }
function minor(v: unknown) {
 need(typeof v === 'string' && /^-?\d+(\.\d{1,2})?$/.test(v), 'Harvest money needs exact decimal currency units')
 const [whole, fraction = ''] = v.replace(/^-/, '').split('.')
 return integer((Number(whole) * 100 + Number(fraction.padEnd(2, '0'))) * (v.startsWith('-') ? -1 : 1), 'Harvest amount in minor units', -1e12)
}

function pageLink(link: unknown, endpoint: string) {
 need(typeof link === 'string', 'Harvest page link is missing')
 let url: URL
 try { url = new URL(link) } catch { throw new Fault('Invalid Harvest page link') }
 need(url.origin === 'https://api.harvestapp.com' && url.pathname === '/v2/' + endpoint && !url.username && !url.password && !url.hash, 'Harvest page link changed endpoint')
 need([...url.searchParams.keys()].every(key => ['page', 'per_page', 'cursor', 'ref'].includes(key)), 'Harvest page link contains an unexpected filter')
 return link
}

// parseApiJson has already validated the envelope. Slice its top-level collection
// elements before decimal lexemes are represented as strings for arithmetic.
function originalRows(body: string, kind: string) {
 const rows: string[] = []
 let depth = 0, collectionKey = false, inCollection = false, start = 0
 for (const match of body.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\]]/g)) {
  const token = match[0]
  if (token.startsWith('"')) {
   if (depth === 1) collectionKey = JSON.parse(token) === kind
  } else if (token === '{' || token === '[') {
   if (depth === 1 && collectionKey && token === '[') inCollection = true
   if (inCollection && depth === 2 && token === '{') start = match.index!
   depth++
  } else {
   depth--
   if (inCollection && depth === 2 && token === '}') rows.push(body.slice(start, match.index! + 1))
   if (inCollection && depth === 1) break
  }
 }
 return rows
}

function harvestPages(input: HarvestInput, namespace: string, bundle: SourceBundle, findings: Omission[]) {
 const files = input.files, m = input.manifest
 const groups = new Map<string, Map<number, string>>()
 need(!input.workbook && !input.archives?.length && Object.keys(files).length <= 128, 'Supply at most 128 Harvest JSON page files')
 for (const [file, body] of Object.entries(files)) {
  const match = /^([a-z_]+(?:\/[1-9]\d*\/payments)?)\.([1-9]\d*)\.json$/.exec(file)
  need(match && (collections.some(kind => kind === match[1]) || paymentEndpoint.test(match[1])), 'Unexpected Harvest API page filename')
  need(typeof body === 'string' && Buffer.byteLength(body) <= 2 * 1024 * 1024, 'Each Harvest response must be UTF-8 text at most 2 MiB')
  const endpoint = match[1], pages = groups.get(endpoint) ?? new Map()
  pages.set(Number(match[2]), file)
  groups.set(endpoint, pages)
 }
 const records = new Map<string, Captured[]>()
 const endpoints = [...collections, ...[...groups.keys()].filter(key => paymentEndpoint.test(key)).sort()]
 let recordCount = 0
 for (const endpoint of endpoints) {
  const pages = groups.get(endpoint) ?? new Map(), rows: Captured[] = []
  const invoiceId = paymentEndpoint.exec(endpoint)?.[1], kind = invoiceId ? 'invoice_payments' : endpoint
  const expected = m.counts?.[endpoint]
  const report = (reason: string) => findings.push({ kind, ...(invoiceId ? { sourceId: invoiceId } : {}), reason })
  if (!pages.size) report('Supply an original unfiltered Harvest response, including for an empty collection')
  let next: string | null = null
  const seenLinks = new Set<string>()
  for (let index = 1; index <= pages.size; index++) {
   const artifact = pages.get(index)
   need(artifact, 'Harvest response files must run consecutively from page 1')
   const body = files[artifact], bytes = Buffer.from(body), hash = sha256(bytes)
   bundle.artifacts.push({ name: artifact, sha256: hash, size: bytes.length, original: { status: 'available', base64: bytes.toString('base64') } })
   let page: Value
   try {
    page = parseApiJson(body, { artifact }, [], {
     namespace, url: 'https://api.harvestapp.com/v2/' + endpoint, paginationCursorPolicy: 'page-token-v1',
     preserveNumberLexeme: path => decimals.has(String(path.at(-1))), parsePage: () => ({ records: [] }),
    }).value as Value
   } catch (error) {
    if (error instanceof ReaderError) throw new Fault('Harvest response ' + artifact + ' refused: ' + error.code)
    throw error
   }
   need(object(page) && Array.isArray(page[kind]) && object(page.links) && Object.hasOwn(page.links, 'next'), 'Invalid Harvest response envelope: ' + artifact)
   for (const relation of ['first', 'last', 'previous']) {
    if (page.links[relation] != null) pageLink(page.links[relation], endpoint)
   }
   if (index === 1 && page.links.previous != null) report('First captured Harvest page has a previous link')
   const entries = page[kind] as unknown[]
   need((recordCount += entries.length) <= 1000, 'Harvest API package exceeds 1000 input rows')
   if (page.total_entries != null && page.total_entries !== expected) report('Harvest response total_entries disagrees with the independent count')
   if (page.total_pages != null && page.total_pages !== pages.size) report('Harvest response total_pages disagrees with the captured pages')
   if (page.page != null && page.page !== index) report('Harvest response page number is out of order')
   if (index > 1) {
    const request = pageLink(m.pageRequests?.[endpoint]?.[index - 2], endpoint)
    if (next !== request) report('Captured request does not match the previous response’s next link')
   }
   next = page.links.next === null ? null : pageLink(page.links.next, endpoint)
   if (next) {
    if (seenLinks.has(next)) report('Harvest pagination next link repeated')
    seenLinks.add(next)
   }
   const originals = originalRows(body, kind)
   need(originals.length === entries.length, 'Harvest response must contain object rows: ' + artifact)
   for (const [offset, raw] of entries.entries()) {
    need(object(raw), 'Harvest row must be an object: ' + artifact)
    const rowId = sourceId(raw.id, 'Harvest row ID')
    rows.push({ raw, original: originals[offset], sourceId: invoiceId ? invoiceId + ':' + rowId : rowId, artifact, hash, pointer: '/' + kind + '/' + offset, invoiceId })
   }
  }
  if (next !== null) report('The last captured Harvest page still has a next link')
  if (!Number.isSafeInteger(expected) || expected !== new Set(rows.map(r => r.sourceId)).size) report('Independent count differs from the number of distinct captured source IDs')
  const group = records.get(kind) ?? []
  records.set(kind, group.concat(rows))
 }
 const invoices = new Set(records.get('invoices')?.map(row => row.sourceId))
 for (const id of invoices) if (!groups.has('invoices/' + id + '/payments'))
  findings.push({ kind: 'invoice_payments', sourceId: id, reason: 'Supply its Harvest payments response even when it is empty' })
 for (const endpoint of endpoints.filter(key => paymentEndpoint.test(key))) {
  const id = paymentEndpoint.exec(endpoint)![1]
  if (!invoices.has(id)) findings.push({ kind: 'invoice_payments', sourceId: id, reason: 'Captured payment collection has no source invoice' })
 }
 for (const endpoint of Object.keys(m.counts ?? {})) if (!endpoints.includes(endpoint))
  findings.push({ kind: endpoint, reason: 'Manifest declares an uncaptured or unsupported collection' })
 return records
}

export function harvestApi(input: HarvestInput, expectedCurrency: string) {
 const m = input.manifest
 need(object(m) && m.administrator === true && m.coverage === 'all-records', 'Attest that a Harvest administrator captured the unfiltered API responses')
 const namespace = 'harvest:' + text(m.namespace, 'Stable Harvest account ID', 80), timezone = zone(m.timezone)
 const currency = text(m.currency, 'Harvest agency currency', 3)
 need(currency === expectedCurrency, 'Harvest agency currency must match Gauge for this import')
 const from = date(m.historyRange?.from), to = date(m.historyRange?.to)
 need(from <= to, 'Review the entire Harvest history range')
 const bundle: SourceBundle = { records: [], artifacts: [], diagnostics: [], paginationCursorPolicy: 'page-token-v1' }
 const findings: Omission[] = [], omissions: Omission[] = []
 const captured = harvestPages(input, namespace, bundle, findings)
 const mappings = new Map<string, { effects: TargetEffect[] }>()
 const counts: Record<string, Tally> = {}
 const timeControls: Record<string, HarvestTimeControl> = {}
 const financial: Record<string, { count: number; amountMinor: number; dueMinor: number; paidMinor: number }> = {}
 const data = (kind: string) => captured.get(kind) ?? []
 const index = (kind: string) => new Map(data(kind).map(row => [row.sourceId, row.raw]))
 const clients = index('clients'), people = index('users'), projects = index('projects'), tasks = index('tasks'), invoices = index('invoices')
 const billingCurrency = (project: Value) => currencyCode(project.currency ?? clients.get(ref(project, 'client'))?.currency ?? currency)
 const targetId = (kind: string, id: string) => 'hv_' + sha256(namespace + ':' + kind + ':' + id).slice(0, 32)
 const projectTasks = new Map<string, string>()
 for (const row of data('task_assignments')) {
  const key = ref(row.raw, 'project') + ':' + ref(row.raw, 'task')
  if (projectTasks.has(key) && projectTasks.get(key) !== row.sourceId)
   findings.push({ kind: 'task_assignments', sourceId: row.sourceId, reason: 'Multiple assignment IDs for the same project and task' })
  projectTasks.set(key, row.sourceId)
 }
 const activeMemberships = new Set<string>()
 const members = new Map<string, Captured[]>()
 const contacts = new Map<string, Captured[]>()
 for (const [kind, groups] of [['user_assignments', members], ['contacts', contacts]] as const)
  for (const row of data(kind)) {
   const parent = ref(row.raw, kind === 'contacts' ? 'client' : 'project')
   if (!groups.has(parent)) groups.set(parent, [])
   groups.get(parent)!.push(row)
  }


 const personZone = (p: Value) => {
  const label = text(p.timezone, 'Harvest user timezone')
  return zone(m.timezones?.[label] ?? harvestZones.get(label) ?? label)
 }
 const contact = ({ raw: r }: Captured) => ({
  role: r.invoice_recipient_status === 'none' ? 'project' : 'billing',
  name: fullName(r), email: r.email || null, phone: r.phone_office || r.phone_mobile || null,
 })
 const receipt = (kind: string, sourceId: string, reason: string) => omissions.push({ kind, sourceId, reason })
 for (const kind of [...collections, 'invoice_payments']) {
  const tally: Tally = counts[kind] = { input: data(kind).length, carried: 0, evidenceOnly: 0, notCarried: 0 }
  const seen = new Map<string, string>()
  for (const row of data(kind)) {
   const { raw: r, sourceId: id } = row, key = kind + ':' + id, hash = sha256(canonicalJson(r))
   bundle.records.push({ namespace, kind, sourceId: id, payload: r, payloadHash: hash, artifactHash: row.hash, location: { artifact: row.artifact, pointer: row.pointer } })
   const prior = seen.get(id)
   if (prior) {
    tally.notCarried++
    if (prior === hash) receipt(kind, id, 'Repeated source ID with identical values; carried once')
    else findings.push({ kind, sourceId: id, reason: 'Conflicting records share the same Harvest ID' })
    if (prior !== hash) bundle.records.pop()
    continue
   }
   seen.set(id, hash)
   const source = { namespace, externalId: id }
   let value: Value | undefined, why: string | undefined
   let nativeRelationship = false, historicalOnly = false
   try {
    if (dateField[kind]) {
     const day = date(r[dateField[kind]])
     need(day >= from && day <= to, 'Record is outside the reviewed Harvest history range')
    }
    if (kind === 'clients') {
     need(typeof r.is_active === 'boolean', 'Harvest client status is missing')
     value = { name: name(r), billingCurrency: currencyCode(r.currency ?? currency), contacts: [...new Map((contacts.get(id) ?? []).map(row => [row.sourceId, row])).values()].map(contact), source: { ...source, active: r.is_active } }
     if (r.address) receipt(kind, id, 'Unstructured billing address retained in the original; no postal fields inferred')
    }
    if (kind === 'users') {
     need(typeof r.is_active === 'boolean' && typeof r.is_contractor === 'boolean', 'Harvest user status is missing')
     value = { name: fullName(r), timezone: personZone(r), contractor: r.is_contractor, source: { ...source, active: r.is_active, emailHash: typeof r.email === 'string' ? sha256(r.email.trim().toLowerCase()) : null } }
     const fields = ['weekly_capacity', 'default_hourly_rate', 'cost_rate', 'roles', 'access_roles', 'has_access_to_all_future_projects', 'telephone'].filter(field => r[field] != null)
     if (fields.length) omissions.push({ kind, sourceId: id, fields, reason: 'These roster fields remain in the original. Native calendars, rate cards and access grants require review.' })
     if (r.is_active) receipt(kind, id, 'Sign-in and role need a separate owner-reviewed access transfer')
    }
    if (kind === 'projects') {
     const client = ref(r, 'client')
     need(clients.has(client), 'Source client is missing')
     const assignments = members.get(id) ?? []
     const managers = [...new Set(assignments.filter(a => a.raw.is_project_manager && a.raw.is_active).map(a => ref(a.raw, 'user')))]
     const lead = m.projectLeads?.[id] == null ? managers.length === 1 ? managers[0] : null : sourceId(m.projectLeads[id], 'Reviewed project lead')
     need(lead && people.has(lead), 'Review a responsible lead for this project')
     const memberIds = [...new Set(assignments.filter(a => a.raw.is_active).map(a => ref(a.raw, 'user')))].filter(user => people.get(user)?.is_active === true)
     need(typeof r.is_active === 'boolean' && typeof r.is_billable === 'boolean', 'Harvest project status is missing')
     value = { name: name(r), clientId: targetId('clients', client), leadId: targetId('people', lead), members: memberIds.map(user => targetId('people', user)),
      scope: r.notes ?? '', currency: billingCurrency(r), timezone, source: { ...source, active: r.is_active, code: r.code ?? null, startsOn: r.starts_on ?? null, endsOn: r.ends_on ?? null, billable: r.is_billable } }
     if (!r.is_active) receipt(kind, id, 'Source archive flag retained; new time is blocked on the archived engagement')
     if (r.budget != null || r.fee != null) receipt(kind, id, 'Source budget and fees retained in the original; native terms require approval')
    }
    if (kind === 'task_assignments') {
     const project = ref(r, 'project'), task = ref(r, 'task'), definition = tasks.get(task)
     need(projects.has(project) && definition, 'Source project or task definition is missing')
     need(typeof r.billable === 'boolean' && typeof r.is_active === 'boolean' && typeof definition.is_active === 'boolean', 'Source task billability or archive flag is missing')
     value = { name: name(definition), engagementId: targetId('engagements', project), status: 'todo', remainingSeconds: 0, billable: r.billable, source: { ...source, taskId: task, active: r.is_active && definition.is_active, billable: r.billable } }
     if (value.source.active === false) receipt(kind, id, 'Source archive flag retained; new time is blocked on the archived task')
    }
    if (kind === 'time_entries') {
     const user = ref(r, 'user'), project = ref(r, 'project'), task = ref(r, 'task'), client = ref(r, 'client')
     const definition = tasks.get(task), p = projects.get(project), person = people.get(user), assignment = projectTasks.get(project + ':' + task)
     const workDate = date(r.spent_date), rawSeconds = decimalHours(r.hours), billingSeconds = r.rounded_hours == null ? null : decimalHours(r.rounded_hours)
     need(typeof r.billable === 'boolean' && typeof r.is_billed === 'boolean' && typeof r.is_running === 'boolean', 'Source time flags are missing')
     const costMinor = r.cost_rate == null ? null : charge(rawSeconds, integer(minor(r.cost_rate), 'Source cost rate'))
     need(r.billable_rate != null || !r.billable, 'Source billable time lacks its historical rate')
     const billMinor = r.billable ? charge(billingSeconds ?? rawSeconds, integer(minor(r.billable_rate), 'Source billable rate')) : 0
     const invoiceId = r.invoice == null ? null : ref(r, 'invoice')
     need(!invoiceId || r.is_billed, 'Time linked to a source invoice cannot be marked unbilled')
     const sourceInvoice = invoiceId ? invoices.get(invoiceId) : null
     need(!sourceInvoice || ref(sourceInvoice, 'client') === client, 'Source time and invoice belong to different clients')
     need(clients.has(client) && p && ref(p, 'client') === client, 'Source time project or client is missing or inconsistent')
     const projectCurrency = billingCurrency(p)
     const evidence = { ...source, rawSeconds, billingSeconds, billMinor, costMinor, billed: r.is_billed, invoiceId,
      clockInstants: 'not-supplied', approved: r.approval_status == null ? (r.is_closed ?? null) : r.approval_status === 'approved', approvalStatus: r.approval_status ?? null, locked: r.is_locked ?? null, currency: projectCurrency, costCurrency: currency }
     addHarvestTimeControl(timeControls, [client, workDate.slice(0, 7), projectCurrency].join('/'), evidence, r.billable)
     if (r.is_billed && !sourceInvoice) receipt(kind, id, 'Original invoice is unavailable; source-billed time still cannot rebill')
     if (r.external_reference?.permalink) receipt(kind, id, 'External reference held in the original; Gauge did not fetch or recreate the linked item')
     if ((r.approval_status && r.approval_status !== 'unsubmitted') || r.is_locked) receipt(kind, id, 'Source approval and lock retained as evidence; native time is a draft')
     if (r.started_time || r.ended_time) receipt(kind, id, 'Source clock labels held in the original; native time uses the work date and exact duration')
     if (r.is_running || rawSeconds === 0 || !person || !definition || !assignment) {
      historicalOnly = true
      throw new Fault(r.is_running || rawSeconds === 0
       ? 'Running or zero-duration source time cannot become a stopped native time entry'
       : 'Source person, project, client or task assignment could not be joined')
     }
     value = { engagementId: targetId('engagements', project), personId: targetId('people', user), taskId: targetId('tasks', assignment!), service: name(definition!),
      notes: r.notes ?? '', billable: r.billable, start: null, end: null, durationSeconds: rawSeconds, workDate, timezone: personZone(person!), status: 'draft', currency: projectCurrency, source: evidence }
    }
    if (kind === 'tasks') receipt(kind, id, 'Global Harvest task template retained; Gauge tasks are scoped to imported project assignments')
    if (kind === 'contacts') {
     need(clients.has(ref(r, 'client')), 'Source contact client is missing')
     nativeRelationship = true
     receipt(kind, id, 'Additional phones, title and invoice recipient preference stay in the original; no client portal access is inferred')
    }
    if (kind === 'user_assignments') {
     const user = people.get(ref(r, 'user'))
     need(projects.has(ref(r, 'project')) && user, 'Source project or assigned person is missing')
     need(typeof r.is_active === 'boolean' && typeof r.is_project_manager === 'boolean', 'Source assignment status is missing')
     nativeRelationship = r.is_active && user.is_active === true
     if (nativeRelationship) {
      const membership = ref(r, 'project') + ':' + ref(r, 'user')
      need(!activeMemberships.has(membership), 'Multiple active assignment IDs refer to the same project membership')
      activeMemberships.add(membership)
     }
     if (!nativeRelationship) receipt(kind, id, 'Inactive assignment or archived person retained as evidence; no active project membership created')
    }
    if (['expenses', 'estimates', 'invoices', 'invoice_payments'].includes(kind)) {
     const invoice = row.invoiceId ? invoices.get(row.invoiceId) : undefined
     const clientId = kind === 'invoice_payments' ? invoice && ref(invoice, 'client') : ref(r, 'client')
     need(clientId && clients.has(clientId), 'Source financial client or invoice is missing')
     let financialCurrency: string
     if (kind === 'expenses') {
      const project = projects.get(ref(r, 'project'))
      need(project && ref(project, 'client') === clientId, 'Source expense project and client must match')
      financialCurrency = billingCurrency(project)
     } else {
      financialCurrency = currencyCode(invoice ? invoice.currency : r.currency)
     }
     need(r.currency == null || r.currency === financialCurrency, 'Source currency conflicts with its parent')
     const amount = minor(kind === 'expenses' ? r.total_cost : r.amount)
     const due = kind === 'invoices' ? minor(r.due_amount) : 0
     const paid = kind === 'invoices' ? amount - due : 0
     if (kind === 'invoices' && r.paid_amount != null) need(paid === minor(r.paid_amount), 'Harvest invoice amount, paid and due do not reconcile')
     const bucket = financial[[kind, clientId, r[dateField[kind]].slice(0, 7), financialCurrency].join('/')] ??= { count: 0, amountMinor: 0, dueMinor: 0, paidMinor: 0 }
     bucket.count++; bucket.amountMinor += amount; bucket.dueMinor += due; bucket.paidMinor += paid
     need(Object.values(bucket).every(Number.isSafeInteger), 'Harvest financial total exceeds exact integer range')
     receipt(kind, id, 'Historical financial record retained without creating a native transaction or approval')
     if (kind === 'expenses' && r.receipt) receipt(kind, id, 'Receipt metadata retained; no attachment bytes supplied or fetched')
    }
   } catch (error) {
    if (!(error instanceof Fault)) throw error
    why = error.message
   }
   if (why) {
    receipt(kind, id, why)
    tally.notCarried++
    if (!historicalOnly) findings.push({ kind, sourceId: id, reason: why })
   } else if (value || nativeRelationship) tally.carried++
   else tally.evidenceOnly++
   const disposition = why ? 'Retained source record; native mapping unavailable' : 'Retained Harvest source evidence'
   const effects: TargetEffect[] = value
    ? [{ targetKind: nativeKinds[kind], targetId: targetId(nativeKinds[kind], id), value }]
    : [{ targetKind: 'archives', targetId: targetId('archives', key), value: { name: 'Harvest ' + kind + ' ' + id,
     mediaType: 'application/json', base64: Buffer.from(row.original).toString('base64'), semantics: disposition, source } }]
   mappings.set(key, { effects })
  }
 }
 if (canonicalJson(m.timeControls ?? null) !== canonicalJson(timeControls))
  findings.push({ kind: 'time_entries', reason: 'Independent Harvest time controls do not reconcile' })
 if (canonicalJson(m.financialControls ?? null) !== canonicalJson(financial))
  findings.push({ kind: 'finance', reason: 'Independent Harvest financial controls do not reconcile' })
 for (const row of data('invoices')) {
  const ids = new Map(data('invoice_payments').filter(p => p.invoiceId === row.sourceId).map(p => [p.sourceId, p.raw]))
  try {
   const paid = [...ids.values()].reduce((sum, r) => sum + minor(r.amount), 0)
   if (paid !== minor(row.raw.amount) - minor(row.raw.due_amount)) findings.push({ kind: 'invoices', sourceId: row.sourceId, reason: 'Source payments do not reconcile to invoice paid amount' })
  } catch (error) {
   if (!(error instanceof Fault)) throw error
   findings.push({ kind: 'invoices', sourceId: row.sourceId, reason: error.message })
  }
 }
 omissions.push({ kind: 'coverage', reason: 'Deleted records absent from Harvest, rate versions, retainer balances, approval decisions and attachment bytes outside these endpoints are not counted as imported' })
 for (const [name, value] of [['manifest.json', m], ['harvest-receipt.json', { entityCounts: counts, findings, omissions, timeControls, financial }]] as const) {
  const bytes = Buffer.from(canonicalJson(value))
  bundle.artifacts.push({ name, size: bytes.length, sha256: sha256(bytes), original: { status: 'available', base64: bytes.toString('base64') } })
 }
 return { bundle, namespace, currency, currencyPolicy: 'source-project-currency', findings, omissions, timeControls, financial, entityCounts: counts,
  mapping: { version: 'gauge-harvest-1', map: (record: SourceRecord) => mappings.get(record.kind + ':' + record.sourceId)! } }
}
