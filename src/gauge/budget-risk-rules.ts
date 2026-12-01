import type { Bindings } from '../auth.server'
import { latestBudget } from './budget-caps'
import { type Row, type Value, integer, need, text } from './model'
import { caseAssignee, openBudgetRiskCase } from './operational-cases'
import { type Actor, type Transaction, all, get } from './store'

export const budgetRiskMetrics = {hours:'Hours',fee:'Fees',expenses:'Expenses'}
export type BudgetRiskMetric = keyof typeof budgetRiskMetrics
export const budgetRiskLimits = (budget:Row) => ({
 hours:budget.value.effortSeconds as number,
 fee:budget.value.amountMinor as number,
 expenses:(budget.value.expenseBudgetMinor??0) as number,
})
export const reachesBudgetThreshold = (actual:number, limit:number, threshold:number) =>
 limit>0 && BigInt(actual)*100n>=BigInt(limit)*BigInt(threshold)
export const canManageBudgetRisk = (a:Actor) => a.role==='owner'&&a.session.kind==='native'&&!a.scheduled

const liveApprovals = `FROM g_budget_risk_authority c
 JOIN g_budgetRiskRules rule ON rule.id=c.rule_id AND rule.revision=c.revision
 JOIN oa_operators owner ON owner.id=c.operator_id AND owner.version=c.operator_version
 WHERE owner.role='owner' AND owner.status='active'`

export async function liveBudgetRiskApprovals(env:Bindings) {
 const rows=await env.DB.prepare(`SELECT rule.id, rule.revision ${liveApprovals}`).all<{id:string;revision:string}>()
 return new Map(rows.results.map(row=>[row.id,row.revision]))
}

export async function budgetRiskCommand(env:Bindings,a:Actor,tx:Transaction,action:string,input:Value):Promise<Row|null> {
 if(!['budgetRisk:save','budgetRisk:pause','budgetRisk:approve'].includes(action))return null
 const reason=text(input.reason,'Budget-risk decision reason')
 const old=input.id?await get(env,'budgetRiskRules',text(input.id,'Budget-risk rule')):undefined
 need(!old||old.revision===input.revision,'Budget-risk rule changed; reload Review',409)
 const engagementId=old?.value.engagementId??text(input.engagementId,'Project')
 let value:Value

 if(action==='budgetRisk:save'){
  const engagement=await get(env,'engagements',engagementId)
  tx.observe('engagements',engagement)
  if(!old)tx.guard('NOT EXISTS(SELECT 1 FROM g_budgetRiskRules WHERE engagement_id=?)',engagementId)
  const metric=input.metric
  need(typeof metric==='string'&&Object.hasOwn(budgetRiskMetrics,metric),'Choose hours, fees or expenses')
  const ownerId=await caseAssignee(env,tx,input.ownerId)
  value={engagementId,metric,threshold:integer(input.threshold,'Threshold percent',1,1000),ownerId,status:'pending'}
 }else{
  need(old,'Choose a saved budget-risk rule')
  value={...old.value}
  if(action==='budgetRisk:pause'){
   value.status='paused'
  }else{
   need(input.confirm==='approve-budget-risk','Confirm the case rule for this exact approved budget')
   const budgets=await all(env,'budgets'), budget=latestBudget(budgets,engagementId)
   need(budget&&budget.id===input.budgetId&&budget.revision===input.budgetRevision,'Approved budget changed; reload Review and approve the current budget',409)
   need(budgetRiskLimits(budget)[value.metric as BudgetRiskMetric]>0,'Set a positive approved budget for this metric')
   const approved=budgets.filter(row=>row.value.engagementId===engagementId&&row.value.status==='approved')
   for(const row of approved)tx.observe('budgets',row)
   tx.guard("(SELECT COUNT(*) FROM g_budgets WHERE engagement_id=? AND status='approved')=?",engagementId,approved.length)
   await caseAssignee(env,tx,value.ownerId)
   value.status='approved'
   value.approval={budgetId:budget.id,budgetRevision:budget.revision,by:a.session.operator.id,at:Date.now()}
  }
 }

 const rule=await tx.record('budgetRiskRules',{...value,reason},old)
 // Installation-local consent is excluded from whole-installation archives.
 tx.sql('DELETE FROM g_budget_risk_authority WHERE rule_id=?',rule.id)
 if(value.status==='approved')tx.sql('INSERT INTO g_budget_risk_authority(rule_id,revision,operator_id,operator_version) VALUES(?,?,?,?)',
  rule.id,rule.revision,a.session.operator.id,a.session.operator.version)
 return rule
}

export async function recordBudgetRiskCrossing(tx:Transaction,rule:Row,engagement:Row,budget:Row,actual:number,previousActual:number,sources:{kind:string;id:string;revision:string}[]) {
 const {approval,metric,threshold,ownerId}=rule.value
 const limit=budgetRiskLimits(budget)[metric as BudgetRiskMetric]
 if(rule.value.status!=='approved'||approval?.budgetId!==budget.id||approval.budgetRevision!==budget.revision||
    reachesBudgetThreshold(previousActual,limit,threshold)||!reachesBudgetThreshold(actual,limit,threshold))return
 const authority=`EXISTS(SELECT 1 ${liveApprovals} AND rule.id=? AND rule.revision=? AND c.operator_id=?)`
 const authorityParams=[rule.id,rule.revision,approval.by]
 const existing=`SELECT 1 FROM g_operationalCases WHERE json_extract(data,'$.budgetRisk.ruleId')=?
  AND json_extract(data,'$.source.revision')=?`
 if(!await tx.env.DB.prepare(`SELECT 1 WHERE ${authority}`).bind(...authorityParams).first()||
    await tx.env.DB.prepare(existing).bind(rule.id,budget.revision).first())return
 const assignee=await caseAssignee(tx.env,tx,ownerId,{allowUnavailable:true})
 if(ownerId&&assignee===null)return
 tx.guard(authority,...authorityParams)
 tx.guard(`NOT EXISTS(${existing})`,rule.id,budget.revision)
 await openBudgetRiskCase(tx,rule,engagement,budget,{actual,previousActual,limit,sources})
}
