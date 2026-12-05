import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { createPortability, readArchive } from '@runeditrun/rer/modules/portability'
import { createBuilder } from 'vite'
import { getPlatformProxy } from 'wrangler'
import { adapter } from '../scripts/installer/local.mjs'
import { portabilityPolicy as policy } from '../scripts/installer/portability-policy.mjs'
import { harness } from './gauge-harness.mjs'

const content = {
 name: 'Fieldwork Studio', currency: 'CAD', timeZone: 'America/Toronto', locale: 'en-CA',
 about: 'Design and development.', offers: [{ name: 'Website design', description: 'Prototypes and implementation.' }],
 email: 'projects@example.test', phone: '+1 (416) 555-0123 ext. 42', website: 'https://example.test/studio',
}
test('unsupported company currency is refused during setup preparation', async () => {
 const root = await mkdtemp(join(tmpdir(), 'gauge-company-prepare-'))
 try {
  await mkdir(join(root, 'src'))
  await writeFile(join(root, 'src/first-run.json'), JSON.stringify({ content: { ...content, currency: 'JPY' } }))
  await assert.rejects(
   () => adapter.hooks.prepare({ root, input: {}, store: { step: async () => {} } }),
   { code: 'invalid_invocation', message: /company\.currency.*supported.*CAD/ },
  )
 } finally {
  await rm(root, { recursive: true, force: true })
 }
})

let buildDirectory, source
before(async () => {
 buildDirectory = await mkdtemp(join(tmpdir(), 'gauge-company-build-'))
 const files = new Map([
  [resolve('src/first-run.json'), { ...JSON.parse(await readFile('src/first-run.json', 'utf8')), content }],
  [resolve('src/branding.json'), { name: content.name, primaryColor: '#174F84' }],
 ])
 const deployConfig = '.wrangler/deploy/config.json'
 const saved = await readFile(deployConfig).catch(error => { if (error.code !== 'ENOENT') throw error })
 try {
  const builder = await createBuilder({
   logLevel: 'error',
   build: { outDir: buildDirectory },
   plugins: [{ name: 'gauge-company-fixture', enforce: 'pre', load(id) {
    if (files.has(id)) return JSON.stringify(files.get(id))
   } }],
  })
  await builder.buildApp()
 } finally {
  // The isolated build must not change Wrangler's pointer to the regular test build.
  if (saved) await writeFile(deployConfig, saved)
  else await rm(deployConfig, { force: true })
 }
 source = await harness({ buildDirectory, finishSetup: false })
})

after(async () => {
 await source?.dispose()
 if (buildDirectory) await rm(buildDirectory, { recursive: true, force: true })
})

test('ordinary setup gives the owner a project kickoff template without creating an engagement', async () => {
 const ordinary = await harness({ mailOff: true })
 try {
  const { data } = await ordinary.state()
  assert.deepEqual(data.engagements, [])
  assert.deepEqual(data.deliveryTemplates.map(row => row.value.name), ['Project kickoff checklist'])
  const page = await ordinary.request('/app/engagements', ordinary.owner)
  assert.equal(page.status, 200)
  assert.match(await page.text(), /Project kickoff checklist · version 1/)
  assert.doesNotMatch(await (await ordinary.request('/')).text(), /Project kickoff checklist/)
  assert.equal(ordinary.providerRequests.length, 0)
 } finally {
  await ordinary.dispose()
 }
})

test('company setup opens the agency workspace and writes its settings once', async () => {
 const state = await source.state()
 assert.deepEqual(state.agency, { currency: 'CAD', timezone: 'America/Toronto' })
 assert.equal(state.data.engagements.length, 0)
 assert.deepEqual(state.data.deliveryTemplates, [])
 assert.equal((await source.request('/app', source.owner)).status, 200)
 assert.equal((await source.request('/setup', source.owner)).headers.get('location'), '/app')
 assert.equal((await source.request('/api/gauge/state')).status, 401)
 const publicPage = await source.request('/')
 assert.equal(publicPage.status, 200)
 assert.match(await publicPage.text(), /<h1>Fieldwork Studio<\/h1>[\s\S]*Website design/)
 const audit = await source.db.prepare("SELECT action FROM g_audit WHERE action='company:first-run'").all()
 assert.deepEqual(audit.results, [{ action: 'company:first-run' }])

 const form = new FormData()
 form.set('action', 'save:clients')
 form.set('key', crypto.randomUUID())
 form.set('name', 'Northbank Design')
 form.set('billingCurrency', 'CAD')
 const submit = url => source.request(url, source.owner, {
  method: 'POST', headers: { origin: source.origin }, body: form,
 })
 const refused = await submit('https://wrong.example.test/app/action')
 assert.equal(refused.status, 403)
 assert.deepEqual(await refused.json(), { error: 'invalid_host' })
 const saved = await submit('/app/action')
 assert.equal(saved.status, 303, await saved.text())
 assert.equal(saved.headers.get('location'), '/app/engagements?saved=1')
 assert.deepEqual((await source.state()).data.clients.map(row => row.value.name), ['Northbank Design'])
})

test('the public telephone link preserves the extension without changing the number', async () => {
 const body = await (await source.request('/')).text()
 assert.match(body, /href="tel:\+14165550123;ext=42"/)
})

test('the company name and services survive archive restore onto an unbranded build', async () => {
 const { exports } = await createPortability({ db: source.db, policy })
 const exportId = await exports.create()
 while ((await exports.advance(exportId, { maxParts: 16 })).phase === 'building') {}
 const records = []
 for await (const record of readArchive(await exports.download(exportId))) records.push(record)
 await exports.abort(exportId)
 const manifest = records[0]
 assert(manifest.tables.some(table => table.name === 'g_company_page' && table.count === 1))
 assert(!manifest.tables.some(table => table.name === 'rer_first_run'))
 const directory = await mkdtemp(join(tmpdir(), 'gauge-company-restore-'))
 let proxy, copy
 try {
  execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', directory, '--config', 'wrangler.jsonc'], {
   stdio: 'pipe', maxBuffer: 8 * 1024 * 1024, env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
  })
  proxy = await getPlatformProxy({ configPath: resolve('wrangler.jsonc'), persist: { path: join(directory, 'v3') }, remoteBindings: false })
  const { imports } = await createPortability({ db: proxy.env.DB, policy })
  const importId = await imports.create(manifest)
  for (const part of records.filter(record => record.kind === 'part')) await imports.uploadPart(importId, part.index, part)
  const { contentHash, archiveHash } = records.at(-1)
  await imports.finalize(importId, { contentHash, archiveHash })
  await proxy.dispose()
  proxy = undefined

  copy = await harness({ persistenceDirectory: directory })
  const page = await copy.request('/')
  assert.equal(page.status, 200)
  assert.match(await page.text(), /<h1>Fieldwork Studio<\/h1>[\s\S]*Website design/)
  assert.deepEqual((await copy.state()).agency, { currency: 'CAD', timezone: 'America/Toronto' })
  assert.equal((await copy.request('/setup', copy.owner)).headers.get('location'), '/app')
 } finally {
  await copy?.dispose()
  await proxy?.dispose()
  await rm(directory, { recursive: true, force: true })
 }
})
