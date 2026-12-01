import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'

// Verify runs the full suite across disjoint groups.
const suites = [
 ["node", "tests/gauge-mail-off.mjs"],
 ["node", "tests/gauge-late-fees.mjs"],
 ["node", "tests/gauge-saved-reports.mjs"],
 ["node", "tests/gauge-vendor-commitments.mjs"],
 ["node", "tests/gauge-recovery-feasibility.mjs"],
 ["node", "tests/gauge-learning.mjs"],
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
  "gauge-mail-off.mjs",
  "gauge-vendor-commitments.mjs",
  "gauge.mjs",
  "gauge-currency.mjs",
  "gauge-harvest-history.mjs",
  "gauge-rate-cards.mjs",
  "gauge-pipeline.mjs"
 ],
 [
  "gauge-float.mjs",
  "gauge-scoro.mjs",
  "gauge-cash-forecast.mjs",
  "gauge-clients.mjs",
  "gauge-expected-cash.mjs",
  "gauge-forecast.mjs"
 ],
 [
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
  "gauge-resources.mjs",
  "gauge-schedule.mjs"
 ]
]
const names=suites.map(s=>basename(s.at(-1))),assigned=groups.flat()
if(new Set(assigned).size!==assigned.length||assigned.length!==names.length||names.some(n=>!assigned.includes(n))||suites.some(s=>!existsSync(s.at(-1))))throw Error('Gauge shard inventory must contain every suite exactly once')
let selected=suites
if(process.env.GAUGE_TEST_SHARD){
 const m=/^([1-9]\d*)\/([1-9]\d*)$/.exec(process.env.GAUGE_TEST_SHARD)
 if(!m||Number(m[2])!==groups.length||Number(m[1])>groups.length)throw Error(`GAUGE_TEST_SHARD must be 1/${groups.length} through ${groups.length}/${groups.length}`)
 const group=groups[Number(m[1])-1];selected=suites.filter(s=>group.includes(basename(s.at(-1))))
}
if (process.argv.includes('--count') || process.argv.includes('--check-budget')) {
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

 if (process.argv.includes('--check-budget')) {
  const { current, cap } = JSON.parse(readFileSync(new URL('../test-budget.json', import.meta.url), 'utf8'))
  if (!Number.isInteger(cap) || cap < 1) {
   throw Error('test-budget.json must record a positive integer cap')
  }
  if (count > cap) {
   throw Error(`Gauge has ${count} tests, above its budget of ${cap}`)
  }
  if (count !== current) {
   throw Error(`Gauge has ${count} tests, but test-budget.json records ${current}`)
  }
  console.log(`Gauge test budget: ${count}/${cap}`)
 } else {
  console.log(count)
 }
} else if(process.argv.includes('--list'))process.stdout.write(JSON.stringify(selected)+'\n')
else for(const suite of selected){const result=spawnSync(process.execPath,suite.slice(1),{stdio:'inherit'});if(result.error)throw result.error;if(result.status!==0)process.exit(result.status??1)}
