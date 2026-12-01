import { randomUUID } from 'node:crypto'

const api = '/api/gauge/v1'
const idleSeconds = 5 * 60

export function companyOrigin(value) {
 const url = new URL(value)
 const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
 if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
     url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
  throw new Error('Enter the Gauge company origin, using HTTPS or a local loopback address.')
 }
 return url.origin
}

class Unavailable extends Error {}

export class DesktopTimer {
 constructor({ state = {}, save, fetch = globalThis.fetch, now = Date.now }) {
  this.state = state
  this.save = save
  this.fetch = fetch
  this.now = now
  this.offset = state.offset ?? 0
 }

 update(values) {
  const next = { ...this.state, ...values }
  this.save(next)
  this.state = next
 }

 async request(path, input, connection = this.state.connection) {
  if (!connection) throw new Error('Connect to Gauge first.')
  let response
  try {
   response = await this.fetch(connection.origin + api + path, {
    method: input ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${connection.token}`, 'content-type': 'application/json' },
    body: input ? JSON.stringify(input) : undefined,
    credentials: 'omit',
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
   })
  } catch {
   throw new Unavailable('Gauge is unreachable. Check your connection.')
  }
  if (response.status >= 500 || response.status === 429) {
   throw new Unavailable('Gauge is temporarily unavailable. Try again shortly.')
  }
  if (response.status === 401 || response.status === 403) {
   throw new Error('Gauge refused access. Check the project assignment and desktop credential with your owner.')
  }
  if (response.status >= 300 && response.status < 400) throw new Error('Use the final Gauge company address.')
  if (response.status === 409) throw new Error('Gauge found a conflicting timer or a changed revision. Review Time in Gauge.')
  if (!response.ok) throw new Error('Gauge refused this timer request. Check the selected task or stop time.')
  try {
   return await response.json()
  } catch {
   throw new Unavailable('Gauge returned an unreadable response. Check the connection before retrying.')
  }
 }

 async connect(origin, token) {
  if (this.state.pending) throw new Error('Resolve the queued stop before changing the connection.')
  if (typeof token !== 'string' || !/^gauge_app_\S{1,280}$/.test(token.trim())) {
   throw new Error('Paste the desktop app credential from Gauge Access.')
  }
  const connection = { origin: companyOrigin(origin), token: token.trim() }
  const sent = this.now()
  const status = await this.request('/timer', undefined, connection)
  this.acceptStatus(status, sent, { connection, idle: null, shortcuts: [] })
 }

 acceptStatus({ timer, serverNow }, sent, changes = {}) {
  // The server owns the timer start and clock. Use the latest response to
  // translate local stop and idle observations into the same clock.
  if (!Number.isSafeInteger(serverNow) || (timer !== null && !Number.isSafeInteger(timer?.start))) {
   throw new Error('This address does not provide a Gauge desktop timer.')
  }
  this.offset = serverNow - Math.round((sent + this.now()) / 2)
  const sameRevision = timer?.id === this.state.timer?.id && timer?.revision === this.state.timer?.revision
  this.update({ timer, idle: sameRevision ? this.state.idle : null, offset: this.offset, ...changes })
 }

 async sync({ retry = false } = {}) {
  if (!this.state.connection) return
  if (this.state.pending && (retry || !this.state.pending.error)) await this.sendStop()
  const sent = this.now()
  const status = await this.request('/timer')
  this.acceptStatus(status, sent)
 }

 async list(path, field) {
  const rows = []
  let cursor
  do {
   const args = new URLSearchParams({ limit: '100' })
   if (cursor) args.set('cursor', cursor)
   const response = await this.request(path + '?' + args)
   rows.push(...response[field])
   cursor = response.nextCursor
  } while (cursor)
  return rows
 }

 async projects() {
  const rows = await this.list('/projects', 'projects')
  return rows.map(({id,value}) => ({id,name:value.name,timezone:value.timezone,billable:value.type !== 'internal'}))
 }

 async tasks(project) {
  const rows = await this.list(`/projects/${encodeURIComponent(project)}/tasks`, 'tasks')
  return rows.map(({id,value}) => ({id,name:value.name,billable:value.billable !== false}))
 }

 async start(selection) {
  if (this.state.timer || this.state.pending) throw new Error('Resolve the current timer before starting another.')
  const { engagementId, taskId, timezone, service, billable } = selection
  await this.request('/timer', { action: 'timer:start', key: randomUUID(), engagementId, taskId, timezone, service, billable })
  await this.sync()
 }

 serverNow() {
  return this.now() + this.offset
 }

 detectIdle(seconds) {
  const { timer, idle, pending } = this.state
  if (!timer || idle || pending || seconds < idleSeconds) return false
  const since = this.serverNow() - seconds * 1000
  if (since <= timer.start) return false
  this.update({ idle: { since } })
  return true
 }

 async stop({ id, revision, end, decision }) {
  const timer = this.state.timer
  if (!timer || timer.id !== id || timer.revision !== revision) throw new Error('The timer changed. Review it before stopping.')
  if (this.state.pending) throw new Error('A stop is already queued for this timer.')
  if (!Number.isSafeInteger(end) || end - timer.start < 500 || end > this.serverNow() + 1000) {
   throw new Error('Choose an end after the timer start and no later than now.')
  }
  const input = { action: 'timer:stop', key: randomUUID(), id, revision, end, confirmed: true, decision }
  this.update({ pending: { input } })
  await this.sendStop()
 }

 async sendStop() {
  const pending = this.state.pending
  try {
   const reply = await this.request('/timer', pending.input)
   if (reply?.saved !== true || reply.id !== pending.input.id ||
       typeof reply.revision !== 'string' || !reply.revision || reply.revision === pending.input.revision) {
    throw new Unavailable('Gauge did not confirm the stop. It will be retried.')
   }
  } catch (error) {
   if (error instanceof Unavailable) return
   this.update({ pending: { ...pending, error: error.message } })
   return
  }
  this.update({ pending: null, timer: null, idle: null })
 }

 dismissStop() {
  this.update({ pending: null })
 }

 saveShortcut(selection) {
  const shortcuts = (this.state.shortcuts ?? []).filter(s => s.engagementId !== selection.engagementId || s.taskId !== selection.taskId)
  this.update({ shortcuts: [{ ...selection, id: randomUUID() }, ...shortcuts].slice(0, 12) })
 }

 removeShortcut(id) {
  this.update({ shortcuts: (this.state.shortcuts ?? []).filter(s => s.id !== id) })
 }

 view() {
  const { connection, timer, pending, idle, shortcuts = [] } = this.state
  return { origin: connection?.origin, timer, queued: pending && { end: pending.input.end, error: pending.error }, idle, shortcuts, offset: this.offset }
 }
}
