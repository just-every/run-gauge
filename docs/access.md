Everyone signs in with their own email link. A sign-in alone gives no Gauge access: the owner connects each operator to a person and a role.

## Roles

| Role | Can |
| --- | --- |
| owner | everything, including finance and assigning access |
| finance | rates, costs, billing packets, imports and every engagement |
| lead | approve time and expenses and manage terms, tasks, milestones and staffing on engagements they lead |
| staff | record their own time, expenses and leave on engagements they are assigned to |
| agent | prepare and withdraw proposals only; names no person |

Staff and leads never see private costs or rates.

## Invite and assign

1. **Invite operator** with their **Email** and **Display name**. They receive a sign-in link.
2. Once they accept, **Assign or revoke Gauge access**: choose the **Active operator**, the **Person** they are, and the **Gauge role**, with **Enabled** ticked.

**Current grants** lists who has which role.

## Check a staff account locally

Use a separate browser profile so an owner cookie cannot make a staff check
pass. Open the local `RER_OPEN` link in that profile. Visit
`/auth/dev/enter?as=signed-out` on the same local address to clear the owner
session while keeping access to the local sign-in picker. Click **Sign in**
and choose **Dev staff**. This creates the local operator on first use.
Development suppresses mail.
Back in the owner profile, add the person in **Engagements → People**, add
them as a **member** of the intended engagement, and map **Dev staff** to
that person with the **staff** role on **Access**. A sign-in that has no
Gauge grant shows how to request one.

Reload as staff. Under **Time**, create and submit your own entry on the
assigned engagement. Confirm that an unrelated engagement is absent and check
a direct **Rates** or **Billing** URL while still signed in as staff.
Revoke the grant from the owner profile and confirm the next staff request to
the workspace is refused. For the live team, use the native email sign-in with
the intended operator instead of a development persona.

### Repeat the staff check after a restore

Archives suspend development personas. The person-to-role mapping can still
appear on **Access → Current grants**, even while the persona cannot sign in.
For a local rehearsal, confirm the saved **staff** mapping and reactivate only
the intended persona. In the restored checkout, open the browser console on
**Access** in the owner profile and run the native operator status request.

```js
const operators = await fetch('/auth/operators').then(response => {
  if (!response.ok) throw new Error('Open Access as the owner.')
  return response.json()
})
const staff = operators.find(operator => operator.email === 'staff@dev.localhost')
if (staff?.role !== 'member' || staff.status !== 'inactive') {
  throw new Error('Expected the inactive Dev staff operator.')
}
const response = await fetch('/auth/operator/status', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ operatorId: staff.id, status: 'active' }),
})
if (!response.ok) throw new Error(`Activation failed with HTTP ${response.status}.`)
```

Open a fresh staff session and repeat the assigned-work and billing denials.
For live team access, verify the intended native sign-in and saved grant.
Restore disables provider sign-in, so the owner must configure and verify
that provider again if the installation uses one.

## Revoke access

Save the grant again with **Enabled** cleared. It takes effect on that operator's next request.

## Utilization API keys

A sibling tool such as Easel can read the agency's utilization without anyone's sign-in. Under **Utilization API keys**, enter a **Key label** and choose **Create key**, then copy the key at once: Gauge shows it only this time and keeps only its fingerprint. The key reads the participant count, available hours and approved billable hours for a date range, with no names, rates, costs or pay, and cannot change anything. **Key activity** lists every creation, read and revocation. Choose **Revoke key** to stop it on its next request. Keys never travel in an export.

## Two-person review and grant history

On **Access**, the owner can set **Two-person review limit**: an adjustment (credit or increase) to an approved billing packet above that amount must be approved by an owner or finance person other than the one who prepared it. The preparer sees "Needs an independent approver" until someone else approves or the draft is cancelled. Leave the amount empty for no limit. **Grant history** lists every access change with who made it and when.
