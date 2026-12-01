# Atlas Robotics

Atlas is an invented 120-person warehouse-robotics company in Berlin. Its
deployment team staffs customer commissioning and acceptance tests by robot
platform. This example uses synthetic people, sites and receipts.

## Set up the workspace

In a committed business checkout, copy `examples/atlas-robotics/branding.json`
to `src/branding.json` before starting the app. This applies the name and
green accent to the lobby and sign-in. Keep the example as the reference copy
and commit the applied branding with a regenerated source lock in the
business checkout. On first-run setup, choose **EUR** and **Europe/Berlin**
and leave the optional US issuer details empty. Select **EUR** again as the
client’s **Default billing currency** before creating the engagement. The
client form starts at USD even when the workspace reports in EUR.

In **Billing**, find **Invoice presentation settings** and open **Agency
default**. Save this footer in **Document defaults**.

> Atlas Robotics · Warehouse commissioning and site acceptance

Finance can verify the copy on an approved packet's invoice draft under
**Preview invoice and source detail**. Use the preview for the Berlin rehearsal. The legal
issuer form currently supports US addresses.

## Track commissioning certification

1. Under **Access → Custom fields**, define **Robot platform certification**.
   Pick **people**, **single-select**, and **lead-finance** visibility. Enter
   `l200 | Lift L200` and `p400 | Pallet P400` on separate option lines.
2. In **Engagements**, create field technician **Rosa Keller** with **Lift L200**
   and test engineer **Niko Brandt** with **Pallet P400**. The People list shows
   the labels for roles permitted to see the field. Create a customer engagement
   **Nordhafen L200 commissioning**, with Niko as delivery lead and Rosa as a
   member. Add a **Gate 4 acceptance** task for time entry and an unrelated
   engagement as a negative control.
3. Open **Staffing → Search the staffing calendar**. Select **Lift L200** in
   **Robot platform certification equals** and search. The roster shows Rosa
   and filters out Niko. To export the cohorts, use **Review → Custom reports**.
   Save a **utilization** report grouped by **Robot platform certification**,
   open the saved report and download **CSV**. It carries the cohort labels
   and calculated hours. Use an installation archive to keep the underlying
   people records and their revisions.

## Require a useful service note

Under **Time → Set timesheet policy**, set **Minimum note characters** to
`24` and save with the reason **Commissioning logs need a site or station
reference and the work performed**. A technician can save a draft with
**Checked**, but submission requires a note such as **Gate 4, verified L200
pallet handoff**. Other existing policy settings can stay at their defaults.

Follow the [access guide](../../docs/access.md) to grant Rosa **staff**.
In a separate browser session, confirm she can submit her own time on
Nordhafen. Check that she cannot see the unrelated engagement, open Rates or
Billing, approve time, or read the lead/finance certification field. Revoke
the grant and check that her next data request is refused.

## Rehearse maintenance

Use the [backup guide](../../docs/backup-and-restore.md) to verify the archive
and compare it with a re-export from an empty checkout. After setup in that
checkout, reopen Rosa's record and the saved report, confirm the review rule,
and download one restored expense receipt. Check Rosa's access with a fresh
sign-in.

Use the [upgrade guide](../../docs/upgrading-an-adapted-copy.md) to rehearse on
an isolated restore. Preserve the example branding and database settings, and
resolve shared source files before regenerating the source lock.
