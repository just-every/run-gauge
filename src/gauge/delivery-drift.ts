import { canonicalJson, sha256 } from '../modules/import-kit/src/d1/index'
import type { Row, Value } from './model'

export const deliveryPlansFor = (plans: Row[], engagementId: string) =>
 plans.filter(p => p.value.engagementId === engagementId).sort((a, b) => a.value.number - b.value.number)

const ref = ({ id, revision }: Row) => ({ id, revision })

/** The plans are approved native versions, ordered from the first baseline. */
export function deliveryDrift(milestone: Row, plans: Row[], today: string) {
 const { status, due, delivery } = milestone.value
 if (status !== 'approved') return null
 const delivered = delivery?.deliveries?.at(-1), decision = delivery?.decisions?.at(-1)
 if (delivered && delivered.id === delivery.currentDeliveryId && delivered.date <= today &&
     !(decision?.deliveryId === delivered.id && decision.outcome === 'rejected')) return null

 const nodeFor = (plan: Row) => plan.value.schedule.nodes.find((n: Value) => n.kind === 'milestone' && n.sourceId === milestone.id)
 const current = plans.at(-1), scheduled = current ? nodeFor(current)?.end : null
 const original = scheduled ? plans.find(p => nodeFor(p)) : undefined
 const baselineDue = original ? nodeFor(original).end : null
 const overdue = due < today, slipped = scheduled && baselineDue && scheduled > baselineDue
 const health = delivery?.health === 'blocked' || delivery?.health === 'at-risk' ? delivery.health : null
 if (!overdue && !slipped && !health) return null

 const reasons = []
 if (overdue) reasons.push(`Due ${due} with no current delivery recorded.`)
 if (slipped) reasons.push(`Approved schedule moved from ${baselineDue} to ${scheduled}.`)
 if (health) reasons.push(`Delivery is marked ${health}.`)
 const evidence = {
  milestone: ref(milestone), due, status: overdue ? 'Overdue' : 'Slipping', reasons,
  plan: current ? ref(current) : null, originalPlan: original ? ref(original) : null,
 }
 return { ...evidence, fingerprint: sha256(canonicalJson(evidence)) }
}
