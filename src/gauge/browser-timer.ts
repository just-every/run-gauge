import type { Bindings } from '../auth.server'
import { issueLink } from '../../extensions/browser-timer/issue.mjs'
import { decode, need, text, type RecordRow } from './model'
import { access, all, fence, type Actor } from './store'

export const browserTimerScope = 'timer:start'
export const browserTimerDownload = '/api/gauge/browser-timer.zip'

export function permittedIssueHosts(input: unknown) {
 const hosts = typeof input === 'string' ? input.split(/[\s,]+/).filter(Boolean) : input
 need(Array.isArray(hosts) && hosts.length > 0 && hosts.length <= 20, 'Choose 1 to 20 exact HTTPS issue hosts')
 return [...new Set(hosts.map(value => {
  const host = text(value, 'Issue host', 253).toLowerCase()
  need(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host), 'Use an exact issue hostname, such as team.atlassian.net')
  return host
 }))].sort()
}

export function permittedIssue(value: unknown, hosts: string[]) {
 const issue = issueLink(value)
 need(issue && hosts.includes(issue.host), 'Open an issue on a site permitted by this browser timer credential', 403)
 return issue.url
}

export async function browserTimerTask(env: Bindings, projectId: string, taskId: string) {
 const row = await env.DB.prepare('SELECT id, revision, data FROM g_tasks WHERE engagement_id=? AND id=?')
  .bind(projectId,taskId).first<RecordRow>()
 need(row,'Task not found on this project',404)
 return decode(row)
}

export async function browserTimerOptions(env: Bindings, a: Actor, issueUrl: unknown, input: Record<string, unknown>) {
 const issue = permittedIssue(issueUrl, a.appKey!.issueHosts)
 const option = ({id, revision, value}: Awaited<ReturnType<typeof access>>) => ({id, revision, name:String(value.name)})
 const projectId = input.engagementId
 if (projectId !== undefined) {
  const project = await access(env,a,text(projectId,'Project'))
  const tasks = (await env.DB.prepare("SELECT id,revision,json_extract(data,'$.name') AS name FROM g_tasks WHERE engagement_id=? ORDER BY name,id")
   .bind(project.id).all<{id:string;revision:string;name:string}>()).results
  // Refuse a concurrent reassignment before returning the task names.
  await access(env,a,project.id)
  await fence(env,a)
  return {issue, project:option(project), tasks}
 }
 const projects = (await all(env,'engagements'))
  .filter(project => a.appKey!.engagementIds.includes(project.id) && project.value.members?.includes(a.personId))
  .map(option)
 await fence(env,a)
 return {issue, projects}
}
