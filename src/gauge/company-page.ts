import type { FirstRunContent } from '@runeditrun/rer/modules/first-run'
import branding from '../branding.json'
import type { Bindings } from '../auth.server'
import { fontHead } from '../base/font-head'
import { admitted } from '../base/setup-state'
import { themeFrame } from '../base/theme-frame'
import { currencies } from './agency'
import { need, text, zone } from './model'
import { escape as e } from './ui-forms'

type CompanyPage = {
 name?: string
 locale: string
 about: string | null
 offers: { name: string; description: string | null }[]
 email: string | null
 phone: string | null
 website: string | null
}

const suppliedText = (value: unknown, limit: number) =>
 typeof value === 'string' ? value.trim().slice(0, limit) || null : null

// A new setup cannot reopen an installation after restore, erasure or native work.
const fresh = `NOT EXISTS(SELECT 1 FROM g_company_page)
 AND NOT EXISTS(SELECT 1 FROM oa_first_run)
 AND NOT EXISTS(SELECT 1 FROM g_agency)
 AND NOT EXISTS(SELECT 1 FROM g_audit)
 AND NOT EXISTS(SELECT 1 FROM g_people)
 AND NOT EXISTS(SELECT 1 FROM g_clients)
 AND NOT EXISTS(SELECT 1 FROM g_engagements)
 AND NOT EXISTS(SELECT 1 FROM rer_erasure_operations)
 AND NOT EXISTS(SELECT 1 FROM rer_portability_journal)
 AND NOT EXISTS(SELECT 1 FROM rer_portability_state WHERE import_job IS NOT NULL)`

export async function applyCompanyPage({ DB }: Bindings, content: FirstRunContent) {
 if (!await DB.prepare(`SELECT 1 WHERE ${fresh}`).first()) return
 const currency = text(content.currency, 'Company currency', 3) as typeof currencies[number]
 need(currencies.includes(currency), `Gauge supports these agency currencies: ${currencies.join(', ')}`)
 const timezone = zone(content.timeZone)
 const locale = text(content.locale, 'Company locale', 100)
 const email = suppliedText(content.email, 254)
 const website = suppliedText(content.website, 300)
 const page: CompanyPage = {
  name: branding.name,
  locale,
  about: suppliedText(content.about, 500),
  offers: Array.isArray(content.offers) ? content.offers.map(offer => ({
   name: text(offer?.name, 'Service name', 160),
   description: suppliedText(offer?.description, 500),
  })) : [],
  email: email && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+$/i.test(email) ? email : null,
  phone: suppliedText(content.phone, 40),
  website: website && /^https?:\/\//i.test(website) ? website : null,
 }
 const revision = crypto.randomUUID()
 await DB.batch([
  DB.prepare(`INSERT INTO g_company_page(singleton,revision,data) SELECT 1,?,? WHERE ${fresh}`)
   .bind(revision, JSON.stringify(page)),
  DB.prepare(`INSERT INTO g_agency(singleton,currency,timezone) SELECT 1,?,?
   WHERE EXISTS(SELECT 1 FROM g_company_page WHERE revision=?)`).bind(currency, timezone, revision),
  DB.prepare(`INSERT INTO g_audit(at,actor,role,request_key,action,kind,record_id,revision,data)
   SELECT ?,'installer','installer','company:first-run','company:first-run','agency','agency',?,?
   WHERE EXISTS(SELECT 1 FROM g_company_page WHERE revision=?)`)
   .bind(Date.now(), revision, JSON.stringify({ currency, timezone, services: page.offers.length }), revision),
 ])
}

export async function companyPage({ DB }: Pick<Bindings, 'DB'>): Promise<CompanyPage | null> {
 const row = await DB.prepare('SELECT data FROM g_company_page WHERE singleton=1').first<{ data: string }>()
 return row ? JSON.parse(row.data) : null
}

function serviceList(page: CompanyPage, heading: 'h2' | 'h3') {
 if (!page.offers.length) return ''
 return `<${heading}>Services</${heading}><ul>${page.offers.map(offer =>
  `<li><strong>${e(offer.name)}</strong>${offer.description ? `<br>${e(offer.description)}` : ''}</li>`).join('')}</ul>`
}

export async function companyHome(request: Request, env: Bindings) {
 if (new URL(request.url).pathname !== '/' || !['GET', 'HEAD'].includes(request.method)
  || env.RER_DEMO === '1' || !admitted(request, env.AUTH_ORIGIN)) return null
 const page = await companyPage(env)
 if (!page) return null
 const frame = await themeFrame({ href: '/rer-theme.css', accentColor: branding.primaryColor })
 const name = e(page.name ?? branding.name)
 const [, dial = '', extension] = page.phone?.match(/^(\+?[\d().\s-]+)(?:\s*(?:ext(?:ension)?\.?|x|;ext=)\s*(\d+))?$/i) ?? []
 const number = dial.replace(/[().\s-]/g, '')
 const phoneHref = /\d/.test(number) ? `tel:${number}${extension ? `;ext=${extension}` : ''}` : ''
 const contacts = [
  page.email ? `<a href="mailto:${e(page.email.split('@').map(encodeURIComponent).join('@'))}">${e(page.email)}</a>` : '',
  phoneHref ? `<a href="${phoneHref}">${e(page.phone)}</a>` : e(page.phone),
  page.website ? `<a href="${e(page.website)}">Visit our website</a>` : '',
 ].filter(Boolean)
 const body = `<!doctype html><html lang="${e(page.locale)}"${frame.htmlClass}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name}</title>${fontHead}${frame.head}</head><body><main><h1>${name}</h1>
 ${page.about ? `<p>${e(page.about)}</p>` : ''}${serviceList(page, 'h2')}
 ${contacts.length ? `<h2>Discuss a project</h2><ul>${contacts.map(link => `<li>${link}</li>`).join('')}</ul>` : ''}
 <p><a href="/signin?returnTo=%2Fapp">Sign in</a> to open your workspace or an invited client project.</p></main></body></html>`
 return new Response(request.method === 'HEAD' ? null : body, { headers: {
  'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
  'content-security-policy': `default-src 'none'; base-uri 'none'; frame-ancestors 'none'; ${frame.policy}`,
 } })
}

export async function companyWorkspace(env: Bindings) {
 const page = await companyPage(env)
 if (!page) return ''
 return `<section class="g-card"><h2>Agency workspace</h2>${page.about ? `<p>${e(page.about)}</p>` : ''}
 ${serviceList(page, 'h3')}<p><a href="/">Open the client welcome page</a></p></section>`
}
