import { operatorAuth, type Bindings } from '../auth.server'
import { Buffer } from 'node:buffer'
import { Fault, decode, type Row, need, uuid } from './model'
import { escape as e, input, area, form } from './ui-forms'
import { brand, brandStylesLink } from './branding'
import { milestoneClientResponse } from './milestone-review'
import { type Actor, actor, authority, fence, get } from './store'
import { proofMember, proofPublisher, proofRows, releasedProof } from './milestone-delivery'

const headers={'cache-control':'no-store','referrer-policy':'same-origin','x-content-type-options':'nosniff','x-robots-tag':'noindex,nofollow','content-security-policy':"default-src 'self'; script-src 'none'; style-src 'self'; font-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}
export function clientDeliveryPage(body:string,status=200,title='Client delivery review') {
 return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)} · ${e(brand.name)}</title><link rel="stylesheet" href="/fonts/fonts.css"><link rel="stylesheet" href="/rer-theme.css"><link rel="stylesheet" href="/gauge.css"><link rel="stylesheet" href="/gauge-shell.css">${brandStylesLink}</head><body class="g-app g-app--client"><aside class="g-rail" aria-label="${e(brand.name)}"><div class="g-brand${brand.name.length > 10 ? ' g-brand--long' : ''}"><span data-rer-name>${e(brand.name)}</span></div></aside><div class="g-work"><main class="g-main"><h1>${e(title)}</h1>${body}</main></div></body></html>`,{status,headers:{...headers,'content-type':'text/html; charset=utf-8'}})
}
/** The secret is entered in a POST body, never in a link, referrer or cookie. */
export async function clientDeliveryResponse(request:Request,env:Bindings):Promise<Response> {
 const url=new URL(request.url),match=url.pathname.match(/^\/app\/client-milestones\/([^/%]+)\/([^/%]+)$/)
 let delegated=false,status=200
 try {
  need(match,'Review not found',404)
  need(url.origin===env.AUTH_ORIGIN&&(!request.headers.has('host')||request.headers.get('host')===url.host),'Invalid host',403)
  need(['GET','POST'].includes(request.method),'Use GET or POST',405)
  const api=new URL(`/api/gauge/client-milestones/${match[1]}/${match[2]}`,url)
  const portalLink=url.searchParams.get('portal')==='1'
  const reviewPath=portalLink?`${url.pathname}?portal=1`:url.pathname
  const session=request.method==='GET'&&!portalLink?await operatorAuth(env).getSession(request):null
  const hasPortal=session?await env.DB.prepare("SELECT 1 FROM g_client_portal_authority c JOIN g_milestones m ON c.engagement_id=json_extract(m.data,'$.engagementId') WHERE m.id=? AND c.recipient_id=?").bind(match[1],session.operator.id).first():null
  const portalRead=(hasPortal||request.method==='GET'&&portalLink)?await milestoneClientResponse(new Request(api,{headers:{cookie:request.headers.get('cookie')??''}}),env):null
  if(portalLink&&portalRead&&!portalRead.ok){
   delegated=true
   const link=portalRead.status===401?`<p><a href="/signin?returnTo=${encodeURIComponent(reviewPath)}">Sign in with your invited email</a></p>`:'<p><a href="/app/client-projects">Return to client projects</a></p>'
   return clientDeliveryPage(`<section class="g-card" role="alert"><h2>Delivery unavailable</h2>${link}</section>`,portalRead.status)
  }
  if(request.method==='GET'&&!portalRead?.ok)return clientDeliveryPage(`<section class="g-card"><h2>Open your delivery</h2><p>Sign in with the email invited by the agency, then enter the review key shared with you. <a href="/signin?returnTo=${encodeURIComponent(url.pathname)}">Sign in</a></p><form method="post" class="g-form">${input('token','Review key','','password')}<button class="g-btn g-btn--primary">Open delivery</button></form></section>`)
  need(request.method==='GET'||request.headers.get('origin')===env.AUTH_ORIGIN&&request.headers.get('sec-fetch-site')!=='cross-site','Invalid origin',403)
  const reader=request.body?.getReader(),chunks:Uint8Array[]=[];let size=0
  if(reader)for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>16384){await reader.cancel();need(false,'Response is too large',413)}chunks.push(value)}
  const bytes=new Uint8Array(size);let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length}
  const parsed=new Request(request.url,{method:'POST',headers:request.headers,body:bytes}),form=request.method==='GET'?new FormData():await parsed.formData(),token=String(form.get('token')??'')
  const proof=new Headers({'cookie':request.headers.get('cookie')??'','x-gauge-review-token':token,'origin':env.AUTH_ORIGIN,'content-type':'application/json'})
  delegated=true
  if(form.get('outcome')){
   const result=await milestoneClientResponse(new Request(api,{method:'POST',headers:proof,body:JSON.stringify({key:form.get('key'),revision:form.get('revision'),outcome:form.get('outcome'),reason:form.get('reason')})}),env)
   if(!result.ok){const error=await result.json() as {error:string};return clientDeliveryPage(`<section class="g-card" role="alert"><h2>Response not saved</h2><p>${e(error.error)}</p><p><a href="${e(reviewPath)}">Reopen the current delivery</a></p></section>`,result.status)}
  }
  const result=portalRead??await milestoneClientResponse(new Request(api,{headers:proof}),env),document=await result.json() as any
  if(!result.ok){
   const retry=portalLink?'<a href="/app/client-projects">Return to client projects</a>':`<a href="${e(reviewPath)}">Try your review key again</a>`
   return clientDeliveryPage(`<section class="g-card" role="alert"><h2>Delivery unavailable</h2><p>${e(document.error)}</p><p>${retry}</p></section>`,result.status)
  }
  const back=portalLink?'<p><a href="/app/client-projects">Return to client projects</a></p>':''
  return clientDeliveryPage(`${back}<section class="g-card"><h2>${e(document.name)}</h2><p>Delivered ${e(document.date)}</p><p>${e(document.description)}</p><p>Your decision applies to this exact delivered work. Billing requires separate agency finance authorization.</p>${document.decision?`<div role="status"><h3>Response saved: ${e(document.decision.outcome)}</h3><p>${e(document.decision.reason)}</p><p>${e(document.decision.notice)}</p></div>`:`<form method="post" class="g-form"><input type="hidden" name="token" value="${e(token)}"><input type="hidden" name="key" value="${uuid()}"><input type="hidden" name="revision" value="${e(document.revision)}"><label class="g-field"><span>Your decision</span><select name="outcome" required><option value="">Choose a decision</option><option value="accepted">Accept delivered work</option><option value="rejected">Reject delivered work</option></select></label>${area('reason','Decision reason')}<button class="g-btn g-btn--primary">Submit decision</button></form>`}</section>`)
 }catch(error){status=error instanceof Fault?error.status:409;return clientDeliveryPage(`<section class="g-card" role="alert"><h2>Review unavailable</h2><p>${e(error instanceof Fault?error.message:'Reopen your review and try again')}</p></section>`,error instanceof Fault?error.status:409)}
 finally{if(match&&!delegated){const session=await operatorAuth(env).getSession(request);await env.DB.prepare("INSERT INTO g_audit(at,actor,action,kind,record_id,data) SELECT ?,?,'milestone:review-access','milestones',m.id,? FROM g_milestones m WHERE m.id=? AND EXISTS(SELECT 1 FROM json_each(json_extract(m.data,'$.delivery.clientReviews')) r WHERE json_extract(r.value,'$.id')=?)").bind(Date.now(),session?.operator.id??'anonymous',JSON.stringify({reviewId:match[2],method:request.method,status,notice:'Recipient review form access'}),match[1],match[2]).run()}}
}

type ProofRow = Awaited<ReturnType<typeof proofRows>>[number]
const proofFile=(proofId:string,imageId:string)=>`/api/gauge/deliverable-images/${encodeURIComponent(proofId)}/${encodeURIComponent(imageId)}`
const hidden=(name:string,value:unknown)=>`<input type="hidden" name="${name}" value="${e(value)}">`
const percent=(name:string,label:string,min:number,max:number)=>`<label class="g-field"><span>${label} (%)</span><input type="number" name="${name}" min="${min}" max="${max}" required></label>`
const preview=(href:string,name:string,regions='')=>`<div class="g-proof-image"><img src="${e(href)}?preview=1" alt="${e(name)}" loading="lazy">${regions}</div>`

export async function projectProofSection(env:Bindings,a:Actor,project:Row){
 if(!proofMember(a,project))return ''
 const current=await get(env,'engagements',project.id)
 if(!proofMember(a,current))return ''
 const records=await env.DB.prepare("SELECT id,revision,data FROM g_milestones WHERE json_extract(data,'$.engagementId')=? ORDER BY rowid").bind(project.id).all<{id:string;revision:string;data:string}>()
 if(!records.results.length)return ''
 const proofs=new Map((await proofRows(env,project.id)).map(row=>[row.id,row]))
 const articles=records.results.map(decode).map(milestone=>{
  const proof=proofs.get(milestone.id),released=proof&&releasedProof(proof,current)
  const basis=hidden('engagementId',project.id)+hidden('projectRevision',current.revision)+hidden('milestoneId',milestone.id)+hidden('milestoneRevision',milestone.revision)+hidden('revision',proof?.revision)
  const upload=form('proof:upload','Upload image revision',basis+`<label class="g-field"><span>PNG or JPEG image (up to 512 KiB)</span><input name="file" type="file" accept="image/png,image/jpeg" required></label>`,undefined,'Upload revision','g-bare')
  const images=(proof?.value.images??[]).slice().reverse().map(image=>{
   const href=proofFile(milestone.id,image.id),selected=basis+hidden('imageId',image.id)
   const annotations=proof?.value.annotations.filter(annotation=>annotation.imageId===image.id)??[]
   const regions=annotations.length?`<svg class="g-proof-regions" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${annotations.map(({region:{x,y,width,height}},index)=>{
    const rectangle=`x="${e(x)}" y="${e(y)}" width="${e(width)}" height="${e(height)}" vector-effect="non-scaling-stroke"`
    return `<rect class="g-proof-region-outline" ${rectangle}/><rect class="g-proof-region" ${rectangle}/><text x="${Math.min(x+1,92)}" y="${Math.min(y+1,94)}" dominant-baseline="hanging">${index+1}</text>`
   }).join('')}</svg>`:''
   const notes=annotations.map(({region,note})=>`<li>${e(note)} <small>· Left ${e(region.x)}%, top ${e(region.y)}%, width ${e(region.width)}%, height ${e(region.height)}%</small></li>`).join('')
   const annotate=form('proof:annotate','Add a region annotation',selected+`<p class="g-field--wide">Measure from the top-left corner as percentages of the image.</p>`+percent('x','Left',0,99)+percent('y','Top',0,99)+percent('width','Width',1,100)+percent('height','Height',1,100)+area('note','Annotation'),undefined,'Save annotation','g-bare')
   const publish=proofPublisher(a,current)&&current.value.clientId&&released?.id!==image.id
    ?`<details><summary>Release revision ${image.number}</summary>${form('proof:release','Release to invited clients',selected+`<p class="g-field--wide">Invited clients will see this image revision in place of any earlier release.</p>`+area('reason','Release reason'),undefined,'Release to clients','g-bare')}</details>`:''
   return `<details class="g-proof-revision" data-image-id="${e(image.id)}"><summary>Revision ${image.number} · ${e(image.name)} · ${released?.id===image.id?'Released to clients':'Project only'}</summary>${preview(href,image.name,regions)}<p><a href="${e(href)}">Download revision ${image.number}</a></p>${notes?`<ol>${notes}</ol>`:''}<details><summary>Annotate revision ${image.number}</summary>${annotate}</details>${publish}</details>`
  }).join('')
  return `<article class="g-proof-revision"><h3>${e(milestone.value.name)}</h3>${images}<details><summary>Upload a revision</summary>${upload}</details></article>`
 }).join('')
 return `<section id="deliverable-proofing" class="g-card"><h2>Deliverable proofing</h2>${articles}</section>`
}

export function clientProofs(proofs:ProofRow[],project:Row,milestones:Row[]){
 return proofs.flatMap(proof=>{
  const image=releasedProof(proof,project),milestone=milestones.find(row=>row.id===proof.id)
  return image&&milestone?[{milestone:milestone.value.name,number:image.number,name:image.name,href:proofFile(proof.id,image.id)}]:[]
 })
}

export function clientProofSection(proofs:ReturnType<typeof clientProofs>){
 if(!proofs.length)return ''
 return `<section id="deliverable-proofing" class="g-card"><h2>Released deliverables</h2>${proofs.map(proof=>`<article class="g-proof-revision"><h3>${e(proof.milestone)} · Revision ${e(proof.number)}</h3>${preview(proof.href,proof.name)}<p><a href="${e(proof.href)}">Download ${e(proof.name)}</a></p></article>`).join('')}</section>`
}

export async function proofImageResponse(request:Request,env:Bindings){
 const imageHeaders={'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; sandbox"}
 try{
  const url=new URL(request.url),match=url.pathname.match(/^\/api\/gauge\/deliverable-images\/([^/%]+)\/([^/%]+)$/)
  need(match,'Image revision not found',404)
  need(request.method==='GET','Use GET',405)
  need(url.origin===env.AUTH_ORIGIN&&(!request.headers.has('host')||request.headers.get('host')===url.host),'Invalid host',403)
  const session=await operatorAuth(env).getSession(request)
  need(session?.kind==='native','Sign in to access the image revision',401)
  let a=await actor(env,session)
  const milestone=await get(env,'milestones',match[1]),project=await get(env,'engagements',milestone.value.engagementId)
  if(a.role==='none'){
   const grant=await env.DB.prepare('SELECT id,revision FROM g_client_portal_authority WHERE engagement_id=? AND recipient_id=?').bind(project.id,session.operator.id).first<{id:string;revision:string}>()
   need(grant,'Project is not invited',403)
   a={...a,role:'client',clientPortal:grant}
  }else need(proofMember(a,project),'Project membership required',403)
  await fence(env,a)
  const proof=await get(env,'deliverableProofs',milestone.id) as ProofRow
  const image=a.clientPortal?releasedProof(proof,project):proof.value.images.find(image=>image.id===match[2])
  need(image?.id===match[2],'Image revision is unavailable',403)
  // Check the current grant, project membership and exact release alongside the image read.
  const live=authority(a)
  const file=await env.DB.prepare(`SELECT hex(i.bytes) AS bytes FROM g_deliverable_proof_images i
   JOIN g_deliverableProofs f ON f.id=i.proof_id AND f.revision=?
   JOIN g_engagements p ON p.id=json_extract(f.data,'$.engagementId') AND p.revision=?
   WHERE i.id=? AND f.id=? AND p.id=? AND (${live.sql})`).bind(proof.revision,project.revision,image.id,proof.id,project.id,...live.params).first<{bytes:string}>()
  need(file,'Image revision is unavailable',403)
  const inline=url.searchParams.get('preview')==='1',name=`deliverable-r${image.number}.${image.mediaType==='image/png'?'png':'jpg'}`
  return new Response(Buffer.from(file.bytes,'hex'),{headers:{...imageHeaders,'content-type':inline?image.mediaType:'application/octet-stream','content-disposition':`${inline?'inline':'attachment'}; filename="${name}"`}})
 }catch(error){
  return Response.json({error:error instanceof Fault?error.message:'Image revision unavailable'},{status:error instanceof Fault?error.status:409,headers:imageHeaders})
 }
}
