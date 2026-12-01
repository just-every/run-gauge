import { type Row, sum } from './model'

/** Client burn uses commercial hourly value and approved effort. */
export function clientBurn(time: Row[], currency: string) {
 const approved = time.filter(row => row.value.status === 'approved')
 const priced = approved.filter(row => row.value.billable && row.value.economics?.mode === 'hourly')
 const knownHourlyValueMinor = sum(priced.map(row => row.value.economics?.billMinor ?? 0))
 const unknownHourlyValues = priced.filter(row => row.value.economics?.billMinor == null).length
 return {
  approvedSeconds: sum(approved.map(row => row.value.durationSeconds)),
  pendingSeconds: sum(time.filter(row => row.value.status !== 'approved' && row.value.durationSeconds > 0).map(row => row.value.durationSeconds)),
  hourlyValueMinor: unknownHourlyValues ? null : knownHourlyValueMinor,
  knownHourlyValueMinor,
  unknownHourlyValues,
  currency,
 }
}
