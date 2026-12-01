# Juniper Legal

Juniper Legal is a fictional 25-lawyer employment firm in Toronto. Its operations team opens files for workplace investigations, employment agreements and dismissal disputes. Finance reconciles each file against a matter register and a partner reviews material billing adjustments.

## Start a separate Juniper checkout

Install the seed in a clean checkout on your own business branch. Copy the example's public branding before setup.

```sh
rer install
cp examples/juniper-legal/branding.json src/branding.json
rer run source:lock
rer run source:check
rer setup --owner-email owner@juniper-legal.example
rer dev
```

Use your own owner mailbox outside this example. Open the private sign-in link printed by `rer dev`. On **Finish setup**, select **CAD**, enter **America/Toronto** as the work timezone and confirm the owner. Check the signed-in workspace for the Juniper Legal name. To check the signed-out lobby and **Sign in** in local development, open the private link printed by `rer dev --as signed-out`. Commit the public branding and source lock on the business branch so they travel with the edition.

## Set client-facing invoice wording

Open **Billing → Invoice presentation settings → Agency default**. Juniper uses **Service** for time, **Category** for expenses and turns off **Attach source detail** by default. Enter the following in **Footer and remittance text**.

> Juniper Legal | Please quote your matter reference with payment. Contact your Juniper Legal file team with billing questions.

Use “Juniper Legal client invoice defaults” as the reason and choose **Save document defaults**. This wording appears on new invoice previews and retained invoice documents. Review the entire preview before issuing. Juniper's example assumes a local pre-tax preview, since the seed's agency legal billing profile requires a US address. Leave that profile blank in this example.

## Add a matter reference

1. As owner, open **Access → Custom fields**. Define a field called **Matter reference**, with **Records** set to **Engagements**, **Type** set to **Text**, and **Visible to** set to **Finance-only**. Use “Reconcile bills to the matter register” as the reason. Leave **Required on creation** off so internal work and existing intake paths can still create engagements without a reference. Save.
2. On **Engagements**, create a client with **Default billing currency** set to CAD, then a person to act as responsible lead. A new client's billing currency defaults to USD even if the agency currency is CAD.
3. Create an engagement, such as “Workplace investigation”, with that client, lead and a short agreed scope. Enter the synthetic reference `JL-2026-0042` in the new field. Use only fictional client and matter data when rehearsing.
4. Check the **Matter reference** column in the Engagements table. Search for `jl-2026-0042`, then choose **Download engagements CSV**. The download includes the matching row and its custom field. An unfiltered download is available after **Clear search**.

## Require a second approver for material adjustments

On **Access**, follow **Two-person review limit**. Enter **500.00** in **Review adjustments above (CAD; empty for no limit)**, enter “Partner review for material billing adjustments” as the reason and choose **Save review limit**. Give at least one other person finance authority through a separate operator account. For a local rehearsal, enter once with `rer dev --as finance` to create the local operator. Return as owner, then use **Access → Assign or revoke Gauge access** to give that operator the finance role linked to a separate person. Use the local finance sign-in again to rehearse a second approval.

For an adjustment to an approved billing packet, an absolute change of CAD 500.00 sits at the limit. A CAD 500.01 credit must be approved by another finance operator or the owner. The preparer sees the independent approval status and can cancel the draft. The limit also governs other reviewed finance actions, such as invoice corrections. After saving the policy, check it with both operators before using it on live work.

## Back up and upgrade

Follow the [backup and upgrade guide](../../docs/backup-and-restore.md). Keep the committed Juniper branding with the source revision. Use the whole installation archive to preserve the matter field and its values, the approval limit, the invoice defaults and their history. The engagements CSV is for reconciliation. In the restored checkout, sign in, reopen the matter register with the same search, download the CSV, and check the saved invoice wording and CAD review limit.

The rehearsal used a Juniper installation on Gauge commit `2ff289c`. Its archive restored into an empty checkout of this example with three additional migrations. The restored browser session showed the branded lobby, the searched matter and its CSV. The invoice preview still used the saved footer, and the preparer of a CAD 500.01 adjustment still needed a second approver.
