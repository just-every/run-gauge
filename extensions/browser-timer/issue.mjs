// Only the issue identity leaves the tab. Query strings, fragments and title slugs are discarded.
export function issueLink(value) {
 if (typeof value !== 'string' || value.length > 2048) return null
 let url
 try { url = new URL(value) } catch { return null }
 if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
 let match
 switch (url.hostname) {
  case 'github.com':
   match = url.pathname.match(/^(\/[\w.-]+\/[\w.-]+\/issues\/[1-9]\d*)\/?$/)
   break
  case 'linear.app':
   match = url.pathname.match(/^(\/[\w-]+\/issue\/[A-Z][A-Z0-9]*-\d+)(?:\/[\w%-]+)?\/?$/i)
   break
  case 'app.asana.com':
   match = url.pathname.match(/^(\/0\/\d+\/[1-9]\d*)(?:\/f)?\/?$/)
    ?? url.pathname.match(/^(\/1\/\d+\/project\/\d+\/task\/[1-9]\d*)\/?$/)
   break
  default:
   match = url.pathname.match(/^(\/(?:jira\/)?browse\/[A-Z][A-Z0-9_]*-\d+)\/?$/)
 }
 return match ? {host:url.hostname, url:url.origin + match[1]} : null
}
