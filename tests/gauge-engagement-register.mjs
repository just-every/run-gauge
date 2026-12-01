import assert from 'node:assert/strict'
import { harness } from './gauge-harness.mjs'

const h = await harness()
try {
 const { cmd, owner, request } = h
 const field = await cmd('field:define', {
  scope: 'engagements', name: 'File reference', type: 'text', visibility: 'finance-only', reason: 'Office register',
 })
 const category = await cmd('field:define', {
  scope: 'engagements', name: 'Work type', type: 'single-select', visibility: 'everyone', reason: 'Classify work',
  options: [{ id: 'review', name: 'Policy & review' }],
 })
 const { id: clientId } = await cmd('save:clients', { name: 'Test client' })
 const { id: leadId } = await cmd('save:people', { name: 'Test operator', timezone: 'America/Toronto' })
 const staff = await h.invite('register-worker')
 await cmd('grant', { operatorId: staff.id, personId: leadId, role: 'staff', enabled: true })

 const body = new FormData()
 for (const [key, value] of Object.entries({
  action: 'save:engagements', key: crypto.randomUUID(), name: 'Security policy',
  clientId, leadId, members: leadId, scope: 'Review the existing policy', timezone: 'America/Toronto',
  ['custom:' + field.id]: '=FILE-0042', ['custom-type:' + field.id]: 'text',
  ['custom:' + category.id]: 'review', ['custom-type:' + category.id]: 'single-select',
 })) body.set(key, value)
 const create = await request('/app/action', owner, { method: 'POST', headers: { origin: h.origin }, body })
 assert.equal(create.status, 303, await create.text())
 await cmd('save:engagements', {
  name: 'Unrelated work', clientId, leadId, members: [leadId], scope: 'Other work', timezone: 'America/Toronto',
 })

 async function register(query, cookie = owner) {
  const response = await request('/app/engagements?' + new URLSearchParams({ engagementSearch: query }), cookie)
  assert.equal(response.status, 200)
  const page = await response.text()
  const start = page.indexOf('id="engagement-register"')
  assert.notEqual(start, -1)
  return page.slice(start, page.indexOf('</section></section>', start))
 }

 const ownerPage = await register('file-0042')
 assert.match(ownerPage, /File reference/)
 assert.match(ownerPage, /=FILE-0042/)
 assert.match(ownerPage, /Policy &amp; review/)
 assert.match(ownerPage, /Security policy/)
 assert.doesNotMatch(ownerPage, /Unrelated work/)

 const publicMatch = await register('policy & review', staff.cookie)
 assert.match(publicMatch, /Security policy/)
 assert.doesNotMatch(publicMatch, /FILE-0042|File reference|Download engagements CSV/)
 assert.match(await register('file-0042', staff.cookie), /No matching engagements/)

 const path = '/api/gauge/engagements.csv?q=file-0042'
 const download = await request(path, owner)
 assert.equal(download.status, 200)
 assert.match(download.headers.get('content-disposition'), /gauge-engagements\.csv/)
 assert.match(download.headers.get('cache-control'), /no-store/)
 const data = await download.text()
 assert.match(data, /"File reference","Work type"|"Work type","File reference"/)
 assert.match(data, /"'=FILE-0042"/)
 assert.match(data, /"Policy & review"/)
 assert.doesNotMatch(data, /Unrelated work/)
 assert.equal((await request(path, staff.cookie)).status, 403)
 assert.equal((await request(path)).status, 401)

 const empty = await request('/api/gauge/engagements.csv?q=missing', owner)
 assert.equal((await empty.text()).trim().split('\r\n').length, 1)
 console.log('PASS engagement register creation, list, search, field visibility and finance CSV')
} finally {
 await h.dispose()
}
