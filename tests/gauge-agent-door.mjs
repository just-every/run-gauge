import assert from 'node:assert/strict'
import { randomUUID, webcrypto } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { harness } from './gauge-harness.mjs'
import { accessToken, autonomousPolicy, policyEnvelope, seconds, signJws } from '../src/modules/agent-door/conformance/crypto.mjs'

const surface = JSON.parse(await readFile(new URL('../agent-surface.json', import.meta.url), 'utf8'))
const issuer = 'https://gauge-test-business.invalid'
const kid = 'gauge-test-signing'
const installationId = 'gauge-test-installation'
const business = 'gauge-test-business'
const person = { sub: 'gauge-test-owner', email: 'owner@example.test' }

test('MCP challenges unsigned callers and lists only the declared Gauge tools under Business consent', async () => {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const keys = { [kid]: await webcrypto.subtle.exportKey('jwk', pair.publicKey) }
  const h = await harness({ extraBindings: origin => ({
    RER_OWNER_CLAIM_ISSUER: issuer,
    RER_OWNER_CLAIM_APP_ORIGIN: origin,
    RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(keys),
    RER_BUSINESS_TRUST: JSON.stringify({ v: 1, issuer, audience: origin, subject: installationId, email: person.email, keys }),
  }) })
  try {
    const { origin } = h
    const rpc = (method, token, params = {}) => h.request('/mcp', '', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
    const unsigned = await rpc('tools/list')
    assert.equal(unsigned.status, 401)
    assert.match(unsigned.headers.get('www-authenticate'), /^Bearer /)
    assert.ok(unsigned.headers.get('www-authenticate').includes('resource_metadata="' + origin + '/.well-known/oauth-protected-resource'))
    const metadata = await (await h.request('/.well-known/oauth-protected-resource/mcp')).json()
    assert.equal(metadata.resource, origin + '/mcp')
    assert.deepEqual(metadata.authorization_servers, [issuer])
    assert.deepEqual(metadata.scopes_supported, surface.tools.map(tool => tool.scope).sort())

    const iat = seconds()
    const signer = { privateKey: pair.privateKey, kid, issuer, installationId }
    const consent = randomUUID()
    const context = { signer, origin, person, surface, business, consent, agentId: 'gauge-test-agent', seq: 0, revision: 0 }
    const token = await accessToken(context)
    assert.equal((await rpc('tools/list', token)).status, 401, 'Business consent requires a paired installation')
    const settings = await signJws(pair.privateKey, kid, 'rer-business-settings+jwt', {
      v: 1, iss: issuer, aud: origin, sub: installationId, business, email: person.email, owner_id: person.sub,
      jti: randomUUID(), iat, exp: iat + 300, rev: 1, values: {}, logo: null, team: null,
    })
    assert.equal((await h.post('/api/rer/business-settings', { settings })).status, 200)
    const adopt = async options => {
      const { policy } = await policyEnvelope(context, autonomousPolicy(), options)
      assert.equal((await h.post('/api/rer/agent-policy', { policy })).status, 200)
    }
    await adopt()
    const listing = await rpc('tools/list', token)
    assert.equal(listing.status, 200)
    assert.deepEqual((await listing.json()).result.tools.map(tool => tool.name).sort(), surface.tools.map(tool => tool.name).sort())

    const summary = async () => (await (await rpc('tools/call', token, {
      name: 'gauge.engagements.summary', arguments: {},
    })).json()).result.structuredContent
    assert.deepEqual(await summary(), { client: 0, internal: 0 })
    const lead = await h.cmd('save:people', { name: 'Test lead', timezone: 'Australia/Brisbane' })
    const client = await h.cmd('save:clients', { name: 'Test client' })
    await h.cmd('save:engagements', { name: 'Test project', clientId: client.id, leadId: lead.id, members: [lead.id], scope: 'Test scope', timezone: 'Australia/Brisbane' })
    await h.cmd('save:engagements', { type: 'internal', internalCategory: 'training', name: 'Test training', leadId: lead.id, members: [lead.id], scope: 'Internal scope', timezone: 'Australia/Brisbane' })
    assert.deepEqual(await summary(), { client: 1, internal: 1 })
    const workspace = await rpc('tools/call', token, { name: 'gauge.workspace.get', arguments: {} })
    assert.deepEqual((await workspace.json()).result.structuredContent, { name: 'Gauge', currency: 'AUD', timezone: 'Australia/Brisbane' })

    const insufficient = await accessToken(context, { scope: 'workspace:read' })
    assert.equal((await rpc('tools/call', insufficient, { name: 'gauge.engagements.summary', arguments: {} })).status, 403)
    const impostor = await accessToken(context, { sub: 'unmapped-subject' })
    assert.equal((await rpc('tools/list', impostor)).status, 401)
    await adopt({ seq: 2, revision: 1, revoked: { agents: [], consents: [consent] } })
    assert.equal((await rpc('tools/list', token)).status, 401, 'Revocation takes effect on the next call')
  } finally {
    await h.dispose()
  }
})
