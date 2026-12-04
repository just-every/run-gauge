import surface from '../../../agent-surface.json'
import branding from '../../branding.json'
import { authConfig, operatorAuth, runtimeBindings, type Bindings } from '../../auth.server.ts'
import { createAgentDoor, operatorAuthPeople, type AgentDoorOptions, type Capability, type Trust } from '../../modules/agent-door/index.ts'
import { createBusinessSettings } from '../../modules/business-settings/index.ts'
import { tools } from './tools.ts'

const paths = new Set([
  '/mcp', '/agents', '/api/rer/agent-policy', '/api/rer/agent-decisions',
  '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp',
])
const settingsPath = '/api/rer/business-settings'

function ownerTrust(env: Bindings): Trust | null {
  const { RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
    RER_OWNER_CLAIM_PUBLIC_KEYS: keys, RER_OWNER_CLAIM_APP_ORIGIN: appOrigin = env.AUTH_ORIGIN } = env
  if (!issuer || !installationId || !keys || appOrigin !== env.AUTH_ORIGIN) return null
  return { issuer, installationId, appOrigin, publicKeys: JSON.parse(keys) }
}

export async function agentResponse(request: Request, original: Bindings): Promise<Response | null> {
  const { pathname: path, origin } = new URL(request.url)
  if (path !== settingsPath && !paths.has(path) && !path.startsWith('/agents/api/') && !/^\/agents\/approvals\/[^/]+$/.test(path)) return null

  const env = runtimeBindings(original)
  if (origin !== env.AUTH_ORIGIN) return new Response(null, { status: 403 })
  if (path === settingsPath) {
    return createBusinessSettings({
      db: env.DB, trust: env.RER_BUSINESS_TRUST,
      business: { settings: 1, values: ['display_name'] },
    }).handle(request)
  }

  const native = operatorAuthPeople({
    db: env.DB, allowList: authConfig(env).allowList,
    session: request => operatorAuth(env).getSession(request),
  })
  return createAgentDoor({
    seed: surface.seed, name: branding.name, specialist: surface.specialist,
    db: env.DB, origin, trust: ownerTrust(env), capabilities: surface.capabilities as Capability[],
    tools, notTools: surface.notTools as AgentDoorOptions['notTools'],
    people: {
      ...native,
      async sponsor(claims) {
        const person = await native.sponsor(claims)
        return person?.role === 'owner' ? person : null
      },
      async session(request) {
        const person = await native.session(request)
        return person?.role === 'owner' ? person : null
      },
    },
  }).handle(request)
}
