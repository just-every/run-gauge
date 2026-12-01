import { need, uuid } from './model'

export interface CalendarEvent {
 id: string
 title: string
 start: number
 end: number
 timezone: string
}

type Property = { value:string; tzid?:string; valueType?:string }
type Fields = Map<string,Property[]>

// Resolve a wall time only when exactly one instant matches. DST gaps and folds
// need explicit UTC instants to establish the event's elapsed time.
function clock(property: Property | undefined, fallback: string, zones: Map<string,Intl.DateTimeFormat>) {
 if(!property||property.valueType&&property.valueType!=='DATE-TIME')return null
 const parts=property.value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i)
 if(!parts)return null
 const [,year,month,day,hour,minute,second,utc]=parts
 const iso=`${year}-${month}-${day}T${hour}:${minute}:${second}.000Z`, wall=Date.parse(iso)
 if(!Number.isFinite(wall)||new Date(wall).toISOString()!==iso)return null
 if(utc)return property.tzid?null:{ms:wall,timezone:'UTC'}
 const timezone=property.tzid??fallback
 let formatter=zones.get(timezone)
 if(!formatter){
  try{formatter=new Intl.DateTimeFormat('en-US',{timeZone:timezone,timeZoneName:'longOffset'})}catch{return null}
  zones.set(timezone,formatter)
 }
 const offset=(ms:number)=>{
  const label=formatter.formatToParts(ms).find(p=>p.type==='timeZoneName')?.value
  const match=label?.match(/^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/)
  return match?(match[1]==='-'?-1:1)*(+match[2]*3600 + +match[3]*60 + +(match[4]??0))*1000:0
 }
 const dayMs=86400000, offsets=new Set([offset(wall-dayMs),offset(wall),offset(wall+dayMs)])
 const choices=[...offsets].map(ms=>wall-ms).filter(ms=>ms+offset(ms)===wall)
 return choices.length===1?{ms:choices[0],timezone}:null
}

function eventFrom(fields: Fields, timezone: string, zones: Map<string,Intl.DateTimeFormat>, now: number): CalendarEvent | null {
 const read=(name:string)=>fields.get(name)?.[0]
 if(['RRULE','RDATE','RECURRENCE-ID','EXRULE','EXDATE'].some(k=>fields.has(k))||read('STATUS')?.value.toUpperCase()==='CANCELLED'||read('TRANSP')?.value.toUpperCase()==='TRANSPARENT')return null
 if(['DTSTART','DTEND','DURATION'].some(k=>(fields.get(k)?.length??0)>1)||fields.has('DTEND')&&fields.has('DURATION'))return null
 const start=clock(read('DTSTART'),timezone,zones)
 if(!start||start.ms<=0)return null
 const duration=read('DURATION')?.value.match(/^\+?PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i)
 const end=fields.has('DTEND')?clock(read('DTEND'),timezone,zones)?.ms:duration?start.ms+(+(duration[1]??0)*3600 + +(duration[2]??0)*60 + +(duration[3]??0))*1000:undefined
 if(end===undefined||end<=start.ms||end>now||end-start.ms>86400000)return null
 const title=(read('SUMMARY')?.value??'').replace(/\\([nN,;\\])/g,(_,c)=>/[nN]/.test(c)?' ':c).trim().slice(0,200)||'Untitled calendar event'
 return {id:uuid(),title,start:start.ms,end,timezone:start.timezone}
}

/** Read a bounded iCalendar snapshot, keeping only fields needed for worker review. */
export function calendarFile(content: string, timezone: string, now: number) {
 const stack:string[]=[], candidates:{event:CalendarEvent;uid?:string}[]=[], zones=new Map<string,Intl.DateTimeFormat>(), uids=new Map<string,number>()
 let root=false, cancellation=false, count=0, fields:Fields=new Map()
 const lines=content.replace(/\r\n?/g,'\n').replace(/\n[ \t]/g,'').split('\n')
 for(const line of lines){
  if(!line.trim())continue
  const component=line.match(/^(BEGIN|END):([A-Z0-9-]+)$/i)
  if(component){
   const name=component[2].toUpperCase()
   if(component[1].toUpperCase()==='BEGIN'){
    if(!stack.length){need(!root&&name==='VCALENDAR','Use an iCalendar (.ics) calendar');root=true}
    if(stack.length===1&&name==='VEVENT')fields=new Map()
    stack.push(name)
   }else{
    need(stack.pop()===name,'The calendar file contains an incomplete component')
    if(stack.length===1&&name==='VEVENT'){
     need(++count<=100,'Upload a calendar with at most 100 events')
     const uid=fields.get('UID')?.[0].value, event=eventFrom(fields,timezone,zones,now)
     if(uid)uids.set(uid,(uids.get(uid)??0)+1)
     if(event)candidates.push({event,uid})
    }
   }
   continue
  }
  need(stack.length,'Use an iCalendar (.ics) calendar')
  if(stack.length===1&&line.toUpperCase()==='METHOD:CANCEL')cancellation=true
  if(stack.length!==2||stack[1]!=='VEVENT')continue
  const match=line.match(/^((?:[^":]|"[^"]*")*):(.*)$/)
  if(!match)continue
  const [property,...parameters]=match[1].match(/(?:[^";]|"[^"]*")+/g)??[]
  const name=property?.toUpperCase()
  if(!name)continue
  const param=(key:string)=>parameters.find(p=>p.toUpperCase().startsWith(key+'='))?.slice(key.length+1).replace(/^"(.*)"$/,'$1')
  const props=fields.get(name)??[]
  props.push({value:match[2],tzid:param('TZID'),valueType:param('VALUE')?.toUpperCase()})
  fields.set(name,props)
 }
 need(root&&!stack.length,'The calendar file is incomplete')
 // A canceled or revised copy can accompany a valid-looking event. A snapshot
 // with competing records for a UID does not establish which one to suggest.
 const events=cancellation?[]:candidates.filter(({uid})=>!uid||uids.get(uid)===1).map(({event})=>event)
 return {events,skipped:count-events.length}
}
