import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { migrateGaugeTestDatabase } from '../tests/gauge-test-database.mjs'

// Verify runs the full suite across disjoint groups.
const suites = [
 ["node", "tests/gauge-engagement-register.mjs"],
 ["node", "tests/gauge-retainer-overage-review.mjs"],
 ["node", "tests/gauge-client-status.mjs"],
 ["node", "tests/gauge-invoice-reminders.mjs"],
 ["node", "tests/gauge-browser-timer.mjs"],
 ["node", "tests/gauge-calendar-evidence.mjs"],
 ["node", "tests/gauge-timer-recovery.mjs"],
 ["node", "tests/gauge-client-financials.mjs"],
 ["node", "tests/gauge-budget-risk.mjs"],
 ["node", "tests/gauge-toggl.mjs"],
 ["node", "tests/gauge-clockify.mjs"],
 ["node", "tests/gauge-mail-off.mjs"],
 ["node", "tests/gauge-late-fees.mjs"],
 ["node", "tests/gauge-saved-reports.mjs"],
 ["node", "tests/gauge-vendor-commitments.mjs"],
 ["node", "tests/gauge-recovery-feasibility.mjs"],
 ["node", "tests/gauge-learning.mjs"],
 ["node", "tests/gauge-desktop-timer.mjs"],
 ["node", "tests/gauge-analyst.mjs"],
 ["node", "tests/gauge-float.mjs"],
 ["node", "tests/gauge-rocketlane.mjs"],
 ["node", "tests/gauge-productive.mjs"],
 ["node", "tests/gauge-teamwork.mjs"],
 ["node", "tests/gauge-scoro.mjs"],
 [
  "node",
  "tests/gauge.mjs"
 ],
 [
  "node",
  "tests/gauge-currency.mjs"
 ],
 [
  "node",
  "tests/gauge-harvest-history.mjs"
 ],
 [
  "node",
  "tests/gauge-rate-cards.mjs"
 ],
 [
  "node",
  "tests/gauge-finance-forecast.mjs"
 ],
 [
  "node",
  "tests/gauge-project-scenarios.mjs"
 ],
 [
  "node",
  "tests/gauge-cash-forecast.mjs"
 ],
 [
  "node",
  "tests/gauge-clients.mjs"
 ],
 [
  "node",
  "tests/gauge-expected-cash.mjs"
 ],
 [
  "node",
  "tests/gauge-demand-forecast.mjs"
 ],
 [
  "node",
  "tests/gauge-pipeline.mjs"
 ],
 [
  "node",
  "tests/gauge-report-lineage.mjs"
 ],
 [
  "node",
  "tests/gauge-utilization.mjs"
 ],
 [
  "node",
  "tests/gauge-resources.mjs"
 ],
 [
  "node",
  "tests/gauge-schedule.mjs"
 ],
 [
  "node",
  "tests/gauge-tasks.mjs"
 ],
 [
  "node",
  "tests/gauge-delivery.mjs"
 ],
 [
  "node",
  "tests/gauge-retainers.mjs"
 ],
 [
  "node",
  "tests/gauge-timesheets.mjs"
 ],
 [
  "node",
  "tests/gauge-handoffs.mjs"
 ],
 [
  "node",
  "tests/gauge-github.mjs"
 ],
 [
  "node",
  "tests/gauge-audit.mjs"
 ],
 [
  "node",
  "tests/gauge-agent.mjs"
 ],
 [
  "node",
  "--test",
  "--test-concurrency=1",
  "tests/gauge-forecast.mjs"
 ]
]
const groups = [
 [
  "gauge-budget-risk.mjs",
  "gauge-clockify.mjs",
  "gauge-mail-off.mjs",
  "gauge-vendor-commitments.mjs",
  "gauge.mjs",
  "gauge-currency.mjs",
  "gauge-harvest-history.mjs",
  "gauge-rate-cards.mjs",
  "gauge-pipeline.mjs"
 ],
 [
  "gauge-engagement-register.mjs",
  "gauge-client-status.mjs",
  "gauge-client-financials.mjs",
  "gauge-float.mjs",
  "gauge-scoro.mjs",
  "gauge-cash-forecast.mjs",
  "gauge-clients.mjs",
  "gauge-expected-cash.mjs",
  "gauge-forecast.mjs"
 ],
 [
  "gauge-toggl.mjs",
  "gauge-learning.mjs",
  "gauge-analyst.mjs",
  "gauge-teamwork.mjs",
  "gauge-agent.mjs",
  "gauge-finance-forecast.mjs",
  "gauge-project-scenarios.mjs",
  "gauge-handoffs.mjs",
  "gauge-github.mjs"
 ],
 [
  "gauge-retainer-overage-review.mjs",
  "gauge-invoice-reminders.mjs",
  "gauge-browser-timer.mjs",
  "gauge-calendar-evidence.mjs",
  "gauge-timer-recovery.mjs",
  "gauge-late-fees.mjs",
  "gauge-saved-reports.mjs",
  "gauge-rocketlane.mjs",
  "gauge-retainers.mjs",
  "gauge-timesheets.mjs",
  "gauge-tasks.mjs",
  "gauge-audit.mjs"
 ],
 [
  "gauge-recovery-feasibility.mjs",
  "gauge-productive.mjs",
  "gauge-delivery.mjs",
  "gauge-demand-forecast.mjs",
  "gauge-report-lineage.mjs",
  "gauge-utilization.mjs",
  "gauge-desktop-timer.mjs",
  "gauge-resources.mjs",
  "gauge-schedule.mjs"
 ]
]
const names = suites.map(suite => basename(suite.at(-1)))
const assigned = groups.flat()
if (new Set(names).size !== names.length || new Set(assigned).size !== assigned.length ||
    assigned.length !== names.length || names.some(name => !assigned.includes(name)) ||
    suites.some(suite => !existsSync(suite.at(-1)))) {
 throw Error('Gauge shard inventory must contain every suite exactly once')
}

const shard = process.env.GAUGE_TEST_SHARD
let selected = suites
if (shard) {
 const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(shard)
 if (!match || Number(match[2]) !== groups.length || Number(match[1]) > groups.length) {
  throw Error(`GAUGE_TEST_SHARD must be 1/${groups.length} through ${groups.length}/${groups.length}`)
 }
 const group = groups[Number(match[1]) - 1]
 selected = suites.filter(suite => group.includes(basename(suite.at(-1))))
}

async function countCases() {
 const { default: ts } = await import('typescript')
 // A standalone journey counts once. Files with named cases use direct
 // flow(), test() or it() calls to declare each case.
 const files = ['tests/runtime.mjs', ...suites.map(suite => suite.at(-1))]
 let count = 0
 for (const file of files) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
  let cases = 0
  function visit(node) {
   if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) &&
       /^(?:flow|test|it)$/.test(node.expression.text)) {
    cases++
   }
   ts.forEachChild(node, visit)
  }
  visit(source)
  count += cases || 1
 }
 return count
}

async function checkBudget() {
 const { current, cap } = JSON.parse(readFileSync(new URL('../test-budget.json', import.meta.url), 'utf8'))
 if (!Number.isInteger(cap) || cap < 1 || cap > 200) {
  throw Error('test-budget.json must record an integer cap between 1 and 200')
 }
 const count = await countCases()
 if (count > cap) {
  throw Error(`Gauge has ${count} tests, above its budget of ${cap}`)
 }
 if (count !== current) {
  throw Error(`Gauge has ${count} tests, but test-budget.json records ${current}`)
 }
 console.log(`Gauge test budget: ${count}/${cap}`)
}

if (process.argv.includes('--check-budget')) {
 await checkBudget()
} else if (process.argv.includes('--count')) {
 console.log(await countCases())
} else if (process.argv.includes('--list')) {
 console.log(JSON.stringify(selected))
} else {
 if (!shard) await checkBudget()
 const template = await mkdtemp(join(tmpdir(), 'gauge-test-database-'))
 try {
  // Each harness copies the same fully migrated empty D1 store into its own directory.
  await migrateGaugeTestDatabase(template)
  const env = { ...process.env, GAUGE_TEST_DATABASE_TEMPLATE: template }
  for (const suite of selected) {
   const result = spawnSync(process.execPath, suite.slice(1), { stdio: 'inherit', env })
   if (result.error) throw result.error
   if (result.status !== 0) {
    process.exitCode = result.status ?? 1
    break
   }
  }
 } finally {
  await rm(template, { recursive: true, force: true })
 }
}
