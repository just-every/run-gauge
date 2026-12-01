# Kettle & Crumb wholesale desk

Three vans leave Kingsland before dawn to deliver bread and collect trays. Gauge tracks the cafés, delivery assignments and drivers’ time. The bakery sells bread by the tray and keeps order quantities and GST invoices in its ordering and accounting systems. This rehearsal uses fictional café and driver records.

## Open the bakery installation

In a fresh business checkout, run the following from its root. Substitute the real owner’s mailbox when installing for a business.

```sh
rer install
cp examples/kettle-and-crumb/branding.json src/branding.json
rer run source:lock
rer run source:check
rer setup --owner-email owner@kettle-and-crumb.example
rer dev
```

Open the private owner link on the same machine. On **Finish setup**, choose **NZD**, enter **Pacific/Auckland**, leave the optional US legal billing profile empty and confirm. Check the Kettle & Crumb name in the workspace. Keep the branding file and source lock with the business checkout. Headless startup instructions are in [Run locally](../../RUN-LOCALLY.md#headless-and-proxied-checkouts).

## Bring over the last Clockify round

1. Stop dev with `rer dev --stop`, run `rer preview` here and open its private **RER_OWNER_OPEN** link. In this native owner session, visit `/app/client-projects` to check the terracotta brand and the heading **Your wholesale café account**. A café needs an invitation to see its own shared work.
2. Under **Imports → Clockify move-in**, upload [clockify-detailed.csv](clockify-detailed.csv). The fictional dispatch manager’s closing report for **30 November 2026** shows **39 entries, 09:45:00 worked, 00:00:00 billable**. Use `kc-auckland`, `DD/MM/YYYY`, `Pacific/Auckland` and lead `moana@kettle-and-crumb.example`. Use that day for both dates. In this scenario the manager exported the full day as administrator with rounding off. For a real migration, obtain these controls and confirmations from the source administrator.
3. Preview. Check **39 cafés, 3 people, 39 engagements, 39 tasks and 39 time drafts**. Each café had one 15-minute delivery. Apply the first batch and choose **Continue Clockify import** until **completed**. Download the original from the job and compare it byte for byte with the uploaded file (`cmp` on Linux). Leave those historical drafts held from billing. If the totals differ, resolve the source discrepancy before applying.
4. The original’s **Tags** column supplies dispatch’s reviewed route assignments. The importer retains those tags as evidence. As owner, go to **Access → Custom fields → Define custom field**. Name it **Delivery run**, select **clients**, **single-select**, **finance-only**, leave **Required on creation** clear and give the reason “Group wholesale accounts for dispatch”. Enter one option per line.

   ```text
   isthmus | Isthmus AM
   bays | Bays AM
   west | West AM
   ```

5. On **Engagements**, open each imported café and use **Edit custom values** to set the run from its original row. For scripted entry, use the [per-client command and revision checks](../../MOVE-IN.md#carry-a-reviewed-clockify-tag-into-a-client-field). Each run starts with 13 cafés. Under **Add or change → Client**, create the 40th account, **Maungawhau Counter**, which signed after the export. Choose **NZD** for its billing currency and **Isthmus AM** for its run. The intake form defaults new clients to USD.
6. In **Find a client**, search for `Isthmus AM` and choose **Download matching clients (CSV)**. The opening run has 14 stops including Maungawhau Counter. Bays and West have 13 each. For handover, choose **Download all active clients (CSV)** and check the entire directory against the source and the new account.

   ```sh
   python3 examples/kettle-and-crumb/check-dispatch.py /path/to/gauge-clients.csv
   ```

## Give the team access and close the week

Moana Rangi leads all 39 imported engagements. On **Engagements**, open each delivery job, select the driver named in its Clockify row under the engagement’s assigned people and save. Keep the responsible lead, NZD and Auckland timezone. Imported people need a separate operator grant. Under **Access**, invite the people who need sign-in. Once accepted, use **Assign or revoke Gauge access**, link the active operator to the matching person, select the role and tick **Enabled**. Give Moana **lead** and Pita Lau **staff**. Anika Shah is a relief driver whose runs are assigned before she needs a login. The owner handles dispatch exports.

For a local role rehearsal, run `rer preview --stop` followed by `rer dev` in the same checkout. Open the private dev owner link and open `/signin`. Pick **staff**, then return to `/signin` and pick **lead** to register both local operators. Switch back to the owner. In **Active operator**, select **Dev staff (requires Gauge grant)** for Pita and **Dev assigned lead (requires Gauge grant)** for Moana. Pita can see the assigned Bays jobs and enter time. The finance-only client directory is restricted to the owner and finance. Invitation delivery for real staff is a separate installation step.

Under **Time → Set timesheet policy**, change **Weekly due time** from **17:00** to **09:00**, keep **Monday**, enter “Close last week after the first Monday vans return” and save. Review last week’s drafts after the morning deliveries. Each worker’s timezone sets the cutoff. All three imported drivers use Auckland time. For the 30 November entries, the review queue should show Monday 7 December at 09:00.

## Stop, back up and reopen

Use `rer preview --stop` or `rer dev --stop` for the current mode. Run `rer export --output exports/wholesale.rer` and store the private archive with the matching business source revision. Restart this checkout with `rer dev`. For another machine, install the matching business checkout, copy the private archive into its `exports/` folder and run `rer import --input exports/wholesale.rer --yes` while the destination is empty. Reapply the brand, run setup with the original owner mailbox and sign in again. Recheck the original CSV, the dispatch directory and grants before the next run. [Backup and restore](../../docs/backup-and-restore.md)

In the local handover rehearsal, an empty checkout restored all 40 client IDs and run assignments. The downloaded Clockify original matched the input byte for byte, and all 39 imported entries still showed the 7 December 09:00 Auckland deadline.
