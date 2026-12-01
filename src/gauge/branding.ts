import branding from '../branding.json'
import { ink } from '../base/theme-frame'

export const brand: {
 name: string
 primaryColor: string
 clientProjectsTitle?: string
 clientProjectsIntro?: string
} = branding

// The app's CSP allows same-origin stylesheets. Only a hex color enters CSS.
export const brandStylesPath = '/app-brand.css'
export const brandStylesLink = `<link rel="stylesheet" href="${brandStylesPath}">`
const defaultColor = '#01B2BD'

export function brandStyles(request: Request): Response {
 const supported = request.method === 'GET' || request.method === 'HEAD'
 const color = brand.primaryColor
 const customized = /^#[0-9a-f]{6}$/i.test(color) && color.toUpperCase() !== defaultColor
 const deep = customized && ink(color) === '#ffffff' ? color : `color-mix(in srgb, ${color} 45%, black)`
 const css = customized ? `
  .g-app {
   --g-turquoise: color-mix(in srgb, ${color} 65%, white);
   --g-turquoise-deep: ${deep};
   --g-turquoise-wash: color-mix(in srgb, ${color} 12%, white);
   --rer-link: var(--g-turquoise-deep);
   --rer-focus: var(--g-turquoise-deep);
  }
  .g-app .g-btn--primary:hover {
   background: color-mix(in srgb, var(--g-turquoise-deep) 90%, black);
  }
 ` : ''
 return new Response(request.method === 'GET' ? css : null, {
  status: supported ? 200 : 405,
  headers: {
   'content-type': 'text/css; charset=utf-8',
   'cache-control': 'no-cache',
   'x-content-type-options': 'nosniff',
   ...(supported ? {} : { allow: 'GET, HEAD' }),
  },
 })
}
