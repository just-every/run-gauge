import { createMailSender } from './modules/mail/index.mjs'

// Demo and local runs never use a provider. The local dev entry can supply a mailbox.
export function operatorMail(env) {
 if (env.MAIL_PROVIDER === 'none') return { send: async () => ({ status: 'rejected', provider: 'none', providerMessageId: null, code: 'mail_off' }) }
 if (env.AUTH_LOCAL === 'true' && env.MAIL_PROVIDER === 'development' && env.GAUGE_LOCAL_AUTH_MAIL) return env.GAUGE_LOCAL_AUTH_MAIL
 if (env.RER_DEMO === '1' || env.AUTH_LOCAL === 'true') return createMailSender({ provider: 'development', mode: 'development' })
 if (!env.MAIL_PROVIDER || env.MAIL_PROVIDER === 'development') return undefined
 return { send: message => createMailSender({ provider: env.MAIL_PROVIDER, mode: 'production', apiKey: env.MAIL_API_KEY, ...(env.MAIL_PROVIDER === 'rer' ? { relayUrl: env.MAIL_RELAY_URL } : {}), ...(env.MAIL_PROVIDER === 'cloudflare' ? { accountId: env.MAIL_ACCOUNT_ID } : {}) }).send(message) }
}
