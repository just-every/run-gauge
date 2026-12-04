import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { freePort } from './gauge-cli-journey.mjs'

const ownerEmail = 'studio-owner@example.test'
const clientEmail = 'studio-customer@example.test'
const secret = () => randomBytes(32).toString('base64url')
const devKey = secret()

async function runDev(root, persist, on, run, extra = {}) {
 const port = await freePort()
 const origin = `http://127.0.0.1:${port}`
 const setupToken = secret()
 const vars = {
  AUTH_LOCAL: 'true', AUTH_ORIGIN: origin, OWNER_EMAIL: ownerEmail,
  SESSION_SECRET: secret(), SETUP_TOKEN: setupToken, MAIL_FROM: 'auth@localhost.test',
  MAIL_PROVIDER: 'development', RER_GAUGE_LOCAL_INBOX: on ? '1' : '0',
 }
 await writeFile(join(root, '.dev.vars'), Object.entries(vars).map(([k,v]) => `${k}=${v}\n`).join(''), { mode: 0o600 })
 const server = spawn(process.execPath, ['node_modules/@runeditrun/rer/onboarding/development-runtime.mjs',
  'dev', '--host', '127.0.0.1', '--port', String(port)], {
  cwd: root, env: { ...process.env, RER_STATE_DIR: persist, RER_DEV_ORIGIN: origin, RER_DEV_KEY: devKey, RER_DEV_IDENTITY: 'on', RER_DEMO: '0', X_LOCAL_EXPLORER: 'false', ...extra },
  stdio: 'ignore',
 })
 const exited = new Promise(resolve => server.once('exit', resolve))
 const request = (path, options = {}) => fetch(origin + path, { redirect: 'manual', signal: AbortSignal.timeout(10000), ...options })
 const post = (path, input, cookie = '') => request(path, {
  method: 'POST', headers: { origin, 'content-type': 'application/json', 'cf-connecting-ip': '127.0.0.1', ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(input),
 })
 try {
  let lastStatus
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline && server.exitCode === null && server.signalCode === null) {
   try {
    const health = await request('/health', { signal: AbortSignal.timeout(1000) })
    lastStatus = health.status
    await health.body?.cancel()
    if (lastStatus === 200) break
   } catch {}
   await delay(250)
  }
  assert.equal(lastStatus, 200, `local health, child exit ${server.exitCode ?? server.signalCode ?? 'running'}`)
  await run({ origin, request, post, setupToken })
 } finally {
  server.kill('SIGTERM')
  await exited
 }
}

test('opt-in local mail keeps native confirmation inside the checkout', async t => {
 const root = await mkdtemp(join(tmpdir(), 'gauge-inbox-'))
 const persist = join(root, 'state')
 const headers = { 'x-rer-dev-key': devKey }
 try {
  await Promise.all(['src', 'public', 'migrations', 'scripts', 'vite.config.ts', 'tsconfig.json',
   'wrangler.jsonc', 'package.json', 'deploy-site.json', 'agent-surface.json'].map(path => cp(path, join(root, path), { recursive: true })))
  await mkdir(join(root, 'node_modules'))
  await Promise.all((await readdir('node_modules')).filter(name => !name.startsWith('.vite') && name !== '.mf')
   .map(name => symlink(resolve('node_modules', name), join(root, 'node_modules', name))))
  execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'migrations', 'apply',
   'DB', '--local', '--persist-to', persist], { cwd: root, stdio: 'pipe', maxBuffer: 8 * 1024 * 1024,
   env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } })
  const demoState = join(root, 'demo-state')
  await cp(persist, demoState, { recursive: true })
  await t.test('native owner and client, route access, and storage', async native => {
   await runDev(root, persist, true, async ({ request, post, origin, setupToken }) => {
    const cookieOf = response => response.headers.getSetCookie().map(v => v.split(';')[0]).join('; ')
    const bootstrap = await post('/auth/bootstrap', { token: setupToken, displayName: 'Studio Owner' })
    assert.equal(bootstrap.status, 303)
    const setup = await request('/setup', {
     method: 'POST', headers: { origin, cookie: cookieOf(bootstrap), 'content-type': 'application/x-www-form-urlencoded' },
     body: new URLSearchParams({ confirm: 'yes', currency: 'USD', timezone: 'America/New_York' }),
    })
    assert.equal(setup.status, 303)
    assert.equal((await post('/auth/magic-link', { email: ownerEmail })).status, 202)
    assert.equal((await request('/__dev/mail')).status, 404)
    assert.equal((await request('/__dev/mail', { headers: { 'x-rer-dev-key': secret() } })).status, 404)
    const gate = await post('/__dev/key', { key: devKey })
    assert.equal(gate.status, 204)
    assert.equal((await request('/__dev/mail', { headers: { cookie: cookieOf(gate) } })).status, 404)
    assert.equal((await request('/__dev/mail', { headers, method: 'POST' })).status, 404)
    const capture = async email => {
     const response = await request('/__dev/mail', { headers })
     assert.equal(response.status, 200)
     assert.equal(response.headers.get('cache-control'), 'no-store')
     const { message } = (await response.json()).find(item => item.message.to.includes(email)) ?? {}
     assert(message, 'captured mail is addressed to the intended recipient')
     const link = new URL(message.text.match(/https?:\/\/\S+\/auth\/confirm\?token=\S+/)[0])
     assert.equal(link.origin, origin)
     return link.searchParams.get('token')
    }
    const ownerToken = await capture(ownerEmail)
    await native.test('no plaintext bearer link is stored in local D1', async () => {
     const dbDir = join(persist, 'v3', 'd1', 'miniflare-D1DatabaseObject')
     const files = (await readdir(dbDir)).filter(file => file.endsWith('.sqlite') && file !== 'metadata.sqlite')
     assert.equal(files.length, 1)
     const db = new DatabaseSync(join(dbDir, files[0]), { readOnly: true })
     try {
      const rows = db.prepare('SELECT message FROM rer_mail_development_outbox').all()
      assert.equal(rows.length, 1)
      assert(!rows.some(row => row.message.includes(ownerToken)), 'mail storage must not hold the raw sign-in token')
     } finally { db.close() }
    })
    const confirmed = await post('/auth/confirm', { token: ownerToken })
    assert.equal(confirmed.status, 303)
    assert.equal((await post('/auth/confirm', { token: ownerToken })).status, 400)
    const ownerCookie = cookieOf(confirmed)
    const owner = await (await request('/auth/session', { headers: { cookie: ownerCookie } })).json()
    assert.equal(owner.operator.email, ownerEmail)
    assert.equal(owner.kind, 'native')
    assert.equal((await post('/auth/invite', { email: clientEmail, displayName: 'Studio Customer', role: 'member' }, ownerCookie)).status, 202)
    const customer = await post('/auth/confirm', { token: await capture(clientEmail) })
    assert.equal(customer.status, 303)
    const customerCookie = cookieOf(customer)
    const session = await (await request('/auth/session', { headers: { cookie: customerCookie } })).json()
    assert.equal(session.operator.email, clientEmail)
    assert.equal(session.kind, 'native')
    assert.equal((await request('/__dev/mail', { headers: { cookie: customerCookie } })).status, 404)
    const command = async (action, input, cookie, status = 200) => {
     const response = await post('/api/gauge/command', { action, key: randomUUID(), ...input }, cookie)
     assert.equal(response.status, status, action)
     return response.json()
    }
    const person = await command('save:people', { name: 'Studio Lead', timezone: 'America/New_York' }, ownerCookie)
    const project = async name => {
     const client = await command('save:clients', { name }, ownerCookie)
     return command('save:engagements', { name, clientId: client.id, leadId: person.id, members: [person.id], scope: 'Delivery scope', timezone: 'America/New_York' }, ownerCookie)
    }
    const own = await project('Customer Project')
    const other = await project('Private Project')
    const invite = { engagementId: own.id, contact: clientEmail, reason: 'Customer review', days: 7 }
    await command('client:invite-project', invite, customerCookie, 403)
    await command('client:invite-project', invite, ownerCookie)
    assert.equal((await request(`/api/gauge/client-projects/${own.id}`, { headers: { cookie: customerCookie } })).status, 200)
    assert.equal((await request(`/api/gauge/client-projects/${other.id}`, { headers: { cookie: customerCookie } })).status, 403)
   })
  })
  await t.test('the opt-in flag is required', () => runDev(root, persist, false, async ({ request }) => {
   assert.equal((await request('/__dev/mail', { headers })).status, 404)
  }))
  await t.test('demo mode cannot open the inbox', () => runDev(root, demoState, true, async ({ request }) => {
   assert.equal((await request('/__dev/mail', { headers })).status, 404)
  }, { RER_DEMO: '1', RER_DEMO_EXPIRES: new Date(Date.now() + 600_000).toISOString() }))
 } finally {
  await rm(root, { recursive: true, force: true })
 }
})
