import { type Row, sum } from './model'

export const effortMeasures = {
 recordedSeconds: 'Recorded',
 approvedSeconds: 'Approved',
 approvedBillableSeconds: 'Approved billable',
} as const

/** Only the current visible revision of each stopped entry contributes.
 * Keep the contributing rows and the sums on the same rules for report drills. */
export function effortRows(entries: Row[], internal: boolean) {
 const recorded = entries.filter(t => t.value.durationSeconds > 0)
 const approved = recorded.filter(t => t.value.status === 'approved')
 return {
  recordedSeconds: recorded,
  approvedSeconds: approved,
  approvedBillableSeconds: internal ? [] : approved.filter(t => t.value.billable !== false),
 }
}

export const actualSeconds = (entries: Row[]) => sum(entries.map(t => t.value.durationSeconds ?? 0))

export function effortTotals(entries: Row[], internal: boolean) {
 const rows = effortRows(entries, internal)
 return {
  recordedSeconds: actualSeconds(rows.recordedSeconds),
  approvedSeconds: actualSeconds(rows.approvedSeconds),
  approvedBillableSeconds: actualSeconds(rows.approvedBillableSeconds),
 }
}

export const inPeriod = (entries: Row[], from: string, to: string) =>
 entries.filter(t => t.value.workDate >= from && t.value.workDate <= to)

/** Compare work dates, never approval dates or elapsed 24-hour shifts of local instants. */
export function compareEffort(entries: Row[], internal: boolean, from: string, to: string) {
 const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1
 const before = (day: string) => new Date(Date.parse(day) - days * 86400000).toISOString().slice(0,10)
 const period = (start: string, end: string) => ({from: start, to: end, ...effortTotals(inPeriod(entries, start, end), internal)})
 return {current: period(from, to), previous: period(before(from), before(to))}
}
