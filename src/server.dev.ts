// Local-only Worker entry. vite.config.ts loads it only for `vite dev`; the
// deployed main stays src/server.ts, and `rer build` refuses any output that
// contains the dev layer. It adds dev sign-in, personas and the Dev title and name suffix.
import worker from './server'
import { managedInstallation, withDevIdentity } from './modules/operator-auth/dev/index.mjs'
import { authConfig, runtimeBindings, type Bindings } from './auth.server'
import { DEV_KEY_HEADER, devGate, devNotFound } from './modules/operator-auth/index.mjs'
import { localAuthInbox } from './local-auth-inbox'
import { devPersonas } from './dev-personas'
import { withDevAi } from './modules/ai/dev/index.mjs'
import { fontDocumentResponse } from './base/font-response'
import { fontLinks } from './base/font-head'

const development = withDevAi<Bindings, typeof worker>(worker, { bindings: runtimeBindings })
const dev = withDevIdentity<Bindings, typeof worker>(development, { bindings: runtimeBindings, config: authConfig, personas: devPersonas })

// The dev layer answers its one-click sign-in and its hand-off page itself; they get the look
// (/fonts/fonts.css) that auth.server.ts gives the deployed sign-in pages, once.
const look = fontLinks.find(link => link.rel === 'stylesheet')!.href
type DevBindings = Bindings & { RER_GAUGE_LOCAL_INBOX?: string }

export default {
  ...dev,
  async fetch(request, original: DevBindings, execution) {
    const env = runtimeBindings(original), url = new URL(request.url)
    const key = env.RER_DEV_KEY
    const gate = original.RER_GAUGE_LOCAL_INBOX === '1' && env.MAIL_PROVIDER === 'development' &&
      env.RER_DEMO !== '1' && env.RER_DEV_IDENTITY !== 'off' && !managedInstallation({ ...env })
      ? devGate({ key, origin: env.AUTH_ORIGIN, local: env.AUTH_LOCAL === 'true' }) : null
    const inbox = gate && key ? localAuthInbox(env.DB, key) : null
    if (url.pathname === '/__dev/mail') {
      if (!inbox || !gate || request.method !== 'GET' || url.origin !== env.AUTH_ORIGIN ||
          request.headers.get('host') !== url.host || !request.headers.has(DEV_KEY_HEADER) || !await gate.admits(request)) return devNotFound()
      return Response.json(await inbox.list(), { headers: {
        'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'",
      } })
    }
    const bindings = inbox ? { ...original, GAUGE_LOCAL_AUTH_MAIL: inbox } : original
    const response = await dev.fetch!(request, bindings, execution)
    if (!['/signin', '/__dev/key'].includes(url.pathname) || (await response.clone().text()).includes(look)) return response
    return (await fontDocumentResponse(response))!
  },
} satisfies ExportedHandler<Bindings>
