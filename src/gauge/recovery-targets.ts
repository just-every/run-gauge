import type { Row, Value } from './model'

type Metric = 'delivery' | 'staffing' | 'capacity' | 'margin' | 'cash'
type Target = {
 metric: Metric
 engagementId: string
 label: string
 expected: string | number | null
 observed: string | number | null
 variance: number | null
 currency?: string
 personId?: string
 recordId?: string
}

const dayMs = 86400000

function dailyCommitments(rows: Value[], from: string, to: string) {
 const totals = new Map<string, number>()
 for (const row of rows) {
  if (row.commitment !== 'committed') continue
  const start = Math.max(Date.parse(row.from), Date.parse(from))
  const end = Math.min(Date.parse(row.to), Date.parse(to))
  for (let ms = start; ms <= end; ms += dayMs) {
   const key = `${row.personId}:${new Date(ms).toISOString().slice(0,10)}`
   totals.set(key, (totals.get(key) ?? 0) + row.dailySeconds)
  }
 }
 return totals
}

function expectedByMonth(cash: Value, historical: boolean) {
 const months = new Map<string, number>()
 for (const item of cash.items) {
  const month = historical ? item.historicalMonth ?? item.cashMonth : item.cashMonth
  months.set(month, (months.get(month) ?? 0) + item.expectedMinor)
 }
 return months
}

export function recoveryTargets(approved: Value, outcome: Value, staffing: Row[], caseProjectId: string) {
 const checks: Target[] = [], misses: Target[] = []
 const check = (target: Target, met: boolean) => {
  checks.push(target)
  if (!met) misses.push(target)
 }
 let changed = false
 const datedLoad = new Map<string, Value>(outcome.loads.map((d: Value) => [`${d.personId}:${d.date}`,d]))
 for (const engagementId of outcome.projectIds as string[]) {
  const track = (before: unknown, expected: unknown, observed: unknown) => {
   if (engagementId === caseProjectId && expected != null && observed != null && before !== expected && before !== observed) changed = true
  }
  const before = outcome.before.dates.find((p: Value) => p.engagementId === engagementId)
  const expected = outcome.expected.dates.find((p: Value) => p.engagementId === engagementId)
  const observed = outcome.observed.dates.find((p: Value) => p.engagementId === engagementId)
  let dateCount = 0
  const verifyDate = (label: string, baseline: string | null, target: string | null, actual: string | null, recordId?: string) => {
   if (target === null) return
   dateCount++
   track(baseline,target,actual)
   const variance = actual === null ? null : (Date.parse(actual) - Date.parse(target)) / dayMs
   check({metric:'delivery',engagementId,label,expected:target,observed:actual,variance,recordId},variance !== null && variance <= 0)
  }
  verifyDate('Project finish',before.finish,expected.finish,observed.finish)
  for (const task of expected.tasks) {
   const prior = before.tasks.find((t: Value) => t.id === task.id)
   const current = observed.tasks.find((t: Value) => t.id === task.id)
   verifyDate('Task start',prior?.from ?? null,task.from,current?.from ?? null,task.id)
   verifyDate('Task finish',prior?.to ?? null,task.to,current?.to ?? null,task.id)
  }
  for (const milestone of expected.milestones) {
   const prior = before.milestones.find((m: Value) => m.id === milestone.id)
   const current = observed.milestones.find((m: Value) => m.id === milestone.id)
   verifyDate('Milestone due',prior?.due ?? null,milestone.due,current?.due ?? null,milestone.id)
  }
  if (!dateCount) check({metric:'delivery',engagementId,label:'Delivery dates',expected:null,observed:null,variance:null},false)

  const plannedStaffing = (projection: Value) => projection?.dates?.find((p: Value) => p.engagementId === engagementId)?.staffing
  const priorStaffing = plannedStaffing(approved.baseline), targetStaffing = plannedStaffing(approved.scenario)
  if (!priorStaffing || !targetStaffing) {
   check({metric:'staffing',engagementId,label:'Retained staffing targets',expected:null,observed:null,variance:null},false)
  } else {
   const prior = dailyCommitments(priorStaffing,outcome.from,outcome.to)
   const target = dailyCommitments(targetStaffing,outcome.from,outcome.to)
   const current = dailyCommitments(staffing.filter(r => r.value.engagementId === engagementId).map(r => r.value),outcome.from,outcome.to)
   for (const key of new Set([...prior.keys(),...target.keys(),...current.keys()])) {
    const [personId,date] = key.split(':'), planned = target.get(key) ?? 0, actual = current.get(key) ?? 0
    track(prior.get(key) ?? 0,planned,actual)
    check({metric:'staffing',engagementId,personId,label:`Committed staffing on ${date}`,expected:planned,observed:actual,variance:actual-planned},actual === planned)
    if (actual) {
     const load = datedLoad.get(key), available = load?.observedAvailableSeconds ?? null, booked = load?.observedSeconds ?? null
     const variance = available === null || booked === null ? null : booked - available
     check({metric:'capacity',engagementId,personId,label:`Agency-wide load on ${date}`,expected:available,observed:booked,variance},variance !== null && variance <= 0)
    }
   }
  }

  const margin = (snapshot: Value) => snapshot.projects.find((p: Value) => p.engagementId === engagementId).marginMinor as number | null
  const targetMargin = margin(outcome.expected), actualMargin = margin(outcome.observed)
  const currency = outcome.projects.find((p: Value) => p.engagementId === engagementId).currency
  track(margin(outcome.before),targetMargin,actualMargin)
  const marginVariance = targetMargin === null || actualMargin === null ? null : actualMargin-targetMargin
  check({metric:'margin',engagementId,label:'Forecast margin',expected:targetMargin,observed:actualMargin,variance:marginVariance,currency},marginVariance !== null && marginVariance >= 0)

  const cash = (snapshot: Value) => snapshot.cash.engagements.find((p: Value) => p.engagementId === engagementId)
  const priorCash = cash(outcome.before), targetCash = cash(outcome.expected), currentCash = cash(outcome.observed)
  if (!targetCash?.complete || !currentCash?.complete) {
   check({metric:'cash',engagementId,label:'Monthly expected cash',expected:null,observed:null,variance:null,currency},false)
   continue
  }
  for (const historical of [false,true]) {
   const prior = priorCash?.complete ? expectedByMonth(priorCash,historical) : null
   const target = expectedByMonth(targetCash,historical), current = expectedByMonth(currentCash,historical)
   for (const month of new Set([...target.keys(),...current.keys(),...(prior?.keys() ?? [])])) {
    const planned = target.get(month) ?? 0, actual = current.get(month) ?? 0
    if (prior) track(prior.get(month) ?? 0,planned,actual)
    check({metric:'cash',engagementId,label:`Expected cash in ${month}${historical ? ' (historical timing)' : ''}`,expected:planned,observed:actual,variance:actual-planned,currency},actual >= planned)
   }
  }
 }
 return {changed,checks,misses,eligible:changed && misses.length === 0}
}
