import { operatorAuth, type Bindings } from '../auth.server'
import { invitedProjectActor } from './client-portal'
import { statusProjection, statusReplies, statusReport, statusReportPath } from './client-status-reports'
import { command } from './commands'
import { Fault, need } from './model'
import { fence, get } from './store'
import { clientDeliveryPage } from './ui-client-delivery'
import { clientStatusDetail } from './ui-client-status'
import { escape as e } from './ui-forms'

const headers = {'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'}
const route = /^\/(app|api\/gauge)\/client-projects\/([^/%]+)\/status-reports\/([^/%]+)$/

async function replyInput(request: Request) {
 const reader = request.body?.getReader(), chunks: Uint8Array[] = []
 let size = 0
 if (reader) for (;;) {
  const {done, value} = await reader.read()
  if (done) break
  size += value.length
  if (size > 16 * 1024) {
   await reader.cancel()
   need(false, 'Response is too large', 413)
  }
  chunks.push(value)
 }
 const bytes = new Uint8Array(size)
 let offset = 0
 for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
 const parsed = new Request(request.url, {method:'POST', headers:request.headers, body:bytes})
 try {
  const input = request.headers.get('content-type')?.includes('application/json')
   ? await parsed.json() : Object.fromEntries(await parsed.formData())
  need(input && typeof input === 'object' && !Array.isArray(input), 'Enter a report response')
  return input as Record<string, unknown>
 } catch {
  throw new Fault('Enter a valid report response')
 }
}

export async function clientStatusResponse(request: Request, env: Bindings) {
 const url = new URL(request.url)
 const html = url.pathname.startsWith('/app/')
 try {
  const match = url.pathname.match(route)
  need(match, 'Status report not found', 404)
  need(url.origin === env.AUTH_ORIGIN && (!request.headers.has('host') || request.headers.get('host') === url.host), 'Invalid host', 403)
  need(['GET','POST'].includes(request.method), 'Use GET or POST', 405)
  const session = await operatorAuth(env).getSession(request)
  if (!session && html && request.method === 'GET') {
   return new Response(null, {status:303, headers:{...headers, location:'/signin?returnTo='+encodeURIComponent(url.pathname)}})
  }
  need(session?.kind === 'native', 'Sign in with your invited email', 401)
  const {a, grant} = await invitedProjectActor(env, session, match[2])
  const project = await get(env, 'engagements', match[2])
  need(project.value.clientId === grant.client_id, 'Project access changed', 403)
  const report = await statusReport(env, project, match[3])
  if (request.method === 'POST') {
   need(request.headers.get('origin') === env.AUTH_ORIGIN && request.headers.get('sec-fetch-site') !== 'cross-site', 'Invalid origin', 403)
   const {key = null, revision = null, outcome = null, milestoneId = null, message = null} = await replyInput(request)
   const result = await command(env, a, 'client:reply-status', {key, revision, outcome, milestoneId, message, engagementId:project.id, id:report.id})
   if (!html) return Response.json(result, {headers})
   return new Response(null, {status:303, headers:{...headers, location:statusReportPath(project.id, report.id)+'?saved=1'}})
  }

  const sponsor = grant.client_role === 'sponsor'
  const document = statusProjection(report, sponsor && !!grant.share_burn, sponsor && !!grant.share_value)
  const replies = await statusReplies(env, report.id, session.operator.id)
  await fence(env, a)
  return html
   ? clientDeliveryPage(clientStatusDetail(project, document, replies, project.value.timezone, url.searchParams.get('saved') === '1'), 200, 'Weekly status report')
   : Response.json({...document, replies}, {headers})
 } catch (error) {
  const status = error instanceof Fault ? error.status : 409
  const message = error instanceof Fault ? error.message : 'Status report changed; reopen it and try again'
  return html
   ? clientDeliveryPage(`<section class="g-card" role="alert"><h2>Status report unavailable</h2><p>${e(message)}</p><p><a href="${e(url.pathname)}">Reopen this report</a></p></section>`, status, 'Weekly status report')
   : Response.json({error:message}, {status, headers})
 }
}
