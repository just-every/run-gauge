# Changelog

## 0.1.9 (2026-12-31)

In Staffing, the worklog lists each person and booked date that needs a calendar, with committed and tentative hours. Known shortfalls appear separately, including bookings on days with zero hours available. The weekly total includes all bookings. The booked percentage uses only dates with known availability.

Open a Saturday or Sunday to see it in its Monday–Sunday week. Both board views include weekends. Resource managers can see competing hours for people on their roster while private project details stay hidden. Their state response now includes missingAvailability.

Back up v0.1.8 and keep rer 0.2.242, local settings and the migration ledger. No migration is required. On a test copy, check Staffing as a resource manager. Ask a calendar editor to fill a missing date. Hours to confirm should fall while the weekly totals and any separate conflicts stay the same.

To return, stop the test copy and run signed v0.1.8 on an isolated copy of the current data with the same settings. Keep later bookings and calendar corrections. The older worklog lacks the breakdown and the state response omits missingAvailability. Check weekend hours in the daily capacity records before planning.

## 0.1.8 (2026-12-27)

The delivery schedule compares a proposed finish with the approved plan and the original baseline, in working and calendar days. Work is listed by date with links to what it waits for, and repeated names are numbered. Each saved baseline shows its own working days, holidays and dates. A preview opens at the top of the project and changes nothing until you approve it.

Unchanged in the dates column means the start and end dates only. If the holidays or working days changed, the same two dates can hold a different number of working days, so read the duration as well. When two calendars differ, Gauge gives the gap in calendar days only.

Keep rer 0.2.242 and existing installation settings. No new migrations.

To go back, serve v0.1.7 again on the same data and settings. Baselines, approvals, tasks and bookings stay exact. The finish comparison, the links between dependent work and the calendars in the history go away until you update again.

## 0.1.7 (2026-12-27)

Keep exact time intervals through corrections and distinguish weekly recorded, approved and billable effort, the agreement balance and the task forecast.

No new migrations. Keep rer 0.2.242 and existing installation settings.

To go back, serve v0.1.6 again on the same data and settings. Time entries, approvals and history stay exact. The new weekly comparison and balance disappear until you return. While on v0.1.6, do not edit an entry whose start or end falls in the repeated autumn hour, because its form can shorten the interval.

## 0.1.6 (2026-12-12)

Business can now check that the active owner matches the installation before opening Gauge.

Keep your existing settings and data. Rebuild with rer 0.2.242. No database migration is required.

## 0.1.5 (2026-12-06)

- Owners can save their first client from Engagements after setting up Gauge with company answers.

## 0.1.4 (2026-12-05)

- Ordinary installations start with a signed-in project kickoff checklist under Engagements → Delivery templates.
- Explicit company setup can publish the agency introduction, services and contact links and set the workspace currency and timezone.
- Pins @runeditrun/rer 0.2.200.

## 0.1.3 (2026-12-01)

- The signed-in rail, browser titles, client delivery page and proposal document use the installation name from src/branding.json, not Gauge. Long names step down and wrap at whole words.
- Pins @runeditrun/rer 0.2.159, which binds the Business relay (MAIL_RELAY_URL and sender) on deploy.

## 0.1.2 — 2026-11-30

- Release carries the site bundle.

## 0.1.1 — 2026-11-26

Gauge is agency operations for owner-led design, marketing and software agencies of about 5 to 40 people. It runs in your own Cloudflare account.

Gauge prepares hosted installation with a pinned deployment descriptor, Managed mail relay support and provider setup fields. Agency operations include engagements, staffing, time approval, billing and native data export.
