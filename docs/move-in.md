## Clockify move-in

As a Clockify administrator, go to **Reports → Detailed**, select your date range, clear the filters, turn rounding off, and export the CSV with **Full duration**. Record the entry count and worked and billable durations from Clockify for those dates. In Gauge, sign in as the owner and open **Imports → Clockify move-in**. Upload the original CSV and enter the dates, control totals, workspace ID, report viewer’s timezone and date format, and the Clockify email of a person in the report or previously imported from the workspace who will lead the imported engagements. Review the counts, hours and fields retained in the original before applying. Use **Continue Clockify import** until the job is complete. [Clockify’s export instructions](https://clockify.me/help/reports/exporting-reports)

Gauge creates clients, people, engagements, tasks and historical time drafts. Source invoice status is unknown, so Gauge holds the drafts from billing even after approval. The original CSV remains downloadable. Keep the same workspace ID and report timezone for repeat imports. [Format and replay details](https://github.com/just-every/run-gauge/blob/main/MOVE-IN.md#clockify-move-in)

## Harvest and Forecast move-in

Gauge can bring your history across from a Harvest export, so you can try it beside Harvest and keep Harvest until you are sure. Nothing changes in Gauge until you apply a preview you have reviewed.

The importer follows Harvest's documented export format and has been tested with synthetic files only; no real agency export has been through it yet. Compare its totals with Harvest's own reports before you rely on them.

## What you upload

On **Imports**, **Preview source package** takes:

- `clients.csv`, `people.csv`, `projects.csv` and `time.csv` from Harvest, and optionally `forecast.csv` (Project or Team, periods in rows or columns) or an authorized `forecast.json` capture with explicit mappings and archived invoice PDFs;
- a required manifest in JSON that names the account, the currency, the timezone, the column mapping, each project's lead and reviewed members, reviewed dated historical rates per person, and your own client and month totals to reconcile against.

New agencies default to USD. The manifest must declare the package's actual currency, and it must match the agency currency saved during setup. An AUD package is refused by a USD agency with a reason such as “Harvest package uses AUD; agency uses USD.” Gauge performs no currency conversion. Imported engagements, rates and time amounts retain the declared currency; existing historical records keep theirs.

The repository's `MOVE-IN.md` gives every manifest field, and `tests/fixtures/harvest` holds a complete synthetic example.

## Preview, then apply

**Preview** makes no changes. Source time controls keep raw hours separate from exported billing rounding, reconcile billed and unbilled hours and costs, and retain invoice references and source approval/lock flags as evidence. Unknown source values stay visible; these flags never approve or lock native work. It shows the records it found, the client and month totals, the reviewed project members and what it leaves out, and it refuses a package whose totals disagree with yours.

**Apply first bounded batch** applies that exact reviewed preview in small, journaled batches; **Resume bounded work** continues it. Imported time arrives as drafts, to be submitted and approved in Gauge. Imported people get no sign-in or role.

## Change your mind

- **Roll back partial import** reverses an import that has not finished.
- **Undo untouched imported records** reverses a completed import, as long as nobody has edited, approved or billed the imported records since; otherwise it refuses and names what depends on them.
- Importing the same export again reuses what is already there instead of duplicating it.

**Download retained originals and manifest** gives back the exact files you uploaded.

Forecast source periods stay labeled on Imports, including unresolved aggregates and placeholders. Reviewed day distributions are planning allocations, not original daily facts. Team totals overlap project totals and are never added to them. See the [complete manifest and API capture mapping](https://github.com/just-every/run-gauge/blob/main/MOVE-IN.md).


## Toggl Track time history

In Toggl Track, set your profile to **Improved** duration and `YYYY-MM-DD` dates.
As a workspace administrator, open **Reports → Detailed**, clear filters, turn off
rounding, select your date range, and download the CSV with the standard columns.
Record the source row count, worked total and billable total. In Gauge, the owner uploads it under **Imports → Toggl Track
move-in**. Enter the workspace ID from the report URL, the report timezone, and
the source email of the person who should lead the imported engagements. Enter the
report dates and source totals. Preview reconciliation and duplicate lines, then
apply and continue until the import completes.
Keep the same workspace ID, lead and timezone across files. [Toggl Track export guide](https://support.toggl.com/en-us/article/detailed-report-k9bzy2/)

Gauge brings in clients, people, engagements, tasks and time drafts from the
report. The drafts preserve historical durations and billability, and remain
excluded from billing and retainers because the export omits invoice status.
