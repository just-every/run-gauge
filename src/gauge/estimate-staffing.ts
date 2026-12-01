import { sum, type Value } from './model'

export function estimateStaffing(estimate: Value) {
 const groups = new Map<string, { phaseKey: string; role: string; seconds: number; lineKeys: string[] }>()
 for (const line of estimate.lines.filter((l: Value) => l.kind !== 'expense')) {
  const key = JSON.stringify([line.phaseKey, line.role])
  const group = groups.get(key) ?? { phaseKey: line.phaseKey, role: line.role, seconds: 0, lineKeys: [] as string[] }
  group.seconds = sum([group.seconds, line.effortSeconds])
  group.lineKeys.push(line.key)
  groups.set(key, group)
 }
 const requests = []
 let placedSeconds = 0
 for (const group of groups.values()) {
  const phase = estimate.phases.find((p: Value) => p.key === group.phaseKey)
  const days = (Date.parse(phase.to) - Date.parse(phase.from)) / 86400000 + 1
  const dailySeconds = Math.min(86400, Math.floor(group.seconds / days))
  if (!dailySeconds) continue
  requests.push({
   phaseKey: phase.key, role: group.role, skill: phase.service, minProficiency: 1, service: phase.service,
   from: phase.from, to: phase.to, dailySeconds, billable: true, team: '', location: '', employmentType: '',
   status: 'open', estimateLineKeys: group.lineKeys,
  })
  placedSeconds += dailySeconds * days
 }
 return { requests, unplacedSeconds: estimate.effortSeconds - placedSeconds }
}
