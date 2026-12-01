import type { Bindings } from '../auth.server'
import { type Row, type Value, need } from './model'
import type { Transaction } from './store'

export async function guardStaffingReassignment(env: Bindings, booking: Row, value: Value, tx?: Transaction) {
 if (value.commitment !== 'committed' || !value.dailySeconds) return
 const { personId, from, to, dailySeconds, commitment } = booking.value
 const incumbent = value.personId === personId && commitment === 'committed' && dailySeconds > 0
 const sameTerms = incumbent && value.from === from && value.to === to && value.dailySeconds === dailySeconds
 if (sameTerms) return

 // A move or split of this same booking must honor its recorded decisions too.
 const overlap = `FROM g_staffingRecoveries WHERE booking_id=? AND status IN ('offered','confirmed','refused')
  AND json_extract(data,'$.from')<=? AND json_extract(data,'$.to')>=?
  AND (status<>'refused' OR ?=0 OR json_extract(data,'$.personId')=?)`
 const terms = [booking.id, value.to, value.from, Number(incumbent), value.personId]
 const found = await env.DB.prepare(`SELECT status, json_extract(data,'$.personId') AS personId ${overlap}`)
  .bind(...terms).all<{status:string;personId:string}>()
 need(!found.results.some(r => r.status === 'refused' && r.personId === value.personId),
  'This worker refused hours on these dates. Choose a different worker for the refused booking.', 409)
 need(!found.results.length, 'Use Staffing recovery confirmations on Review before changing these booked hours', 409)
 tx?.guard(`NOT EXISTS(SELECT 1 ${overlap})`, ...terms)
}
