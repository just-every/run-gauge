# Gauge HTTP API

The app's pages and any agent use the same server handlers. Session API calls need a native Base session cookie; each handler checks the session, operator and Gauge grant itself and repeats the check inside the D1 batch that writes.

## Agency setup and money

The owner completes the first-run form at `/setup`, saving `currency` and an IANA `timezone` with the owner confirmation. New installations default to `USD` and `America/Los_Angeles`. Supported setup currencies are `USD`, `AUD`, `CAD`, `EUR`, `GBP`, `NZD`, `CHF` and `SGD`; each uses two decimal minor units. Setup checks the owner session and origin and saves the choices with first-run completion. This is not a currency-change command for an operating agency.

Money inputs such as `amountMinor`, `costMinor` and `billMinor` are exact integer minor units; rates are minor units per hour. A new client created through `save:clients` defaults to USD. Set `billingCurrency` to the desired ISO code at intake. A client engagement inherits the client’s currency unless explicitly overridden, and scoped bill rate cards inherit the client or engagement currency. Terms, milestones, expenses, approved time economics and billing packets follow their engagement currency. On monetary record editors and packet commands, an optional `currency` input must match the relevant record; a mismatch is refused without conversion. Packet adjustments retain the original packet currency, and reports label amounts with their stored currency and refuse mixed-currency calculations.

The forward migration infers an existing agency's currency from stored monetary records and leaves existing amounts, revisions and approved artifacts untouched. Reporting conversions use the owner-approved dated rates described under `fx:approve` below. Native pre-tax issuance is covered under REPORT-003. Approved packet downloads remain billing-preparation CSVs.

## Reads

- `GET /api/gauge/state?from=YYYY-MM-DD&to=YYYY-MM-DD` returns `{agency: {currency, timezone}, data, capacity, economics, exceptions, correctionReviews, from, to}` filtered to what the caller may see. `data` holds `clients, people, engagements, budgets, tasks, milestones, rates, calendars, leave, staffing, time, expenses, packets, archives, proposals`; each record is `{id, revision, value}`. Rates, costs, packets and archives are empty for anyone but finance and the owner.
- `GET /api/gauge/history/{kind}/{id}` returns earlier revisions with actor, action and time.
- `GET /api/gauge/audit?kind&recordId&actor&action&text&from&to` (GOVERN-005, finance and owner only; others 403) returns `{entries, head, intact, timezone}`: newest 500 matching audit entries, each with `seq`, `at`, `actor` (`id`, `name`, `role`, `personId`), `automated`, `action`, `decision`, `kind`, `recordId`, `previousRevision`, `revision`, `previous` and `result` values, `changes`, `approval`, `policy`, `requestKey`, `references` and its chain `hash`. `action` matches as a prefix, `text` as contained text, and `from`/`to` are inclusive agency-calendar dates. Time favorites are never returned.
- `GET /api/gauge/audit/export` downloads the complete audit (`gauge-audit.json`): every entry in sequence with its hashed fields (`seq`, `at`, `actor`, `role`, `personId`, `requestKey`, `action`, `kind`, `recordId`, `previousRevision`, `revision`, `data`, `reference`), its `hash`, a readable `view`, and the chain `head`. hash = SHA-256 of canonical JSON (sorted keys, no spaces) `{"entry": fields, "previous": prior hash}`, the first entry's previous being `gauge-audit-v1`. Favorites appear as `{seq, kind, withheld, hash}` stubs, so a recipient can still recompute the chain.
- `GET /api/gauge/audit/verify[?seq&hash]` recomputes the chain and returns `{entries, head, mismatches, gaps, unsealed, checkpoint, intact}`; a checkpoint (an earlier export's `head.seq` and `head.hash`) matches only when the chain recomputed from the first entry reproduces it.
- `GET /api/gauge/packets/{id}` downloads an approved packet's CSV (finance); `GET /api/gauge/files/{id}` a receipt (its owner or finance).

## Native vendor costs

Owner and finance use the vendor panel on the engagement page. Native vendor
costs require matching agency and project currencies. They carry no accounting
connection, payment instruction or provider verification.

- `vendor:save` prepares a draft with `engagementId`, the approved `phaseKey`
  when phases exist, `vendor`, `scope`, `poReference`, `amountMinor`, `date`,
  `from`, `to`, `expectedDate` and a `reason`. Draft edits send `id` and
  `revision`. `vendor:approve` separately approves that exact revision with
  a reason under the owner's existing monetary-review limit.
- `vendorBill:save` records `engagementId`, `phaseKey`, the current approved
  `commitmentId` and `commitmentRevision`, vendor bill `reference`,
  `amountMinor`, `date` and a `reason`. The bill date must be within the
  commitment period. Vendor bill references cannot be received twice. Purchase order references are unique across native commitment chains.
- `vendorBill:file` takes the draft bill's `id` and `revision` plus an original
  PDF, PNG, JPEG or text file of at most 1 MiB. It returns the new revision.
  `vendorBill:approve` separately approves and matches that exact original-backed
  revision once, with a reason and the same independent-review rule.
  `GET /api/gauge/vendor-files/{id}` downloads the retained original; current
  owner or finance authority is required on every read.
- Approved records cannot be edited. A new draft with `previousId` and
  `previousRevision` prepares a linked correction of the current approved
  record. A bill correction retains its commitment and cannot predate the
  original. The approved successor replaces only its own chain; original
  records and files remain inspectable. An amount reduction is a signed cost
  delta on the correction date, preserving earlier monthly actuals.

Approved received bills reduce the unbilled commitment remainder once. The
forecast includes actual bills plus that remainder, with exact revision sources
in calculation drills and the captured report CSV. Project, phase, margin and
portfolio totals use the same ledger. Drafts have no effect on costs. Received
unapproved bills appear on the monthly close checklist; an approved close
retains its native vendor sources and signed cost totals. Backdated writes to a
closed period require the ordinary finance reopening.

The native commitment link is mandatory on every bill. Expense costs without a distinct native phase or period,
billable expense budgets and contractor work in the same project, phase and
period are refused instead of silently counted as another cost source.
The same checks run on later native writes and classification changes.
Leads, staff, client recipients, agents and scoped keys gain no vendor costs or
bill-original access. Restore retains records, originals and exact match history
without restoring native sessions or provider authority.

## Native project analyst

`GET /api/gauge/analyst` accepts `question` (1–500 characters), `engagementId`,
`from`, `to`, `compareFrom`, `compareTo`, optional `asOf` (forecast date, default
`to`) and optional `fingerprint` binding the current report inputs. It requires
a live native lead or finance session; bearer keys and agent grants cannot use
it. The same read-only door is available under Review in “Ask about this project”.
The current dates follow the Review period; comparison dates are selected in the
question form. An old fingerprint returns 409 rather than silently reusing a
changed snapshot.

The bounded native calculation recognizes utilization, project margin, time-policy
and billing questions, including ordinary phrases such as “less billable time”
and “losing money”. Questions combining subjects or requesting execution return
an explicit unsupported answer. No data is sent to a model or other provider.

Utilization compares recorded billable seconds against participating people’s
available calendar seconds in two nonoverlapping periods. Margin reconciles
whole-project earned operational value, approved and provisional cost, and actual
and forecast margin. Time-policy review checks visible project entries against
the current entry and notes limits, cites the policy revision, identifies changed
submission policy and distinguishes current findings from historical approval.
A lead’s visible day subtotal never establishes full-day compliance. The ordinary
time submission and approval commands still check all native time.

Billing reconciliation is finance-only: earned operational value, approved
preparation, issued invoices net of credits, recorded receipts and reviewed
source amounts along the approved correction branch remain distinct. Missing
receipts are unknown rather than zero cash, and user-recorded receipts never
establish processor settlement. Draft correction packets do not affect billed
totals. Consolidated packet review shows only lines tagged to the selected project.

Answers include status, scope, snapshot fingerprints and read times, formulas,
exact source kinds, IDs and revisions, explicit missing inputs and limits. Raw
source payloads are omitted. Unknown costs, absent activity and missing capacity
remain unknown. Leads receive permitted project totals and an explicit finance
boundary; private calculations run inside finance’s native session. Agent grants
receive no additional data or authority.

`actions` contains proposed review steps with a label, ordinary review link,
required human decisions and exact source revisions. Questions, suggestions and
review links write nothing. A time correction still requires the authorized
reviewer to reopen the exact approved revision with a reason, then the time owner
or finance edits and resubmits it for ordinary approval. A billing adjustment
still requires finance to choose the exact approved packet and source, supply a
reviewed replacement amount and reason, then separately approve the draft delta.
Locks, immutable originals, independent approval and all existing guards remain.
No correction amount or business cause is invented from an arithmetic difference.

Finance can explicitly retain an immutable margin observation through
`analyst:capture` on `POST /api/gauge/command`, with a unique `key`, `engagementId`,
`from`, `to`, optional `asOf`, the exact current `fingerprint` and a `label` of at
most 120 characters. The Review form calls the same command. Capture is a separate
audited human action; asking never captures. Changed inputs refuse with 409.
Only financial figures, formulas, unknowns, capture metadata and source revision
references are retained; source text, credentials and execution authority are not.

An optional `comparisonSnapshotId` on the analyst question selects a captured
observation for the same project and currency. Margin change reconciles earned
value change minus approved cost change against that exact earlier observation.
The capture time stays visible; an old forecast date never manufactures a past
observation. Missing inputs keep the comparison incomplete. Captured observations
travel with the complete installation archive, while restored sessions confer no
access and no correction is replayed. Current finance authority is required for
every read, capture and comparison, including after revocation or native erasure.

## Utilization keys (CONNECT-020)

The owner creates a read-only utilization key on **Access** (or `apikey:create` with a `label`; owner only, 403 otherwise). The answer and the page show the key (`gauge_util_…`) once; Gauge stores only its SHA-256, and replaying the request key returns the key's `id` without it. `apikey:revoke` with the key's `id` revokes it; the next keyed request answers 401.

`GET /api/gauge/state?from=YYYY-MM-DD&to=YYYY-MM-DD` with `Authorization: Bearer <key>` returns only `{scope: "utilization:read", from, to, participantCount, availableSeconds, knownAvailableSeconds, missingCalendarDays, approvedBillableSeconds, asOf}` for the whole agency. Both dates are required and inclusive, up to one year apart. `participantCount` counts every person record. `availableSeconds` is their net calendar seconds after holidays and leave, or `null` when any participant lacks a calendar day in the window (then `knownAvailableSeconds` and `missingCalendarDays` say how much is known). `approvedBillableSeconds` sums approved, billable client time whose work date, in the entry's own time zone, falls in the window; internal work is never billable. The figures equal the owner's own utilization report; the answer names no person and carries no rate, cost or pay. A key opens no other route (403) except its self-revocation door and cannot change business data. Each create, revoke and keyed read is audited and listed under **Key activity**; export leaves keys out, so a restored installation holds none.

`POST /api/gauge/keys/revoke` with `Authorization: Bearer <key>` revokes only the presented utilization key. No body or request key is required; body fields cannot select another key. Active, unknown and already-revoked keys all receive HTTP 200 with an empty body. Only the first successful revocation is audited, as `key:<label>`. The next read with that key returns 401. Missing/malformed Bearer authentication returns 401; other methods return 405. This is RFC 7009 style idempotent revocation for Gauge's scoped keys, not an OAuth token endpoint.

## Version 1 app API (CONNECT-020)

On Access the native owner creates `appkey:create` with `label`, `operatorId` (an active staff operator with a person) and one supported `scope` (`projects:read`, `projects:read time:write`, `projects:read time:read`, `projects:read time:read time:write`, `projects:read timer:read timer:write`, or `timer:start`), plus `engagementIds` (1 to 100 exact projects currently assigned to that person) and `expiryDays` (a whole number from 1 to 365). Draft reads require the explicitly selected `time:read` permission; previously issued credentials gain no permission. The form defaults to read-only and 30 days, with no projects selected. Later assignments never widen the captured set; reads and writes intersect it with current native membership. A changed grant or operator version requires fresh issuance. Access lists the principal and person identity, exact project identities, permissions, issuing owner, credential and authority versions, issue time, expiry, last use, revocation time and stop reason, plus the latest 50 secret-free credential audit events. Existing credentials issued before finite expiry was recorded stop immediately and require fresh issuance. Expiry refuses the next read or write, including a successful request-key replay; the committing transaction also rechecks expiry. The credential is shown once and stored only as SHA-256. Replaying creation returns its acknowledgement without the credential. `appkey:revoke` takes its `id`. The creating owner must remain an active owner, and the staff operator, operator version and exact staff grant must remain live. Changing that grant invalidates existing credentials; issue a new one after review. Every API request and committing batch checks these conditions. Keys and their hashes never enter installation archives; audit history does.

Send `Authorization: Bearer <app credential>`:

- `GET /api/gauge/v1/projects?limit=50&cursor=&clientId=&q=` returns `{version: "1", projects, nextCursor}` and `Gauge-API-Version: 1`. Projects use the same record shape and field projection as the staff member's native state. Only assigned projects are visible. `clientId` filters exactly and `q` matches the name case-insensitively. Page size is 1 to 100. Follow `nextCursor` until null. A cursor binds the credential, filters and complete visible project snapshot; changed inputs return 409 and require restarting pagination.
- `GET /api/gauge/v1/projects/<projectId>` returns `{version: "1", project}` with the native staff projection. Both the captured project set and current assignment must permit the project.
- `GET /api/gauge/v1/projects/<projectId>/tasks?limit=50&cursor=&q=` returns `{version: "1", tasks, nextCursor}` for task selection on that exact permitted project. It uses native current and historical custom-field visibility. The same page bounds and case-insensitive name filter apply; task cursors bind the credential, project, filters and complete visible task snapshot. A cursor from another resource or a changed snapshot returns 409; malformed cursors return 400.
- `GET /api/gauge/v1/projects/<projectId>/tasks/<taskId>` returns `{version: "1", task}` using the same native task projection. An outside project returns 403; a task outside the selected project or an unknown task returns 404.
- `GET /api/gauge/v1/time?limit=50&cursor=&projectId=&taskId=&from=&to=` requires `time:read` and returns `{version: "1", time, nextCursor}`. It includes only the bound person's own entries in `draft` status on captured, currently assigned projects. Submitted, returned, approved and other-person work is absent. Project and task identity filters are exact; `from` and `to` are inclusive native work dates, each a valid YYYY-MM-DD date, with the end no earlier than the start. An explicitly requested project outside current or captured scope returns 403. The page size is 1 to 100. Cursors bind the credential, filters and complete projected draft snapshot; edits, submissions or membership changes require restarting pagination with 409. Invalid cursors or dates return 400.
- `GET /api/gauge/v1/time/<timeId>` requires `time:read` and returns `{version: "1", time}` with the current native draft identity, revision and staff field projection. Use that revision when posting an edit. Unknown entries, another person's entries, entries outside current or captured projects, and entries no longer in draft status all return the same 404. A read-only draft credential cannot write; a project-only or existing write-only credential cannot read drafts. Revocation, expiry, principal changes and the issuing owner's current authority apply at each read as at every other app door.
- `POST /api/gauge/v1/time` takes the native `time:save` fields and a unique `key` of at most 120 characters (JSON body at most 16 KiB). It creates or edits only that staff member's draft time on a captured, currently assigned project. Existing returned entries are outside this draft-only authority. To edit, send the existing `id` and current `revision`; stale revisions and submitted or approved entries return 409. The same request key replays the original acknowledgement without changing a later revision. Supplied approval status or economics never becomes native approval or finance authority. Native task, custom-field, revision, date, overlap and period-lock rules still apply. It cannot submit, approve, bill or trigger outbound delivery. The acknowledgement matches native command responses. Identical request keys replay one result; changed bodies return 409. Receipts are isolated per credential. An expired or revoked credential returns 401 even for a previously successful request replay; changed native authority returns 403.
- `GET /api/gauge/v1/timer` requires the explicitly issued `projects:read timer:read timer:write` scope. It returns `{version, serverNow, timer}` with millisecond timestamps. The running timer, when visible to the credential, carries `id`, `revision`, `projectId`, `projectName`, `taskId`, `taskName`, `start` and `timezone`. A running timer outside the captured and currently assigned project set is absent from this response and still prevents another start for that worker.
- `POST /api/gauge/v1/timer` requires the same scope and request-key and body limits. Send `action: "timer:start"` with `engagementId`, `taskId`, `service`, `timezone` and optional `billable` and `notes`. Gauge derives the person from the credential and sets the actual start on the server. To stop, send `action: "timer:stop"`, the timer's `id` and `revision`, an explicit `end` instant, `confirmed: true` and a `decision` of `stop`, `keep-idle`, `trim-idle` or `choose-end`. The same native entry becomes a stopped draft. Retrying the exact request after losing connectivity returns its original acknowledgement. A changed request using that key, or a different request against an already stopped revision, conflicts. Later submit and approval remain separate native actions.

This version exposes project and task reads, explicitly selected own draft time reads and writes, and separate desktop and browser timer scopes. The draft-read scope adopts an owner-issued, exact-person, exact-project, read-only-by-default policy pending CT approval. App credentials grant no submission, approval, deletion, billing or outbound authority. Every app use is audited with its credential identity, scope and principal. The audit excludes the secret. Utilization keys retain their aggregate scope. Future API capabilities inherit native authorization, current field visibility, audited request keys and authority-free restore before shipping.

### Browser timer (MOBILE-004)

The owner selects **Browser timer — start own timer** in **Access → App credentials** and supplies the staff operator, exact assigned projects, expiry and 1–20 exact HTTPS issue hostnames. Enter hostnames separated by spaces, commas or newlines in Access, or pass an array of strings as `issueHosts` to `appkey:create` with `scope: "timer:start"`. Jira can use an agency tenant or a self-hosted hostname. Use `linear.app`, `github.com` and `app.asana.com` for the other supported providers. The owner can revoke the credential from the same screen.

Workers can download **Gauge Browser Timer** from **Time**, unzip it, and choose **Load unpacked** in Developer mode at `chrome://extensions` or `edge://extensions`. In the toolbar popup, choose **Set up Gauge Timer**, enter the Gauge web origin and the credential, and grant access to that Gauge host. On a permitted issue, reopen the popup, choose the project and task, and start the timer. **Time** shows the linked issue and the usual **Stop timer** action. The extension uses the active tab's issue URL when invoked. It discards query strings and fragments and collects no page content.

The browser credential opens only the routes below. The options and start routes accept JSON bodies up to 16 KiB.

- `GET /api/gauge/v1/browser-timer` returns the credential’s permitted `issueHosts` for popup setup.
- `POST /api/gauge/v1/browser-timer/options` takes `issueUrl` and returns the permitted assigned projects. Add `engagementId` to return that project's tasks. Choices carry only `id`, `revision` and `name`. The request returns 403 for an unrelated page, an unavailable host or a project outside the credential or current assignment.
- `POST /api/gauge/v1/browser-timer/start` takes `issueUrl`, `engagementId`, `projectRevision`, `taskId`, `taskRevision` and a `key` of up to 120 characters. It starts the bound staff member’s ordinary persistent timer and records the canonical issue URL on the draft. The timer uses the worker’s saved timezone, the approved phase service or Delivery, and native billability defaults within the project and task rules. Native timer overlap, revision and time-lock rules apply. Retrying the same start returns the original acknowledgement while authority is live. A revoked or expired credential returns 401, including for a replay. The browser timer credential can only start the timer. Stop it in Gauge Time or with the desktop client if it has its own credential for the same worker and project.

An unknown task and a task outside the selected project both return 404. Installation archives preserve the time entry and its issue link. A restored installation requires a freshly issued browser timer credential.

Signed outbound events use the existing owner-reviewed `providerJob:queue-webhook` and `providerJob:dispatch` doors described below: no unattended subscription is enabled. Event identity, exact bytes, HMAC-SHA-256 signature, source revision, delivery history and controlled redelivery remain bound to the exact native owner release. The provider custody journey verifies the signature independently and refuses stale signed workflow results without writing.

## Commands

`POST /api/gauge/command` with `Content-Type: application/json`, the app origin in `Origin`, and a body `{action, key, ...input}`. `key` is a unique request key: repeating it with the same body returns the first outcome. Success returns `{id, revision, saved: true}`; a refusal returns `{error}` with 400, 401, 403, 404 or 409. Record updates and decisions send the record's current `id` and `revision`.

People use `save:{clients|people|engagements|budgets|tasks|milestones|rates|calendars|leave|staffing}`, `budget:approve`, `milestone:approve`, `time:save`, `timer:start|stop|recover`, `time:submit|return|approve|correct`, `expense:save|file|submit|return|approve`, `packet:create|approve|cancel|adjust`, `import:preview|create|resume|rollback|undo`, `grant` and `apikey:create|revoke` (owner). The same actions are available through the page forms at `/app/action`.

Timer recovery (TIME-006) binds the running timer's `id` and `revision`. Use `timer:stop` for a stop today in its work timezone. For a confirmed actual stop, `timer:recover` takes `mode: "keep"` or `"split"` and `end` (an ISO instant with an explicit UTC offset). Keep saves one draft on the start work date. Split saves contiguous drafts at each crossed midnight in the timer's work timezone in one transaction, keeping the original ID for the first draft. `mode: "discard"` removes the running timer and returns its ID with `revision: null`. Retrying the same request and key returns the original acknowledgement. A different request for the old timer revision is refused.

Rate cards (RATE-002, finance only): `save:rates` takes exactly one of `engagementId` (project card), `clientId` (client card, with an optional `role` for a client-role card), `role`, `personId`, or none (service card, which needs a named `service`); plus `service` (`*` for all), `effective`, `billMinor` (agency currency), optional `costMinor` (declared USD per hour; person, role and service cards only), optional `overtimeAfterSeconds` with `overtimeBps` (10000–30000), and optional `writeDownBps` (0–10000). `rate:entry` with an unapproved time entry's `id` and `revision` sets `billRateMinor`, optional `writeDownBps` and a `reason` (a blank `billRateMinor` clears it). `rate:withdraw` with a card's `id`, `revision` and a `reason` records an immutable withdrawal: the card leaves precedence for later pricing (explain, new approvals, forecasts) while frozen approvals keep it. `GET /api/gauge/rates/explain?personId=&engagementId=&service=&date=` returns the precedence, every matching card version at each level, and the bill and cost cards that apply. Approved time `economics` freeze `rateId`, `rateLevel`, `entryOverride`, `costRateId`, `costLevel`, `costCurrency`, `costKind` (`w2-loaded` or `1099-contract`), `overtimeSeconds`, `overtimeRateMinor`, `standardBillMinor`, `writeDownBps`, `writeDownMinor`, `billMinor` and the `precedence` trace. Engagement `economics` report `costByCurrency` buckets; when `otherCostCurrencies` is non-empty, `costMinor` is null and `knownCostMinor` is the engagement-currency subtotal.

Billability targets (REPORT-002, owner or finance only; 403 otherwise): `target:set` takes `scope` (`person` with `personId`, or `role` with the people-profile `role` text), `percent` (0–100, up to two decimals, stored as `basisPoints`) and `effectiveFrom` (YYYY-MM-DD). Targets are never rewritten; a later one supersedes from its date. `GET /api/gauge/state` returns `performance` (`asOf` = last report date, `byPerson`, `byRole`, `byClient`, `byPeriod` by calendar month): approved, billable and nonbillable seconds, `availableSeconds` (null when a calendar is missing; always null for clients), `utilization` (billable ÷ available), the `target` in force (person before role) and `variancePoints`. For finance each group's `money` lists one bucket per currency with `standardMinor` (frozen approved bill amounts of billed entries), `billedMinor` (current approved packet amounts after corrections), `writeOffMinor`, `realizationPercent`, `effectiveRateMinor` (per hour, half up), `unbilledStandardMinor` and `missingBillRate`; other viewers get `"Restricted to finance"`. Each figure has a `performance:` lineage entry and a report CSV row.

Agency profile (SETUP-001): the owner alone sends `agency:profile` with `legalBusiness`, `addressLine1`, optional `addressLine2`, `city`, `state` (US code), `postalCode` (ZIP), optional `einReference` (`12-3456789`), `fiscalYearStartMonth` (1–12) and a `reason`, plus the current profile `id`/`revision` once one exists (stale 409, others 403). State shows the owner the whole profile, finance everything but the EIN, and others nothing. `fx:approve` (owner only) takes `currency`, `rate` (up to six decimals, one unit of that currency in the agency currency), `effective` date, `source` and `reason`; a rate effective before the currency's latest approved rate is refused (409). Finance or the owner reads `fx:consolidate` (optional `from`/`to` work dates): per currency the approved time and expense value, the rate/date/source used per conversion, `consolidatedMinor` (null with `missingRates` until every currency has an approved rate). `import:preview` of a package in another currency needs `manifest.currencyPolicy: "keep-source-currency"` and reports `currency`, `agencyCurrency` and `currencyPolicy`.

Two-person review (GOVERN-001): the owner alone sends `approval:limit` with `reviewAboveMinor` (agency-currency cents, or `""`/`null` for no limit) and a `reason`, plus the current policy `id`/`revision` once one exists (stale revisions 409; others 403). Finance sees the policy in state as `approvalPolicies`. `packet:approve` on an adjustment packet whose absolute `totalMinor` is strictly above the limit, or whose currency differs from it, refuses its preparer (`createdBy`) with 403; another owner or finance person may approve. Grant changes are kept in `g_grant_audit` and listed on Access.

`import:preview` and `import:create` take `package: {manifest, files, archives?}` as described in [MOVE-IN.md](MOVE-IN.md). Detailed time may instead use `package.workbook: {base64}` with exact `manifest.timeWorksheet`, omitting `files["time.csv"]`; the multipart door takes `time.xlsx`. Worksheet values share CSV mappings/controls/source identities and retain binary originals and worksheet/row locations. Formula, conflicting time format and size refusals happen before writes (see MOVE-IN.md). The offline manifest must declare the package's actual `currency`, matching the saved agency currency; there is no default for an omitted manifest currency. A mismatch returns 400 with a reason such as `Harvest package uses AUD; agency uses USD. No currency conversion is performed.` Preview returns the reviewed fingerprint, counts, totals, `timeSources` (source IDs with artifact/worksheet pointer/row locations), memberships, omissions and package without writes; create requires that `fingerprint` and returns the bounded import job. Imported engagements, rates and source time amounts retain the declared currency.

## Clockify Detailed Report import

The native owner sends `import:clockify:preview` with a `package` containing `filename`, `base64` (the exact CSV), `workspace`, `timezone`, `dateFormat` and `leadEmail`. Supply inclusive `from` and `to` dates in YYYY-MM-DD, independent `entryCount`, `worked` and `billableDuration` totals in HH:MM:SS, and attest with `administrator: true` and `unfiltered: true`. The [move-in guide](MOVE-IN.md#clockify-move-in) lists the required CSV columns and limits.

Preview returns the fingerprint, field coverage, findings, duplicates and counts without creating native records. `import:clockify:create` takes the same package, the reviewed `fingerprint` and a request `key`. It creates the job and applies its first batch. `import:clockify:resume`, `import:clockify:rollback` and `import:clockify:undo` take the job `id`, current `fence` as `revision` and a request `key`. The same request returns its original checkpoint. `import:clockify:read` takes the job `id`.

`GET /api/gauge/imports/{id}` returns the retained original and settings. Add `?format=clockify-csv` to download the exact original CSV.

## Client and contact workspace (SETUP-002)

Finance and the owner keep the client workspace with `save:clients` beside `name` and the cash terms: `legalName`; `contacts` (an array of `{role: "billing"|"project", name, email?, phone?}`, or lines `role; name; email; phone`); `addresses` (`{purpose: "billing"|"legal"|"project", line1, line2?, city, region?, postalCode?, country}` or lines `purpose; line 1; line 2; city; state; postal code; country`, country a two-letter ISO code, `US` when blank); `taxId` (a reference such as an EIN); `exemptions`, `poNumbers` and `tags` (arrays or comma-separated); `poRequired`; and `externalIds` (`{system, id}` or `system:id`, comma-separated; systems are lower-cased short names). A field left out keeps its saved value. An external identity, recorded or an import source, belongs to one active client (409 otherwise). Other roles read only the client name in state and history.

`GET /api/gauge/clients?q=` (finance and owner; 403 otherwise) returns `{query, clients: [{id, revision, name, legalName, matches, engagementIds}]}`: PO numbers, tags and external IDs (`system:id` or the bare ID) match whole and case-insensitively, names, legal names and contact names or emails by contained text; `matches` names `po`, `externalId`, `tag`, `name` or `contact`. Merged duplicates are never returned. The Engagements page offers the same search (`/app/engagements?clientSearch=`).

Owner and finance can download the active directory at `GET /api/gauge/clients.csv`. Add a URL-encoded `?q=` to export the same matches as Find a client, including displayed custom values. A search with no matches returns just the header. Omitting the query exports all active clients.

`client:merge` (finance and owner) takes `survivorId`, `survivorRevision`, `duplicateId`, `duplicateRevision` and `reason` (the page form sends `survivor` as `id@revision`), and `terms: "survivor"|"duplicate"` whenever the two clients' payment terms, approved days late or collection probability differ (409 otherwise). A duplicate with client rate cards in force is refused until `rate:withdraw`. Every engagement and opportunity of the duplicate moves to the survivor as a new revision; the survivor keeps its scalar fields (filling empty ones from the duplicate) and gains the duplicate's contacts, addresses, exemption references, PO numbers, tags and external identities; the duplicate keeps `merge: {into, reason, terms, by, at}` and refuses new work, edits and a second merge. Each changed record is audited as `client:merge`.

## Engagement register

`GET /api/gauge/engagements.csv?q=` downloads the current engagement list for a native owner or finance session. The optional query accepts up to 200 characters and matches a case-insensitive substring of the engagement name, client name or displayed active custom-field value. An empty query includes all engagements. Each row includes the engagement ID and one column per active engagement field. Names that collide with another column include the field ID. This report carries display labels and formats. Use the installation archive to recover exact typed values, reference IDs, definitions and history.

## Agent preparation

The owner invites an operator for the agent, has it accept, then on **Access** grants it the `agent` role with no person. In local development the `agent` dev persona (`rer dev --as agent`) is such an operator once granted. An agent may send only these two actions; anything else answers 403.

`proposal:prepare` body: `{kind, engagementId, assumptions, evidence: [{source, summary}] (1–20), plan}`

| kind | plan | Who decides | Approval creates |
|---|---|---|---|
| `time` | `{personId, taskId, service, start, end, timezone, notes, billable, ambiguity?}`; instants are ISO with a UTC offset, at most 24 hours | that person | their own draft time entry (they may confirm a different `start`, `end` or `billable`) |
| `staffing` | `{alternatives: [{personId, from, to, dailySeconds, rationale}] (1–5)}`; always tentative | engagement lead or finance (`choice` selects the alternative) | a tentative staffing allocation |
| `billing` | `{title, sources: ["time:ID", "expenses:ID", "milestones:ID"]}`; each must be approved, unallocated and (for time) carry hourly terms and a bill rate | finance | a draft billing packet, approved separately |
| `change-order` | `{mode: "hourly"|"fixed", amountMinor, effortSeconds, roundingSeconds, brief}` | engagement lead or finance | a draft change-order budget version, approved separately |

`proposal:withdraw` `{id, revision}`: the preparing agent withdraws an open proposal.

People decide with `proposal:approve` `{id, revision, choice?, start?, end?, billable?}` or `proposal:decline` `{id, revision, reason}`. A decided proposal cannot change; it keeps `decidedBy`, `decidedAt`, the reason or `effect: {kind, id, revision}`, and its history.

An owner assigns an agent with `grant` `{operatorId, role: "agent", enabled: true, purpose, engagementIds: [ID]}`. `purpose` is exactly one of `time`, `staffing`, `billing`, `change-order` (AGENT-001–004). No person is attached. The owner narrows or revokes through the same door (`enabled: false` revokes without resupplying scopes), or on Access. Legacy unscoped grants start disabled. Each change increments the grant version; existing open proposals require fresh preparation. The granting owner must remain active with owner authority. Every request and committing batch rechecks that authority.

The agent's reads come from `GET /api/gauge/state`, its Review page, and visible record history. All other Gauge read doors are refused. Each purpose uses the closed field allowlists in `src/gauge/agent-data.ts`: common client name, engagement identity/membership/timezone, task context, person name/timezone and its own same-purpose proposals; time adds approved time and work calendars; staffing adds availability, leave duration (no reasons) and scoped staffing; billing adds approved time, expenses and milestones without amounts; delivery exceptions add those work and scheduling sources and non-amount budget context. Resourcing can consider agency people and availability, but no other engagement's allocations or work. Undeclared kinds and fields stay absent, including rates, credentials, private contact details and finance amounts. Derived reports use only this projection.

Evidence items are quoted `{source, summary}` data. A native citation adds `record: {kind, id, revision}`, validated against the agent's purpose and engagement visibility. Quoted instructions never become plan fields or commands. Proposals capture source kind/id/revision and relevant set membership at preparation, including automatic dependencies (work, calendars, allocations, rates, packets and terms as applicable). Decisions recheck these and the original agent grant in the committing transaction. Changed, added, withdrawn or erased inputs refuse the decision as stale; revoked agents' proposals remain readable with "Agent revoked" and no approval. Refusals change no business record or receipt; GOVERN-005 records only the reason class and proposal revision. Ask the agent to prepare a fresh proposal.

## Opportunity pipeline (SALES-001)

Leads manage their own opportunities; finance manages all. `save:opportunities` takes `name`, `clientId`, `ownerId` (person), `stage` (`discovery`, `qualified`, `proposal`, `won`, `lost`), integer `probability` (0–100 percent), proposed `from`/`to` dates, `services`, `amountMinor`, `demandSeconds`, and optional `engagementId`. Updates bind `id` and `revision`. Won requires 100%, lost 0%; only won work may link to a same-client, same-currency engagement the actor manages. An engagement links to at most one opportunity. The engagement page and current state show opportunity history and pipeline totals.

`pipeline` groups totals by explicit currency. Open weighted value rounds each opportunity’s amount × probability half-up to cents; open demand remains tentative whole seconds outside signed staffing. Booked backlog is agreed value before billing: the latest approved engagement budget, or its linked won value when no budget is approved, plus unlinked wins. Linked opportunity and approved terms count once. Lost opportunities contribute neither. For finance, `billedMinor` is the pre-tax total of native invoices issued on or before the report's as-of day on engagements that carry booked value (`billedInvoices` lists them) and `backlogMinor` is `bookedMinor − billedMinor`, which equals `bookedMinor` while nothing is issued and is negative when billing exceeds it; both are `null` for leads, who never read invoice amounts. No cash completion is implied.

## Won work becomes an engagement (SALES-004)

Finance or the owner sends `opportunity:convert` with a won opportunity's `id` and `revision`. One batch creates a client engagement (the opportunity's name and client, its owner as lead, agency currency and zone, `opportunityId`), a draft `fixed` budget whose `amountMinor` is the won value and `effortSeconds` the won demand (approve it with `budget:approve`), and one open resource request per comma-listed service over the inclusive won dates; it sets the opportunity's `engagementId` and `conversion: {engagementId, budgetId, resourceRequestIds, unplacedSeconds, convertedAt, convertedBy}`. Demand splits evenly by service and then by date in whole seconds rounded down; `unplacedSeconds` is what did not divide. Converting again returns the same engagement. Other roles get 403; an opportunity that is not won gets 409.

Resource demand (RESOURCE-005, finance only): the state read's `demandForecast` (null for everyone else) gives `baseline.months` with `committedSeconds`, `unfilledSeconds`, `wonSeconds`, `committedDemandSeconds`, `tentativeSeconds`, `weightedPipelineSeconds`, `employeeCapacitySeconds`, `contractorCapacitySeconds`, `committedFeesMinor`, `committedCostMinor`, `marginMinor` and `weightedPipelineFeesMinor`, plus `incomplete`, `unplaced` and `scenarios`. Finance sends `save:demandScenarios` with `opportunityId` (an open opportunity), `name`, `reason`, `costPerHourMinor`, optional `delayDays` (0–366) and optional `supply` `{type: 'hire'|'contractor', label, from, to (required for a contractor), dailySeconds}`; updates bind `id` and `revision` while the scenario is a draft. The owner sends `demandScenario:approve` with `id` and `revision`; approved scenarios are immutable and each carries `months` and a `delta` (capacity, demand, fees, cost, margin) against the unchanged baseline.

## Report calculations and exports (REPORT-005)

State responses include `asOf` (ISO timestamp), `fingerprint` and `lineage`. Each calculation carries its numeric value (exact cents or seconds), currency, formula, contributing source IDs/revisions and already-permitted source values including frozen rates and approvals. Missing rates or calendars produce an incomplete `null` total and an explicit known subtotal, never a zero total. Finance economics also exposes `knownCostMinor` and `knownBillableMinor`; `costMinor` and `billableMinor` are null while their sources are incomplete. Source visibility follows the caller; restricted global time is not disclosed in lineage.

On Review, Engagements, Staffing and Billing, open **Report calculations and sources**, choose a calculation and inspect its source revisions. `GET /api/gauge/report.csv?from=YYYY-MM-DD&to=YYYY-MM-DD&fingerprint=...` downloads figures and source rows with formulas, currency, approval evidence, reporting window and as-of timestamp. The fingerprint binds the current visible inputs and figures, excluding the read timestamp: any changed input or permission refuses the old snapshot with 409 so the person refreshes before exporting. Native authority is checked on each download; exports carry no inaccessible costs, rates or leave reasons.

## Scheduled versus actual utilization (RESOURCE-004)

`save:engagements` accepts `type: "client" | "internal"` (default `client`). Internal work requires no `clientId` and an `internalCategory` of `admin`, `sales`, `training`, `PTO` or `other`. Type cannot change after creation. Internal time and allocations cannot be billable; time approval freezes declared labor cost without requiring commercial terms. Internal engagements cannot have commercial budgets, milestones or billing packets.

`save:staffing` also accepts `service` and `billable`. Existing allocations with no service remain explicitly `Unspecified`; absent billability means billable client work and nonbillable internal work. `save:calendars` accepts `holidays` as an array or comma-separated list of dates inside its coverage. A listed holiday removes the working-day hours before leave is deducted; no public-holiday policy is inferred.

The dated state response includes `utilization.byPerson`, `byService`, `byProject` and `details` (person/project/service). Each row compares committed scheduled seconds, separately labelled tentative seconds, all stopped recorded seconds, submitted seconds awaiting approval, and approved seconds, with billable subsets and recorded-minus-committed variance. Its capacity denominator counts each participating person once for the complete requested window, after their holidays and leave; a missing calendar makes it unknown. Work numerators include only the caller's permitted records. Each ratio states `numeratorSeconds`, `denominatorSeconds` and `percent`; zero and unknown denominators produce `percent: null`. Billable/capacity and approved-billable/committed-schedule ratios stay distinct, and a second schedule ratio explicitly includes tentative hours.

On Staffing, **Scheduled versus actual utilization** has independent date and grouping controls, source links, daily calendar explanations and an export bound to that exact dated snapshot. Utilization figures and their permitted source revisions also appear in the ordinary report calculations CSV.

## Skills and resource requests (RESOURCE-001)

Finance edits a person's `skills: [{name, proficiency}]` (integer 1–5), `team`, `location`, `role` and `employmentType: "employee" | "contractor"` with `save:people`. Omitted profile fields retain their saved values. The form accepts skills as comma-separated `UX:4, Research:3`; duplicate names are refused case-insensitively. Staffing managers share the agency skills catalogue and profiles; rates and costs remain private to finance.

`save:resourceRequests` creates or revises an open role placeholder with `engagementId`, `role`, `skill`, `minProficiency`, `from`, `to`, `dailySeconds`, `service`, `billable` and optional `team`, `location`, `employmentType` filters. Dates are inclusive and every date carries demand. The caller must be finance or that engagement's lead. Internal requests cannot be billable. Open requests represent unfilled demand without booking a person.

`GET /api/gauge/resources/{id}` searches the agency roster by skill/proficiency and the request's filters. It returns the request revision, feasible `candidates`, qualified-but-`unavailable` people and an opaque `fingerprint`. Each candidate's dated net hours deduct holidays, leave and every competing committed allocation, including work the lead cannot open. Missing calendars or any daily shortfall prevent approval. Responses expose no private competing project IDs or leave reasons. Finance additionally sees exact declared cost at each requested day's effective person/service rate, rate versions and missing-rate dates; missing cost is null, never zero. Other roles receive no cost or rate fields.

`resource:fill` takes the open request's `id`, `revision`, the chosen `personId` and search `fingerprint`. It recalculates eligibility, refuses changed inputs, fences all observed availability and profile revisions plus concurrent inserts, and atomically marks the request filled, creates one linked committed allocation and adds the person to the engagement's members. The usual request key makes exact replay safe; independently keyed competing approvals cannot fill twice. Filled requests retain approval identity and history. Ordinary staffing edits preserve their request link; callers cannot inject one.

The dated state response includes manager-scoped `data.resourceRequests` and `resourceDemand`: per-engagement unfilled seconds plus named staffing seconds equals total demand. Filled requests count only through their named allocation. Staffing's **Skills and resource requests** panel exposes the same create/search/approve workflow and demand reconciliation.

## Portfolio schedule changes (RESOURCE-002)

Staffing's calendar searches person names, roles and skills case-insensitively; its Week and 5 weeks controls retain dated daily/weekly allocations. Managers see global availability totals, with only permitted project bars and leave details. Custom person fields added by SETUP-004 must join this search before shipping.

`staffing:preview` takes a booking `id`, `revision` and `operation`. A `move` takes `personId`, `from`, `to` and preserves the inclusive number of dates. A `split` takes `splitDate` and `secondPersonId`; the original person retains dates before the split and the second receives the remainder. Daily seconds, service, billability, commitment and resource-request link remain intact. Preview does not write: it returns normalized `input`, proposed `parts`, global daily capacity (after holidays, leave and competing projects), separate tentative demand, unknown-calendar and overbooking warnings, unfilled demand and an opaque `fingerprint`. Private competing source IDs and leave reasons are excluded.

`staffing:apply` takes the same normalized input plus the fingerprint and a request key. Only finance or the project's lead may apply; it rechecks every observed revision and concurrent insert in the committing batch, retains the original history, adds new assigned members, and saves a split atomically. Changed inputs refuse with 409; exact replay acknowledges the original result. The person explicitly accepts any displayed capacity warnings.

## Task execution and recurring work (DELIVERY-001)

`save:tasks` creates or edits a task under its engagement lead or finance. In addition to `engagementId`, `name` and `remainingSeconds`, it accepts `estimateSeconds`, `assigneeId` (an engagement member or lead, optional), `parentId` (same-engagement task, optional), `status` (`todo`, `in-progress`, `blocked`, `done`), `priority` (`low`, `normal`, `high`, `urgent`), optional inclusive `from`/`to` dates, `billable`, and `checklist: [{id, label, done}]`. Hierarchies cannot cycle or exceed ten levels. Effort is each task's own work, not a roll-up of its children. Internal tasks are nonbillable. Time retains its required same-engagement task; expenses accept an optional `taskId`, enforce the same boundary, and preserve an omitted existing link.

A root may set `repeatEveryDays` (1–366 calendar days, 0 for once) and `repeatUntil` (inclusive last start date); recurring work requires start and due dates. Completion commits the next occurrence and its descendant tasks (up to 50) atomically, shifts dates by that interval, resets status and checklist progress, restores estimated remaining effort, and retains predecessor/successor links. Request receipts and exact revisions prevent duplicate or stale completion. A completed occurrence with a successor cannot reopen; its recorded time and expense links remain on the original occurrence. No scheduled job or external delivery is implied.

`task:progress` accepts `id`, `revision`, `status`, optional `remainingSeconds`, and `completedItems` (the exact list of completed checklist IDs). The current assignee or engagement lead/finance can apply it; it cannot change assignment or task terms. Done sets remaining effort to zero. The Engagements page exposes list, board and Mine views using `taskView=list|board|mine`, `taskClient` and `taskProject` filters, progress forms, source history and permitted recorded-time totals. Mine means the signed-in person's assignments. Costs remain finance-only under the ordinary state and history handlers.

## Daily/weekly timesheets and period policy (TIME-003)

On Time, select Day or Week, a period start and your person (finance can enter time for people). The grid shows net available, recorded and missing hours per day and separate draft/returned/submitted/approved actual seconds. Missing calendar capacity is unknown. Expand a day to enter its actual start/end clock times, explicit work timezone, task, service and notes. Recent-task copy and favorite reuse prepare defaults only; no interval, source identity, approval or economics is copied. The ordinary manual interval and persistent timer remain available.

`time:favorite` takes `personId`, `name`, `taskId`, `service`, `timezone`, `billable` and optional `enabled` (default true); edits bind `id` and `revision`. Retire with `enabled: false`. Favorites stay private to their person; only the owner may act for another person through finance Time. Ordinary owner state does not list other people's favorites; selecting `sheetPerson` explicitly on `/app/time` loads that person's templates. Leads and other finance users cannot read another person's favorite via state or history. The BASE-002 archive preserves favorites and histories.

`time:bulk-submit` accepts 1–50 `entries: [{id, revision}]`. Every entry must be the caller's (or entered by finance), stopped, draft/returned and unlocked. A stale, inaccessible, running or locked item refuses the entire batch. Request receipts retain exact replay behavior.

### Calendar evidence inbox (TIME-005)

A native operator linked to a worker can upload a private `.ics` snapshot on Time. Each inbox accepts up to ten sources, with up to 100 events and 256 KiB per file. Gauge reads past, standalone events up to 24 elapsed hours with UTC, known IANA `TZID`, or floating times in the worker’s timezone. Events need a timed end or an hour/minute/second duration. The inbox reports skipped events, including recurring, all-day, free or canceled events, events with repeated UIDs in the file, and ambiguous or nonexistent local times. It keeps the filename, up to 200 characters of each title, and the source clock span and timezone. Other calendar fields, including descriptions, locations, attendees and alarms, are discarded with the raw upload. The inbox shows the longest unrecorded part of each event in the worker’s work timezone and flags possible multiple engagements named in the title.

Native `POST /api/gauge/command` accepts multipart `calendarEvidence:upload` with `file` and a request `key`. The review page identifies each suggestion and source revision. `calendarEvidence:confirm` takes `id`, `revision`, `suggestionId`, `suggestedStart` (epoch milliseconds), `workTimezone` as shown in the review, `actualDurationSeconds`, `engagementId`, `taskId`, `service`, an explicit `billable` boolean and optional `notes`. The worker’s timezone determines the draft’s work date and applicable locks. Confirmation uses ordinary time-entry checks and consumes the suggestion in the transaction creating the draft. Other users see only the saved work and opaque source references according to existing time access. `calendarEvidence:withdraw` takes the exact source `id` and `revision`, removes its evidence and blocks unused suggestions. Confirmed drafts remain available for ordinary review.

`calendarEvidence:dismiss` takes the source `id`, its current `revision` and the `suggestionId`. The worker can dismiss an irrelevant suggestion from Time. Dismissal removes that suggestion, advances the source revision and creates no time entry.

Installation archives include retained inbox records. Restore requires a fresh native sign-in and keeps the inbox scoped to the uploading operator and worker profile. An exited worker’s calendar sources are included in the owner’s erasure preview and use evidence retention measured from upload.

`time:policy` lets finance save the singleton policy with `lockThrough` (inclusive YYYY-MM-DD, or null to reopen all) and mandatory `reason`; updates bind its returned `id` and `revision`. An empty installation starts unlocked. Policy history records the actor, date, prior cutoff and reopening reason. A running timer in the affected period prevents locking. The cutoff uses the start work date in each entry's explicit timezone, or an imported date-only entry's stated work date. Edits check both old and proposed dates. Save, timer, submit, review, historical correction and agent-confirmed time use the same fenced policy; import application and reversal check it atomically with their native writes. No finance bypass exists: reopen with a reason first, then use the ordinary audited correction and renewed approval. Original actual duration, approver and frozen billing rounding remain in revision history, and billed-source immutability remains enforced.

## Delivery dependencies and baselines (DELIVERY-002)

`delivery:preview` accepts `engagementId`, `previousId` (null for the first baseline), `operation: "baseline"`, and `plan: {calendar: {weekdays: [1,2,3,4,5], holidays: ["2026-11-26"]}, nodes: [...]}`. Each node has an agency-local `id`, `kind` (`phase`, `task`, `milestone`), `sourceId` (existing same-project task or milestone, null for a phase), `name`, `start`, `durationDays`, `predecessors` and `staffingIds`. Durations count working days, inclusive; milestones take one. Finish-to-start edges advance to the next working day, respecting every declared minimum start. Cycles, duplicate references and cross-project sources/bookings refuse. The bounded graph supports 100 nodes and a three-year date horizon.

For a delay, send `operation: "delay"`, the latest `previousId` and `revision`, `nodeId` and `delayBusinessDays` (1–366). Preview returns the calculated schedule, real critical-path slack, source date changes, and global daily capacity for linked bookings. Bookings preserve inclusive calendar duration and move by the node's calendar-date offset; private competing projects and leave reasons are excluded, while unknown calendars and tentative totals remain explicit. Preview writes nothing.

`delivery:approve` takes the returned `input`, `fingerprint`, `acceptEffects: true`, a reason and request key. The ordinary engagement lead/finance authority applies. It atomically fences observed inputs and concurrent inserts, updates task dates, milestone due dates and linked booking dates, and appends one immutable baseline. A stale preview refuses all effects; exact replay acknowledges the original approval. Milestone price, commercial authorization and issued artifacts stay fixed; prior baselines and source revision histories remain available. `/app/engagements?edit=...` exposes the same plan, Gantt, dependency table, preview, approval and prior-baseline inspection. BASE-002 includes every baseline.

## Recurring retainer terms and periods (RETAINER-001)

The owner saves `agency:calendar` with `previousId` (null initially), `weekdays` (0 Sunday–6 Saturday), explicit `holidays` and a reason. Each saved calendar is append-only; previously approved retainer terms retain their own calendar snapshot.

`retainer:preview` uses the existing engagement budget-manager authority (lead for that engagement, or finance; ct approved 19 October 04:33Z). For commercial terms send `engagementId`, `operation: "terms"`, optional `previousId` for a new version, and `terms: {name, frequency: "monthly"|"quarterly"|"annual", unit: "value"|"hours", allowance, services: [...], consumes: "all"|"billable"|"nonbillable", proration: "calendar"|"working", start, end: null|date, renewal: "automatic"|"manual", noticeDays, currency?}`. Value allowance is integer currency cents; hours allowance is seconds divisible by 60. Currency must match the engagement. A working-day term requires the owner's saved agency calendar.

The inclusive `from`/`to` preview window (up to 366 days, default the start date) selects complete overlapping commercial periods; it does not shorten entitlement. Calendar anchors are the first of the month, quarter or year. Only contractual start/end prorate entitlement: allowance × active calendar/working days ÷ full-period days, rounded half up once to cents or whole minutes. A manual renewal permits the initial period and previews its next renewal decision date; automatic renewal permits subsequent periods until the inclusive end. Notice dates subtract the stated calendar days.

`retainer:approve` takes the preview's returned `input`, `fingerprint`, reason and request key. It fences all observed versions/inserts and appends commercial terms and separate immutable period records. Later versions start after all saved periods; prior versions/periods remain unchanged. To open further periods, preview with `operation: "periods"`, `retainerId`, `from` and `to`, then approve that fingerprint. Exact replay and reopening saved periods create no duplicates. This is a reviewed period door; RETAINER-005 owns future scheduled invoice drafting.

Manager state includes `retainerBalances`: eligible approved time is selected by work-start date, case-insensitive eligible service and the terms' billability choice. Hours consume actual whole seconds; value consumes frozen approved bill value. Draft/submitted/returned work is excluded. Missing or restricted approved bill value produces null consumption/remaining and named unknown sources. Entitlement, consumption and remaining figures have source/formula lineage and appear in the ordinary calculations CSV. `/app/engagements?edit=...#retainers` exposes these same forms, previews, period records and version history. Value consumption retains existing finance-only approved-economics visibility; leads receive unknowns when those source amounts are restricted. Staff/agents receive no terms, periods, balances or their histories; RETAINER-003 retains its staff/client statement, pending-work and adjustment obligations. BASE-002 carries calendars, terms and periods with their source records.

Retainer-covered time is listed as `retainer billing held` and refused by ordinary hourly packet creation/approval and agent billing preparation, including future automatic periods not opened yet. RETAINER-002/005 must supply reviewed overage/scheduled billing eligibility; existing approved artifacts remain immutable.

Timesheet policy and review (`TIME-004`): `time:policy` takes an exact policy `id/revision`, audited `reason`, optional inclusive `lockThrough`, and `review: {dueWeekday: 0..6, dueTime: "HH:MM", minimumNotes, maxEntrySeconds, maxDaySeconds, reviewLevels: 1|2, separation, serviceBillability: {service: boolean}}`. Omitted `review` preserves it. `time:delegate` takes `engagementId`, `delegateId` (a person with an active lead/finance grant), inclusive `from/to` and `reason`; only that engagement's lead creates or revokes (`time:revoke-delegate`, exact `id/revision`, reason). Native `time:approve` records each exact review; two levels require lead/delegate then independent finance and freeze economics only on the last decision. A changed policy requires return and resubmission. State includes visible `timeReview` flags, weekly local due dates and whole-calendar-day review ageing; the lead's delegate picker contains only eligible reviewer names.

In-app timesheet reminders (`FOLLOWUP-001`) appear on Time and Review and in state as `timesheetReminders`. The hourly scheduler opens one submission nudge per worker and Monday-start week with overdue draft time, based on the configured deadline in that worker's timezone. It also checks the latest due week for workers with no entries and available time after holidays and approved leave. Submitted entries appear for active dated delegates or the engagement lead. A single-level review can fall to finance when neither is eligible, and a second review goes to independent finance. Returned entries stay with the worker through editing until resubmission. Reminders reflect current entries and assignments and clear as entries reach final approval.

Specialist boundaries (`BOUNDARY-001`): finance calls `handoff:prepare` with `recipient`, `purpose` (`accounting` or `payroll`), audited `reason` and `sources: [{kind: "time"|"expenses"|"packets", id, revision}]`. It fixes the exact approved snapshot. `GET /api/gauge/handoffs/:id` downloads the immutable CSV and exposes its SHA-256 in `x-gauge-artifact-sha256`; it never sends it. `handoff:record-result` takes exact handoff `id/revision` and either a JSON `file` or `result: {handoffId, artifactHash, lines:[{id,status:"accepted"|"rejected",reason?,currency,amountMinor,durationSeconds}]}`. Every exported line appears once with the exact quantities (including null unknown amounts); rejected lines need a reason. This is an immutable user-recorded receiver result, not independent provider verification or a financial source mutation. State/history/artifact access requires current finance authority.

## Retainer closes and adjustments (RETAINER-004)

Finance/owner sends `retainer:close` with a period `id`, `revision` and `reason` after its end in the agency timezone. Earlier periods must be closed first. One immutable `retainerCloses` record preserves statement, outgoing FIFO state, rules/calendar and source revisions; there is no reopen.

`retainer:adjust-prepare` takes the closed period `id`/`revision`, `reason`, and `kind`: `late` with `sourceId` of approved work missing from the close; `waiver` with positive `quantity` (seconds for hours, cents for value) no greater than its unwaived original billable overage; `refund` with `amountMinor`; `pause` or `cancellation` with declared external credit `amountMinor`; or `renewal` with the next base-allowance `quantity` and declared external charge `amountMinor`. The destination is the earliest later open period in that family. The acknowledgment names a `retainerAdjustments` row whose preview shows `nextAllowance`, `nextRemaining` and signed `cashDeltaMinor`. Preparation affects projections only. `retainer:adjust-approve` binds that adjustment `id`/`revision` and the exact current inputs; stale previews require `retainer:adjust-cancel` (with reason) and a fresh preparation. Posted late work consumes next-period FIFO once. A pause removes next base entitlement and holds overages; cancellation also zeroes later open entitlements and blocks new periods until renewal. Existing carried lots retain their original rules.

Cash is an external adjustment record, never payment/refund execution, invoice correction or settlement confirmation. Waiver cash uses the frozen original price, as the difference between rounded cumulative waived amounts before and after approval (splitting never over-credits); the other cash effects are finance-declared. Above the GOVERN-001 limit, another active finance/owner must approve; allowance changes count at the original overage price (value changes use cents), and an unpriced allowance needs an independent approver whenever a limit exists. New close/correction records expose only hour-unit information to leads/staff, and staff source links remain their own. Existing lead commercial setup rights remain unchanged. BASE-002 includes these business records and their history in the archive.

Committed forecast (FINANCE-006, finance only): `GET /api/gauge/state` returns `forecast` (`null` for other roles) as of `asOf=YYYY-MM-DD` (default: today in the agency timezone). Each engagement carries `basis` (`hourly`, `fixed` or `retainer`), `actualFeesMinor`, `etcFeesMinor`, `eacFeesMinor`, `tentativeFeesMinor`, `eacFeesWithTentativeMinor`, the matching cost fields, `marginMinor`, `months[]` (committed fees and cost with separate `tentativeFeesMinor`/`tentativeCostMinor`), `unpriced[]`, `incomplete[]` and `complete`; `totals[]` stay per currency and `pipeline[]` lists the `+ weighted pipeline` addition by month. Lineage ids `forecast:<engagementId>:<field>` give each figure's formula and source rows. `save:budgets` accepts optional `expenseBudgetMinor` and `expenseDate`.

Project margin (FINANCE-001, finance only): `GET /api/gauge/state` returns `margin` (`null` for other roles) on the same as-of day as `forecast`. Each engagement carries `approvedCostMinor` (frozen approved time cost + approved expenses), `provisionalCostMinor` (submitted time at the cost rate effective on its work date + submitted expenses), `earnedValueMinor` (FINANCE-006 actual fees, `earnedLabel` operational value, not recognized revenue), `billedMinor` (native issued totals when present, labelled invoiced; otherwise approved preparation packets net of adjustments), `creditsMinor` (negative adjustment deltas, already inside billed), `paidCashMinor` (dated user-recorded receipts, or null with "No payments recorded"), `remainingTaskSeconds`, `committedFutureSeconds`, FINANCE-006 `etcFeesMinor`/`eacFeesMinor`/`etcCostMinor`/`eacCostMinor`, `actualMarginMinor` and `forecastMarginMinor`. A figure with an unknown source is `null` beside its `known…Minor` subtotal and its `costUnknown`, `feesUnknown`, `provisionalUnknown`, `actualUnknown` or `forecastUnknown` sources. Lineage ids are `margin:<engagementId>:<field>`.

Revenue and cash forecast (FINANCE-002, finance only): `GET /api/gauge/state` returns `cash` (`null` for other roles) on the forecast's as-of day. `months[]` carry per `currency` and `month`: `revenueMinor` (FINANCE-006 committed fees), `tentativeMinor`, `pipelineMinor`, `invoicesMinor` (expected invoices), `openMinor` and `expectedMinor` (cash on terms × collection probability), `historicalOpenMinor`/`historicalExpectedMinor` (with approved days late), `rangeLowMinor`/`rangeHighMinor`, `pastDueMinor` and `complete`. `engagements[]` list `items[]` (source, invoice date, receipt date, cash month, historical date), `termsLabel` (`Net N` or `Net 30 assumed`), `daysLate`, `daysLateApprovedBy`, `collectionPercent`, `bookedRevenueMinor` and `backlogMinor`. `issuedReceivables` shows native open totals per currency, or `None issued`; `recordedCash` labels manual receipts while pending/settled processor amounts remain unverified. Finance sets `paymentTermsDays`, `daysLate` and `collectionPercent` (0–100, default 100) with `save:clients`; other roles never read them. Lineage ids are `cash:<currency>:<month>:<invoicesMinor|expectedMinor|historicalExpectedMinor>`.


## RECOVER-001 native recovery comparison

The native owner’s Review flags approved client milestones with no current delivery when their due date has passed in the agency timezone, an approved schedule has slipped from its first baseline, or delivery is marked at risk or blocked. `case:open-recovery` takes the warning’s milestone `id`, `revision`, `driftFingerprint` and request `key`. It binds the current native sources and opens an owner-managed case with a comparison as its next action, due in 24 hours. Reopening the same warning returns the active case.

To compare from a case, add `caseId` and `caseRevision` to `recovery:baseline`. The first project must be the case’s project and both projects need approved delivery plans. Carry the case reference and captured digest into `recovery:preview`. If a plan or another captured input changes, capture a fresh baseline from the same case.

Native owner and finance sessions can compare two client projects from Review without preparing or adopting a financial scenario. `recovery:baseline` takes `{asOf, projectIds: [firstId, secondId]}` and returns a digest and exact source revisions. `recovery:preview` takes that response plus one to five `alternatives`. Every alternative has an `id`, `name` and optional `schedules`, `staffing`, `tasks` and `scopes` lists. A schedule selects the latest delivery plan by `id` and `revision`, then either a `nodeId` and `delayBusinessDays` or explicit `starts: [{nodeId, start}]`. A requested start that violates its predecessor or calendar is refused. Staffing selects exact future committed booking revisions and a replacement `personId` or `dailySeconds`; tasks select exact future open-task revisions and `remainingSeconds`; scope selects exact engagement revisions and the proposed `scope` text. Unallocated remaining effort keeps financial comparisons incomplete. Unsupported change kinds refuse.

The comparison returns both projects' baseline and candidate dates, dated global loads, native forecast margins and expected-cash months, per-project and combined cash deltas, assumptions, unknowns and required decisions. A refused alternative is never offered. Missing native pricing, dated capacity, entitlement or currency conversion prevents a qualified offer. Money remains integer minor units per currency; expected collection is not settlement. Retainer demand uses native entitlement and FIFO rules in memory. No comparison writes staffing, terms, invoices, payments or an approval.

Capacity excess returns an exact cost key, seconds, currency, amount and native rate revisions. Listing that exact cost under the alternative's `capacityCosts` permits only a conditional offer requiring separate lead acceptance; the labor cost is already inside FINANCE-006 and is never added twice. `commercialChanges: [{key, amountMinor, reason}]` explicitly names each returned client-date or commercial exception. Known change amounts must match. An unknown commercial price remains a human proposal and keeps the offer incomplete. These declarations authorize no lead decision, client acceptance, change order, invoice, collection or recovery execution. Changed sources require a new captured baseline. Agent grants, read-only accountants, staff, leads and API keys gain no access to these private comparisons.

## RECOVER-002 native staffing confirmations

A native project lead or owner uses the Staffing recovery confirmations panel
on Review to replace one future committed booking on its existing inclusive
dates and exact seconds per day. Only a worker with an active native Gauge grant
can receive the offer. The offer appears on the worker's Review page even if
the worker has yet to join the project.

- `recovery:staffing-preview` takes `bookingId`, `bookingRevision` and `workerId`
  (the worker's native operator ID). It checks committed project staffing
  against dated capacity across all projects, along with native forecast
  inputs and commercial exceptions. It returns the exact terms and a
  `fingerprint`, plus `previousId` when a worker previously refused that booking.
  Preview writes nothing. Both staffing preview and the two-project recovery
  comparison refuse to reassign a worker the hours that worker refused.
- `recovery:staffing-offer` takes the same selection and current `fingerprint`.
  The lead's approval creates one open offer for the booking. It expires when
  the first offered date begins in the project timezone.
- `recovery:staffing-respond` takes the offer's exact `id` and `revision`, plus
  an `outcome` of `confirmed` or `refused` and a `reason` for refusal. Only the
  named worker can answer. A replacement after refusal needs a feasible preview
  and a separate approval.
- `recovery:staffing-apply` takes the confirmed offer's exact `id` and `revision`.
  The project lead or owner rechecks current feasibility against the approved
  project sources. Changes elsewhere matter when they affect the project's
  dated capacity or forecasts. The same batch updates the booking and gives
  the confirmed worker project access. Ordinary staffing edits, moves and
  splits honor open offers and refusals on overlapping dates of the same booking. To abandon
  an open or stale offer, use `recovery:staffing-withdraw` with the current
  `id`, `revision` and `reason`.

All writes take the usual request key. Offers, replies and applications retain
revision and audit history in `staffingRecoveries`. Installation archives
retain these records and require fresh native sessions after restore. This
route delivers offers inside Gauge and applies the native staffing change.

## FINANCE-003 project scenarios

Native finance/owner sessions use `POST /api/gauge/command`; leads, staff, agents and utilization Bearer keys cannot use this door. Leads keep the ordinary project-scoped delivery and staffing doors.

1. `projectScenario:preview` takes `{asOf, changes: [...]}` for 1–20 alternatives with unique `id` values. A staffing change is `{type: "staffing", id: bookingId, revision, personId, effectiveFrom}` (`type` may be omitted for existing clients). The inclusive replacement begins after `asOf`, inside the original booking, preserving its end, daily quantity, service and commitment. Existing delivery-baseline bookings use their schedule door first.
2. A rate change is `{type: "rate", id: "reviewer-chosen-alternative-id", card: {...}}`. `card` has the native RATE-002 scope, service, effective date, bill and optional declared cost fields. The effective date is after `asOf`, with no active duplicate scope/date and no implicit FX. Every matching future staffed project is compared; frozen actuals and prior cards remain unchanged. Cards may include native `writeDownBps`, `overtimeAfterSeconds` and `overtimeBps`. These change prospective billing, not labor/payroll cost. Exact allocation seconds consume a person’s daily threshold across projects: approved raw seconds first, then committed bookings sorted lexically by engagement id and staffing id, then tentative bookings. Tentative work never changes committed prices; internal, nonbillable and unpriced allocations count toward the threshold. Premium hourly rate, ordinary/premium segments and the subsequent write-down round half up to cents. Actual approvals retain approval-order semantics and frozen economics. A selected replacement can make a person rate applicable to its future work.
3. A deadline change is `{type: "deadline", id: latestDeliveryPlanId, revision, nodeId, delayBusinessDays}`. It reuses DELIVERY-002's calendar, dependencies and booking offsets. Only changed source work starting after `asOf` can move; milestone commercial amounts and approvals remain intact. Adopted dates become a new native delivery baseline. Alternatives changing the same source refuse; compare them separately. The combined comparison window is at most one year.
4. Preview writes nothing. The response contains `baseline`, `scenario`, per-project `deltas`, exact `changes`, `alternatives`, `asOf`, `from`, `to`, `basisDigest` and `fingerprint`. Each side has per-project FINANCE-006 forecasts, FINANCE-002 expected cash (not collected cash), global capacity/utilization for affected people, and `dates` per affected project: finish date and task, milestone and staffing dates. Alternative details contain the normalized rate card or native delayed schedule and source changes. Unknown financial comparisons are null with incomplete sources; unknown calendar capacity is null. Amounts stay per currency.
5. `projectScenario:prepare` takes that input and `fingerprint`, `name`, `reason`, `key`; it stores an immutable scenario and returns an id/revision acknowledgement. Preparation changes no live business records. Finance reads snapshots in `state.data.projectScenarios` and their native history door; other roles receive no scenario records or history.
6. `projectScenario:preview` with `{id, revision, asOf, selectedIds: [alternativeId, ...]}` compares only explicitly selected prepared alternatives. No empty, duplicate or foreign selection is allowed. Changed baseline inputs require a new preparation. Use the resulting subset fingerprint for approval.
7. `projectScenario:adopt` takes that selected input plus `fingerprint`, `reason`, `key`. The as-of date must be today's agency date. It atomically applies the selected staffing portions, scope/remaining effort/replacement terms, rate versions and deadline effects, updates affected memberships, and retains the comparison, effects, human actor/time/reason and prior prepared revision. Unselected alternatives and approved actuals stay unchanged. Concurrent edits/inserts, different request-key content and repeat adoption refuse; exact-key replays return the original acknowledgement. No invoice, payment or external action occurs.

8. A scope change is `{type: "scope", id: engagementId, revision, scope, allocations?: [{id: bookingId, revision, effectiveFrom, dailySeconds, service?, billable?}], tasks?: [{id: taskId, revision, remainingSeconds}], terms?: {mode, amountMinor, effortSeconds, roundingSeconds, reason, expenseBudgetMinor?, expenseDate?}}`. Scope is explicit native remaining work, never an inferred percentage. Booking quantities change only on inclusive dates strictly after `asOf`; prior portions are preserved. Tasks must be open and start after `asOf`; their dates stay unchanged. Terms are an approved new whole-budget version on human adoption; old terms remain. A billing-mode change refuses when approved actuals exist, preserving their revenue classification. Existing approved fixed milestones cannot be reduced/erased through replacement terms; an increased unscheduled fixed fee remains incomplete rather than creating cash. Splitting delivery-baseline bookings uses the schedule door first. Scope and other alternatives that edit the same source must be compared separately. Other projects whose overtime fees change are included even without a source edit. Future BUDGET-002, RETAINER-005, SALES-002/005 and INVOICE-001/004 records inherit scenario comparison/adoption before shipping.

## Versioned deliverable proofing (DELIVERY-004)

On an engagement, assigned project members and native finance can upload and annotate milestone images. Each proof command takes a unique `key`, the `engagementId` and its `projectRevision`, the `milestoneId` and its `milestoneRevision`, and the current proof record `revision`. For the first upload, pass a blank proof revision. The proof record is keyed by milestone ID and appears in authorized state and history as `deliverableProofs`.

- `proof:upload` takes a multipart `file` (PNG or JPEG, up to 512 KiB) at `/api/gauge/command`. Each upload appends a new numbered revision with immutable bytes.
- `proof:annotate` takes an `imageId`, `note`, and `x`, `y`, `width` and `height` as integer percentages. Coordinates start at the top-left corner and the rectangle must fit inside the image. Annotations remain within the project team and stay on the selected revision.
- `proof:release` takes an `imageId` and `reason`. The owner or assigned lead can release one exact revision per milestone to currently invited project clients. A later upload starts private. Releasing another revision replaces the previous client-visible image and preserves the release history.

Each milestone supports up to 30 image revisions and 100 annotations. Changing the project client hides the old release from the new client until the owner or assigned lead explicitly releases a revision for that client.

The client project API returns the released images under `deliverableProofs`. `GET /api/gauge/deliverable-images/:milestoneId/:imageId` serves an attachment, or a raster preview with `?preview=1`. Both modes recheck the native session, project scope and, for clients, current invitation and exact release.

## Milestone delivery and recorded client decisions (DELIVERY-005)

The engagement lead or finance posts `milestone:health|issue|dependency|deliver|decision` with the milestone's exact `id`, `revision` and request `key`. State and the ordinary milestone history door retain `value.delivery`; authority and revisions are fenced again at commit. Staff, other projects' leads and agents cannot write. Reserved/billed sources cannot be changed through these commands: cancel a draft first or use linked billing correction.

- `milestone:health`: `health` (`healthy`, `at-risk`, `blocked`) and `reason`.
- `milestone:issue`: `name`, `ownerId` (person), `mitigation`, `status` (`open`, `resolved`), `reason`; optional `itemId` updates an existing issue, retaining previous values in revision history.
- `milestone:dependency`: `name`, `contact`, `due` (YYYY-MM-DD), `status` (`pending`, `received`), `reason`; optional `itemId` updates a dependency. Each milestone supports 100 issues and 100 dependencies.
- `milestone:deliver`: `date` (YYYY-MM-DD), `reason` describing delivered work. Appends an immutable snapshot of health, issues, dependencies and commercial fields; at most 100 deliveries. Dates cannot precede the prior delivery.
- `milestone:decision`: exact latest `deliveryId`, `outcome` (`accepted`, `rejected`), named client `contact`, `date` on/after delivery, and `reason`. One decision per delivery; exact-key replay is idempotent. A later decision requires a new delivered snapshot. Each decision stores the recorder's native identity and name, server time and `notice`: `recorded by <person>, not confirmed by the client`. Until CLIENT-001 ships this is a person's record of the client's response, never independent client confirmation.

Health, issue, dependency and draft commercial edits invalidate current delivery acceptance. A new delivery needs its own decision. Milestone commercial approval, recorded acceptance of the current delivery, and finance's separate packet preparation/approval remain distinct. Both existing and new milestones require recorded acceptance before new packet preparation. Delivery or acceptance alone produces no packet or invoice. Whole-installation archives carry the milestone's delivery data and history; restored installations still require fresh native authority.

`milestone:authorize` (DELIVERY-005) takes an approved milestone’s `id`/`revision` with current recorded acceptance. Owner or finance only; the acceptance recorder cannot authorize it unless acting as owner, labelled “One-person approval by owner”. Authorization binds the exact delivery, is audited, and is invalidated by delivery changes. Packet preparation and approval require this authorization. Rejection creates an open issue owned by the engagement lead, linked to the rejected delivery. The bounded exact-delivery review below supplies direct client confirmation; CLIENT-001 retains the full scoped project portal.

## Portfolio profitability (REPORT-001)

Finance/owner state and Review return `portfolio`: `projects`, grouped `rows`, and monthly `trends`, with date-scoped earned value, approved burn and operational margin, whole-project budget/EAC, known subtotals and missing sources. Query `portfolioGroup=firm|client|project|team|service|lead|person`, `portfolioClient`, `portfolioProject`, `portfolioLead` and `portfolioPerson` (record IDs), `portfolioTeam` and `portfolioService` (exact names), plus inclusive `from`, `to` and agency-local `asOf`. Filters select whole engagements; team/service cohorts can overlap and are non-additive. Currencies never mix. Report CSV takes the same options and fingerprint; stale inputs refuse 409. Other roles receive `portfolio:null`. SETUP-004 adds permitted custom-field dimensions before shipping.

Retainer `terms.feeMinor` is an optional finance-only integer cents per full period, separate from allowance. Blank/unset means unknown, zero is an explicit zero fee. Each immutable version and saved calendar determine calendar/working-day proration; cumulative half-up cent rounding supplies earned-through-as-of and month differences for opened periods. Finance-forecast/margin include earned fees and the unearned remainder; cash assumes the full prorated fee once in advance on the active period start, labelled not issued until RETAINER-005 supplies its schedule. Leads cannot set/read fees; a lead’s future commercial version preserves its hidden existing fee. State, preview/input, history, pages, CSV and audit use the existing finance boundary.

`portfolio.labor` supplies additive approved labor and expense costs by current worker team, recorded service (expenses explicitly unassigned) and currency. Every source counts once; `portfolioLabor:` lineage drills retain frozen approval costs and name unknown amounts. Commercial project fees are not allocated and this view claims no team/service margin.

Scope54 additions: team/service/person cohorts are labelled “Engagements involving X”; Firm deduplicates engagements. `portfolio.labor.rows` carries `seconds`, `laborCostMinor`, `expenseCostMinor` and `hourlyBillableMinor` (frozen hourly-engagement bill value only). `unattributedFees` keeps fixed and earned retainer fees in their source currency, without allocation to teams/services. Every measure has a `portfolioLabor:` or `portfolioFees:` drill and CSV source rows. Retainer fee earning retains the contractual version’s working-day fee basis, including its saved workweek and holidays.

## Native invoice-to-paid reporting slice (REPORT-003, partial)

Finance sends `invoice:issue` with an approved ordinary packet's `id`/`revision`, `issueDate`, `dueDate`, `billTo`, `remitTo` and `reference`. This creates one immutable sequentially numbered pre-tax invoice with exact source/client/PO/terms snapshots; due date must equal issue date plus saved client Net N (Net 30 assumed only when unset). A required PO must match a saved client PO. Retainer sources and correction packets cannot issue through this slice. No send, tax calculation, payment link or accounting sync occurs.

Finance corrects an issued invoice only with linked documents (INVOICE-004). `invoice:credit` binds invoice `id`/`revision`, `type` (`credit`, `discount` or `write-off`), `date`, `reason` and `lines` as `[{line, amountMinor}]` (or one `line` and `amountMinor`), crediting each invoice line at most its billed amount and never more than the invoice still owes; it issues a `CN-` numbered credit note. `invoice:void` binds an unpaid, uncredited invoice's `id`/`revision`, `date`, `reason` and `reissue` as `[{line, amountMinor}]`, each at most its original line; it voids the invoice and, when anything is reissued, issues a new invoice on the same packet. A correction whose reduction is above the owner's review limit is `pending` until another owner or finance person sends `invoice:correction-approve` with its `id`/`revision`; `invoice:correction-withdraw` withdraws a pending one with a `reason`. The original invoice and its sources never change or return to billing; corrections are finance-only and pre-tax.

`receipt:record` (finance/owner) binds `clientId`, three-letter `currency`, `date`, positive integer `amountMinor` and a unique external `reference`; a reference identifies one receipt across every client receipt and every direct invoice receipt. `receipt:allocate` binds the receipt `id`/`revision`, `invoiceId`, `date` and positive `amountMinor`: the invoice must belong to the receipt's client and currency, the date may not precede the receipt or the invoice, and the amount may not exceed the invoice's open amount or the receipt's unapplied balance; it records one ordinary payment naming the receipt, once per receipt per invoice, and concurrent allocations cannot exceed either balance. Unapplied balances never reduce an invoice's open amount. `invoice:dispute` binds invoice `id`/`revision`, `date`, `amountMinor` (at most what is open) and `reason`; one dispute is open per invoice. `invoice:dispute-resolve` binds the dispute `id`/`revision`, `outcome` (`rejected`, `withdrawn` or `credited` with an issued credit note's `creditId`), `date` and `resolution`. A standing dispute changes no invoice amount or aging bucket; it is excluded from expected cash and listed apart (FINANCE-007).

`payment:record` binds invoice `id`/`revision`, `date`, positive integer `amountMinor` and unique bank receipt `reference`. Exact-key replay does not record twice; concurrent receipts cannot exceed the full outstanding amount. A receipt cannot precede issue or change currency. These are manual records, never processor-verified settlement. `invoice:promise` binds invoice `id`/`revision`, positive `amountMinor`, promised receipt `date` and `reference`; immutable later promises supersede earlier ones. The current promise moves up to its stated amount of the remaining open balance, without adding days late; a past promised date is broken and returns its open amount to the as-of month. Invoice and receipt records are finance-only in state/history, audit, lineage and CSV. Review excludes future-dated issues/receipts until their inclusive as-of day, removes issued sources from WIP, and keeps issued open plus recorded receipts equal to issued totals per currency. Billing provides both commands as ordinary forms.

## Receivables aging, client receipts and disputes (INVOICE-006)

`GET /api/gauge/receivables?asOf=YYYY-MM-DD&clientId=...` is for finance/owner under a current native session. Both parameters are optional: `asOf` defaults to today in the agency timezone, and omitted `clientId` includes every immutable issued client identity. It returns `invoices` with frozen client names, numbers, revisions, dates, dated receipt references and exact `invoicedMinor`, `paidMinor`, `openMinor`, `daysOverdue` and `agingBucket`; `clients` and `totals` aggregate separately per currency. It includes only invoices issued and receipts dated through the inclusive as-of day. Current means due today or later; overdue buckets are 1–30, 31–60, 61–90 and 91+ calendar days after the frozen due date. Paid invoices remain with zero open amount. Merged client records do not rewrite issued client identity.

Download `/api/gauge/receivables.csv` with the same filters and the returned `fingerprint`. Changed dated inputs return 409 and require a fresh read. CSV row types are `invoice`, `receipt`, `credit`, `void`, `client total` and `aging`; sum only one row type at a time. Invoice rows include cumulative paid amounts; receipt rows itemize those same allocations. Every row names its currency, and all amounts are integer minor units. JSON/CSV are internal statement preparation: no client delivery or provider settlement is claimed. INVOICE-004 credit notes and voids issued through the as-of day reduce each invoice's open amount (`creditedMinor`, `voidedMinor`; invoiced = paid + credited + voided + open) and itemize as `credit` and `void` rows. Client receipts (`receipts`: client, date, reference, `amountMinor`, `allocatedMinor`, `unappliedMinor`, each allocation) and disputes (`disputedMinor`, `dispute` on each invoice) are in the same report and CSV (`client receipt` rows; sum only one row type at a time). Other roles receive 403, signed-out requests 401; scoped utilization keys cannot use this door.


### Review reminder drafts (INVOICE-007, partial)

`/app/review#invoice-follow-up` lists issued invoices with an open overdue
balance for native finance users and the owner. It uses today in the agency
timezone and starts follow-up one calendar day after the invoice's frozen due
date. A standing dispute or the latest payment promise through its promised day
holds the whole invoice. A recorded dispute holds immediately and releases on
its resolution date. An expired promise allows fresh preparation. Review uses
the posted balance, including payments and issued credits or voids with later
ledger dates. Payment in full, full credit and void remove the invoice and its
draft from Review immediately. Dated receivables statements retain their as-of
cutoff.

The Review form posts `invoice:reminder-draft` with the invoice `id`,
`revision`, the form's `fingerprint` and a request `key`. The fingerprint
binds the balance, reminder date and source revisions. Changed inputs require
a fresh Review read. An eligible invoice has one draft per basis. The draft's
subject, body and attribution are retained in finance-only
`data.invoiceReminderDrafts` and the history and audit doors. When a draft
loses eligibility, Review clears it and preserves that record as evidence.
Preparation does not approve or send a reminder.

### Bank statement matching (PAYMENT-003, partial)

Billing lets finance or the owner record a posted statement item, review the client's open invoices in the same currency and confirm one allocation. A request key replays the original acknowledgement. Reusing a statement or reversal reference under a different key is refused.

- `receipt:bank-record` takes `clientId`, a supported Gauge billing `currency`, `method` (`check`, `ACH`, `wire` or `card`), `date`, positive `amountMinor` and a unique statement `reference`. Recording alone leaves the amount unapplied and invoice balances unchanged.
- `receipt:bank-match` takes the receipt `id` and `revision`, `invoiceId` and `invoiceRevision`, `reviewedOpenMinor`, `date` and positive `amountMinor`. Billing defaults the allocation date to today in the agency timezone. The allocation cannot predate the receipt or invoice or exceed either available balance. A changed balance requires a fresh review. Capacity reopened by a return is available on its effective day. Any excess stays unapplied.
- `receipt:bank-reverse` takes the confirmed payment `id` and `revision`, `date`, a unique reversal `reference` and `reason`. A full return cannot predate the match. It appends a negative entry linked to that allocation and removes the original statement amount, including its unapplied portion, from net receipts starting on the return date.

The receivables JSON retains the original `amountMinor`, reports net `receivedMinor` and links a bank `reversal` from its effective date. JSON and CSV carry the bank statement source and payment method. In the CSV, `receipt minor` on a client receipt row is net of the `returned minor` column. Bank matching uses finance-entered statement evidence. Automatic accounting import and provider reversal readback remain part of the full clause.

### Native late-fee drafts (INVOICE-007, partial)

Owner and finance record existing agreed terms on a client with `save:clients`:
`lateFeeMode: "monthly-percentage"`, integer `lateFeeRateBasisPoints` (150 means
1.5%), positive integer `lateFeeCapMinor`, `lateFeeAgreedOn` and
`lateFeeReference`. `lateFeeMode: "none"` removes terms for future invoices;
omitting the mode preserves saved terms. Issuance freezes the exact agreement
and client revision only when its currency matches and its agreement date is
on or before the issue date. Later client edits never retrofit an issued invoice.

Both commands use `POST /api/gauge/command` with current native finance authority:

- `invoice:late-fee-preview` takes the invoice `id`, `revision` and an `asOf`
  date no later than today. It returns the frozen terms, invoice identity,
  principal, payment and credit amounts, exact source revisions, period,
  calculated `amountMinor` and a `fingerprint`. Preview creates no draft.
- `invoice:late-fee-draft` sends those same inputs, the reviewed `fingerprint`,
  a `reason` and the ordinary request `key`. It creates one immutable linked
  draft with status `awaiting-finance-approval`, attributed to the finance user.
  Exact request replay returns the original acknowledgement; distinct or
  concurrent requests cannot create a second draft for that invoice period.
  Current authority is checked before replay as well as inside a new write.

The supported period is the first monthly anniversary of the frozen due date,
clamped to month end, after more than 30 days overdue. The simple percentage
uses current unpaid principal, rounds half up to integer cents and applies the
frozen cap. Missing terms, disputed or void invoices, fully paid or credited
principal, changed sources and a preview belonging to another invoice refuse.
An unallocated client receipt does not reduce invoice principal.

Billing provides the native preview and draft forms. Finance state retains
`data.lateFeeDrafts`; the ordinary record history and business audit doors retain
the agreement and draft attribution. Other roles cannot read private terms or
drafts. Complete installation restore preserves these records and their source
history, while old sessions grant no access. A draft changes no issued original,
receivable, expected cash or payment. Approval, issuance, further periods, flat
fees and compounding remain unavailable. No reminder is scheduled or sent;
delivered collection, replies and verified stop conditions remain unproved.

### INVOICE-002 fixed-fee deposit and percentage schedule (partial)

Finance uses `fixed:prepare` with `engagementId`, `budgetId`, `budgetRevision`,
`chargeType` (`deposit` or `progress`), `cumulativeBasisPoints` (1–10000), `name`,
`date` and `reason`. It binds the latest approved fixed budget. The gross target
is the entire budget times basis points divided by 10000, rounded half up to cents;
the draft amount deducts every already approved fixed charge and milestone.
`fixed:withdraw` retires an exact unapproved `id`/`revision` with a `reason`, preserving history without changing approved amounts.
`fixed:approve` takes the exact draft `id` and `revision` and rechecks that basis
atomically. A deposit is the first approved charge; a zero or negative increment,
stale budget or competing approved amount is refused. Approved sources do not reset
after a packet cancellation, invoice credit or void. Prepare a fresh higher
cumulative target for more billing, never re-create an earlier deposit.

Use `fixedCharges:<id>` as a `packet:create` source for the same engagement;
ordinary packet approval and `invoice:issue` freeze the exact source and schedule.
The Billing page accepts percentages such as 20 or 50.25. Charges schedule invoices,
not delivery or revenue recognition. Their unissued amounts enter expected cash
on the charge date plus client terms, and an issued invoice replaces its schedule
once. Ordinary DELIVERY-005 milestone gates remain. Consolidated multi-project
invoices, time-source splits and recurring retainer principal schedules remain absent.

### Scheduled retainer billing (RETAINER-005)

Finance saves `retainer:schedule` with `retainerId`, `basis` (`advance` or
`arrears`), `from`, `enabled`, `heldPeriodIds` and an explicit `reason`. Updates
bind `id` and `revision`. `autoIssue:true` additionally requires `capMinor` at or
below the owner's saved source-currency review limit and records `includeOverages`.
Save `billTo`, `remitTo` and `reference` on that revision. Each batch checks the
consenting operator's live authority, saved client payment terms and PO, consent
terms version, cap and active TIME-003/FINANCE-004 locks. Exceptions leave a
named draft, without issue; a closed period or lifecycle exception defers its
financial sources until resolution. Finance can resolve ordinary draft exceptions
and use manual packet approval and native issue.

`creditAdjustmentIds` optionally names approved negative RETAINER-004 adjustments.
It requires `creditConfirmation: "apply-unexecuted-adjustments-as-invoice-credits"`:
finance explicitly confirms no prior external execution. The schedule captures
exact revisions and amounts; each is reserved once in the same retainer/currency,
never silently selected or sent as a refund. A nonpositive invoice stays a draft.

The hourly Worker processes one due period per enabled schedule, up to 100
schedules per invocation. `retainer:run` takes the exact schedule and `asOf` as a
finance-only public clock/repair door. Every path needs the schedule's live
installation consent. Automatic issue atomically saves the allowance, immutable
fee, source reservations, packet approval, consecutive INV number, contractual
issue date, terms-derived due date, invoice provenance and unique run receipt.
Advance uses active start; arrears uses the day after active end. Included work
is never billed again. Historical fees and earned amounts never change.

Invoices remain native and pre-tax, with nothing sent. Disabling or losing the
consenting operator's authority stops the next batch. Whole-installation restore
retains business schedules, invoices and receipts without execution consent;
finance must explicitly save a new schedule revision to resume. FOLLOWUP-004
inherits durable retries and external delivery.

### Hourly retainer overage review (RECOVER-004)

Finance opens the retainer queue on the engagement to see the pending time behind
an overage. The native owner can assign a blocker from the same queue under
FOLLOWUP-002. The queue offers a client review for an ended
period after eligible stopped work has been approved. Finance selects a current
project sponsor with review permission and releases the exact duration, agreed
hourly rate, currency and total. The sponsor can see only the request addressed
to them. There is no email notification.

`GET /api/gauge/client-projects/{engagementId}` returns the recipient's
`overageReviews`. To approve one, POST its `id`, `revision`, an exact
`reviewRevision` and a request `key` to that same project door under the native
client session. A changed source or invitation requires a new request.

Finance can then prepare one overage billing packet from the queue. Retried
requests return the same draft. The ordinary packet approval checks the decision
again before finance can issue an invoice. Issuance keeps the approval bound to
the original client. Ordinary packet creation and scheduling use the review for
hourly projects with a current review-enabled sponsor, and for any period with
a stored review even after that invitation is withdrawn. Installation archives
retain the requests and decisions as business evidence. Restored drafts need a
fresh invitation and decision before packet approval.

### Phase budgets, alerts and hourly caps (BUDGET-002)

`save:budgets` accepts `phases`, each with a stable `key`, `name`, `service`,
`mode` (`hourly` or `fixed`), `hourBudgetSeconds`, `feeBudgetMinor`,
`expenseBudgetMinor` and `marginBasisPoints`. Phase hours, fees and expenses must
sum exactly to their engagement totals. Approval retains existing phase identities,
services and billing bases. Tasks, milestones and staffing use `phaseKey`; time
and expenses inherit the task's phase. Templates may carry a `budget` with these
phases and item phase keys; applying that exact version creates a draft budget
and its scoped work. Its commercial approval remains explicit. Existing work must
have a retained phase before phase terms can be approved. Fixed billing sources
remain within their phase fee; transferring a fixed allowance cannot strand
already approved charges above it.

`budget:transfer` takes the latest approved budget `id`/`revision`,
`engagementId`, `fromPhase`, `toPhase`, `metric` (`hourBudgetSeconds`,
`feeBudgetMinor` or `expenseBudgetMinor`), integer `amount` and `reason`. It
prepares a balanced new draft; `budget:approve` approves that exact version.

The owner uses `budget:thresholds` with `engagementId`, optional `phaseKey`,
`thresholds` and `reason` (updates bind the policy revision). Default thresholds
are 75% and 90%; at least one configured threshold stays below 100%. Approved
plus submitted time/expenses count. Submitted bill value uses current applicable
rates as a provisional amount; approval freezes the usual economics. Fixed-phase
fee actuals use approved fixed milestones. Crossing emits one immutable in-app
alert per engagement/phase, metric and percentage, for its lead and finance.
Crossing again after a correction never duplicates it. An overspend alert is
also raised strictly above 100%. No notification is sent externally; FOLLOWUP-003
inherits delivered notifications and further unattended rule actions. Leads get
the threshold and source identities, never private calculated amounts.

`notToExceed:true` on hourly terms caps hourly invoice eligibility. Finance calls
`cap:draft` with `engagementId`, `budgetId`, `budgetRevision` and `title`.
Work-date/start/id order selects exact portions of approved, unbilled work.
Immutable `timeSlices` retain the original time revision, quantity offset and
frozen rate/premium/write-down pricing; cumulative rounding makes portions sum
exactly to their source. The packet reserves only those ranges. Cancellation
releases ranges, approved source time stays unchanged, and ordinary whole-entry
packet creation cannot bypass the cap. The cap cannot fall below reserved slices;
accepted change orders preserve the cap policy and release newly eligible excess.

`cap:write-down` prepares a review of held work using `engagementId`, `sourceId`,
`sourceRevision`, optional `offsetSeconds`, `durationSeconds` and `reason`.
`cap:write-down-approve` binds its `id`/`revision`, rechecks current eligibility
and applies GOVERN-001's independent review limit. A write-down removes that
range permanently without altering approved time. Held and written-down amounts
leave expected cash; issued slices replace their schedule once.

Finance state includes `capBalances` and `phaseMargins`. Each phase carries all
FINANCE-001 costs, provisional costs, earned value, billed, credits, remaining
effort, ETC/EAC and margins, with source drills and CSV. Mixed billing keeps
hourly time separate from fixed fees. Currency stays explicit, unknown inputs
remain incomplete, and global allocation inputs preserve overtime across phases.
Whole-installation archives retain budgets, templates, slices, write-downs,
alerts and history.

### Agency monthly close (FINANCE-004)

Finance reads `period:preview` with `month` (`YYYY-MM`) and optional
`retainerExceptions` keyed by retainer family. It reports missing calendar time,
unapproved time/costs, missing frozen labor costs, unmatched invoices, source-linked
WIP and unbilled work. Unknown calendar expectations remain named, never zero.
Unbilled work includes prepared-but-unissued sources, held cap excess and earned
retainer fees. Amounts stay in source-currency buckets; net invoice amounts retain
their issued credits/voids. The record is operational reconciliation, not statutory
accountant close or provider verification.

`period:match` binds `invoiceId`/`invoiceRevision`, `month`, `system`, `externalId`,
exact `amountMinor`/`currency`, an evidence `reference` and `reason`. It records a
manual external identity and exact native net basis, never an accounting write.
Changed credits invalidate the match. One external identity cannot match two
native invoices. Updates bind the existing match's `id`/`revision` and retain history.

`period:prepare` binds the preview fingerprint, `acknowledgeWip:true`, a
`wipReconciliation` note and `reason`. The month must have ended in the agency
zone, and the TIME-003 finance cutoff must already reach its end. Every retainer
family active in the month has links to its RETAINER-004 immutable period closes
or a named open exception; those snapshots are never copied or replaced.
`period:approve` binds the exact prepared `id`/`revision`, rechecks the reconciliation
and creates an immutable agency record. Its known monetary review value is the
largest source-currency gross sum of the reconciliation categories; mixed currency
or unknown monetary work uses GOVERN-001's independent-review protection whenever
a limit is set. Above-limit closes/reopens require a different active owner or
finance approver. No automatic close or reopen exists.

An active agency close holds the TIME-003 cutoff. Native time, costs, invoices,
receipts, corrections, fixed charges and retainer charges cannot be dated into
or moved out of it. Current-period linked invoices/credits may still reference
older sources. Finance uses `period:reopen-prepare` on the exact closed record
with a reason, then `period:reopen` on that exact request. Approval binds the
reviewed time-policy revision and proposed cutoff, follows independent review,
and invokes TIME-003's ordinary audited reopening to the day before the month.
Later active closes must reopen first. Late work then uses the ordinary time
submission/approval rules. Relocking and closing again appends a reconciliation
linked to the previous close; the original remains unchanged.

`GET /api/gauge/closes/<id>` downloads the immutable record for finance/owner.
Repeated downloads and downloads after a reopen return the original record.
All close drafts, matches, closes, reopen requests/events and history travel in
BASE-002 archives, with fresh sign-in required and no automatic action replay.

### Typed custom fields and reviewed Kantata field packages (SETUP-004)

The owner uses `field:define` with `scope` (`clients`, `engagements`, `people`,
`tasks`), `name`, `type`, `visibility` (`everyone`, `lead-finance`,
`finance-only`), `required`, `retired` and a reason. Updates bind `id` and
`revision`. Scope/type/currency are immutable. Select options have stable `id`,
`name` and `retired`; add or retire them, never delete their identities. Number
values are signed exact decimal strings with at most six places; currency
values are signed integer minor units of the definition's ISO currency (JPY has
zero decimal places, BHD three). These fields do not convert currencies or
change native commercial terms.

Native `save:clients`, `save:people`, `save:engagements`, `save:tasks` and
`opportunity:convert` accept `customFields: {"<field-id>": value}`. `field:values`
edits only custom values on an exact `scope`, `id`, `revision`, using the
record's ordinary editing role. Omitted fields retain their values. Empty
values remove optional fields. Required fields hold every current creation
door, including imported native rows and each task in template application;
legacy records are not rewritten when a field becomes required. Template task
items accept typed `customFields` defaults. Later definition changes preserve
stored values and original definition revisions. Current visibility and the
value's definition-version visibility both apply to non-finance history and
reads; explicitly saving a value republishes it under the current definition.
Agents gain no custom-field authority.

Owner and finance can search client field values with `GET /api/gauge/clients?q=`.
Displayed values and select labels match by contained text, case-insensitively.
A match contributes `customField` to the result's `matches` array.
`GET /api/gauge/clients.csv` downloads the current directory, with client ID,
client name and one column per active client field. It uses the same display
values as the Engagements client list (multiple choices are comma-separated
within a cell). Both routes omit merged clients and retired definitions.
The CSV is a spreadsheet report with formula-safe cells. Gauge importers
accept their documented source packages or a whole-installation archive.
The directory omits client workspace details, field and option IDs, raw
typed values, and all revisions and history. Use `rer export` and `rer import`
to move the complete client records and custom-field definitions and values.

`field:import-preview` accepts this fields-only, synthetic/export-normalization
format with an explicit native relationship mapping:

```json
{
  "package": {
    "format": "kantata-ox-custom-fields-v1",
    "namespace": "synthetic-gauge-kantata-1",
    "fields": [{"id":"project-practice","scope":"engagements","name":"Practice","type":"single-select","options":[{"id":"Brand","name":"Brand"},{"id":"Web","name":"Web"}]}],
    "records": [{"id":"project-1","scope":"engagements","values":{"project-practice":"Brand"}}],
    "controls": {"Practice":{"Brand":{"marginMinor":60000}}}
  },
  "mapping": {"engagements":{"project-1":"<existing-native-engagement-id>"}},
  "policies": {"project-practice":{"visibility":"everyone","required":false}}
}
```

The owner supplies field policy separately; source records never grant access.
New fields default to finance-only and optional. Definitions/source IDs, exact
original package, mappings, independent controls and each value's provenance
are retained. Undefined options (including `Legacy`), type failures and unmapped
relationships appear in the read-only preview; apply refuses every finding.
`field:import` adds the preview `fingerprint` and a review reason. Both definitions
and exact native revisions participate in the fingerprint and committing guards.
The bounded batch is atomic (at most 100 fields and 100 target records); an
identical package/mapping/policy digest returns its original receipt and
preserves later native edits. This adapter adds fields to existing native
records; the broader OX/SX migration and cutover remain MIGRATE-004's.

Reports accept `customGroup=<field-id>`, `portfolioGroup=custom:<field-id>`,
`customFilters=<JSON field/value object>` and `customMeasures=<JSON field-id
array>`. Every readable field groups/filters utilization and whole-engagement
profitability; number/currency fields sum distinct cohort records with unknown
values explicit. Shared-project and multi-select cohorts overlap and must not
be summed into a firm total. Currency measures keep their own ISO currency;
there is no implicit FX. Figure sources/CSV include exact definitions and
record revisions. Resource requests accept the same `customFilters`; person
fields match the candidate directly, other scopes match their visible project
relationships. The calendar offers the same filters without altering totals.

`saved:save` stores name, dataset (`profitability` or `utilization`), group,
filters, measures and dates. `GET /api/gauge/saved/<id>` recomputes with current
roles, record scope and field policies; it stores no result snapshot. Definitions
are private to their creator and finance; any inaccessible referenced field
hides the saved definition, including filter literals, and refuses execution.
Profitability remains finance-only. REPORT-004 inherits these same checks for
future scheduled reports, XLSX/PDF exports and BI feeds, and CLIENT-001 inherits
them for its portal. All definitions, value history, original imports and saved
reports travel in BASE-002 archives; restore grants no session or automatic
execution authority.

### Costed estimate versions (SALES-002, partial)

`estimate:save` is available to finance or the opportunity's lead, with a unique
request key, `opportunityId`, name, reason, phases and lines. Subsequent versions
name the latest `previousId`; converted work uses a commercial change order.
Each phase has key/name/service, hourly or fixed mode, from/to dates. Each line
has a stable key, phaseKey, name, kind (`labor`, `subcontractor`, `expense`), role,
optional native person, effortSeconds and customer billRateMinor. Expenses use
quantity and unitBillMinor. Finance may supply a private costRateMinor or total
expense costMinor with a costReference; otherwise named labor uses the native
cost card effective at the phase start. An unmatched or foreign-currency cost
stays unknown; no implicit FX occurs. All amounts are in the opportunity's
agency currency.

`contingencyBasisPoints` adds a fee and estimated-cost risk reserve; it does not
invent work hours. `discountBasisPoints` discounts customer price after fee
contingency. Final cents allocate by differences of cumulative proportional
half-up totals, so lines, phases and the document reconcile exactly. Fee and
expense allowances are separate. Versions preserve prices, original cost
assumptions, projected margin and calendar-only named-person feasibility,
including global committed demand without exposing competing projects or leave
reasons. Role-only lines retain unknown capacity. These simulations never
commit staffing.

`estimate:compare` takes beforeId/afterId from one version family. Costs, their
sources, and margin are omitted recursively for every non-finance read,
comparison, history and page. Staff/agents gain no estimate authority. Native
current roles and exact source revisions guard writes.

`estimate:approve` is owner-only, binds id/revision and unchanged pricing/calendar
inputs, and requires `attest: "owner-recorded-external-acceptance"`,
`acceptorName`, `acceptorContact`, `acceptanceDate` (YYYY-MM-DD), `channel`
(`signed document`, `email`, `PO` or `verbal`), `evidenceRef` and `reason`.
It records reported external acceptance and carries the exact notice
“recorded by agency, client identity unverified” on the estimate, engagement,
budget, milestones, history and exports. Unknown cost, infeasible dates and a
newer version refuse recording. This is the ct-approved offline carrier for
SALES-002; SALES-003 owns verified client-link or signed acceptance.

`estimate:withdraw` is owner-only and requires exact estimate `id`/`revision`,
`approvalId`, `approvalRevision` and a reason. Withdrawal is audited, retains
the reported fields in history, and prevents conversion until a fresh
attestation is recorded. After conversion withdrawal is refused; subsequent
commercial changes use change orders.

Finance/owner uses `estimate:convert` on that exact attested version. It creates
one linked client engagement, a draft phase budget, tasks, draft fixed-phase
completion milestones, and open role requests (daily whole seconds over each
inclusive phase window; any remainder stays named). Nothing invoices, sends a
message or commits staffing. Required engagement customFields and per-line
taskCustomFields (or taskCustomFieldsDefault) are enforced before the atomic
batch. Customer fees reconcile to budget.amountMinor and fixed-phase
milestones; the separate expense allowance reconciles to expenseBudgetMinor.
The combined estimate total is their sum. Booked opportunity fees exclude the
separate expense allowance. Native budget and milestone approvals remain
separate public decisions. Replays through either conversion carrier return
the same engagement; an earlier converted version needs a change order.

Versions, attestations, conversions, exact source links and native records all
travel in BASE-002 archives. Restoring history never executes a conversion or
replays an acceptance.


Accepted estimate hourly pricing is a real commercial source: while its linked
terms govern, task/role bill rates and customer discounts feed ordinary time
approval, provisional fee alerts, ETC, rate explanation and financial source
CSV. Contingency remains a budget reserve; it never bills unworked hours or
adds an unrelated card's overtime. Precedence is finance entry override, an
explicit effective-dated project card, the agreed quote line, then ordinary
client/role/person/service cards. Ambiguous quote work remains held/unknown,
never an unrelated fallback rate. Allowance-only change orders retain the quote
link; a finance project or entry renegotiation remains explicit. Task revisions
and recurrence preserve source references. Frozen approvals retain the exact
estimate version/line and their charged amount after later rate changes.


### Client proposals (SALES-003, approved native email-confirmed carrier)

`commercial:prepare` is owner-only. It binds `estimateId` and
`estimateRevision`, plus `previousId` when revising the proposal family.
Required document fields are agencyName, title, recipientName,
recipientContact (the invited email), scope, deliverables/exclusions arrays,
from/to matching the estimate, expiry, explicit boolean signatureRequired,
and paymentSchedule entries `{name, due, amountMinor}` reconciling to the
estimate's customer total. Preparation includes an audited reason. Customer
snapshots contain no private cost, margin, person-rate source or staffing
assumption. The complete canonical document has a SHA-256 fingerprint.

`commercial:send` takes exact proposal id/revision, a Resend `connectionId`,
a unique request key and an audited reason. Only the owner sends. The recipient must already have
confirmed their native email invitation and have no Gauge staff grant. The
GOVERN-008 sealed credential and Base Resend transport receive a durable
version-bound provider job and a single dispatch claim. Exact request replay cannot resubmit; uncertain
submission stays visible for reconciliation, with no automatic retry.
Provider acceptance does not claim mailbox delivery. `commercial:revoke`
requires exact id/revision and reason and immediately removes client access.

`GET /app/client-proposals/:id` requires the invited recipient's native
email-confirmed session and current installation release authority. The
client POST at the same path requires same-origin, key, exact revision,
fingerprint, outcome (`question`, `accepted` or `rejected`) and reason;
acceptance additionally requires `confirm: "accept-exact-proposal"`.
Superseded, expired and revoked proposals cannot be accepted. A signature-required proposal also needs verified exact-version provider evidence before the recipient can confirm it. Viewing/questions/decisions are audited.
Client membership grants no internal Gauge state, history or command access.

Current direct acceptance is the primary `estimate:convert` carrier for a
released proposal. It retains the document fingerprint and client decision
on the prepared native engagement, budget and milestones. A changed price
needs a fresh client decision; conversion remains manual, once-only and
subject to fresh native source assumptions and required custom fields.

BASE-002 carries proposal documents, customer decisions and send history,
without installation release authority or message replay. After restore,
`commercial:reconnect` lets the owner authorize the exact original recipient
again with id/revision and a reason; it sends nothing. Verified provider-signature intake and mailbox-delivery readback are described below.


### Signed scope delivery plans

For one fixed-fee phase with one payment and no expense lines, the owner can
include `statementOfWork: {}` in `commercial:prepare`. An optional
`statementOfWork.retainerFeeMinor` adds a competing retainer clause for the
same delivery in the calendar month when work starts. The proposal requires
signature verification. The statement of work is included in both the exact
proposal fingerprint and Gauge's original PDF.

After client acceptance, the estimate page shows the signed excerpts, proposed
staffing, fee budget and billing trigger for each interpretation. The assigned
lead and a separate owner or finance operator each submit
`proposal:review-signed-scope` with the estimate `id` and `revision`, a
`resolution` of `milestone` or `retainer`, the displayed plan `digest`, a
`reason` and the current `reviewRevision` when replacing their prior review.
The finance conversion submits that digest as `scopeDigest` to
`estimate:convert`. It creates one engagement with open staffing requests,
draft budget terms and the selected billing plan. The milestone choice
prepares a draft milestone. The retainer choice retains the covered dates,
service and period-start fee in the plan for separate native setup.

### Provider custody and durable jobs

Only the owner with a native email-confirmed browser session can use these
commands or inspect provider metadata. Setup creates a dedicated installation
provider key. Existing or restored installs use `provider:initialize` before
connecting; this generates no provider credential and sends nothing.

`provider:connect` accepts provider (`resend`, `crank`, `inkwell`, `zapier`, `webhook` or `receipt`), accountLabel and
credential. `provider:rotate` takes exact connection id/revision and a fresh
credential; `provider:revoke` takes exact id/revision and permanently prevents
that connection's queued work. Credentials are AES-256-GCM sealed under
HKDF-SHA-256 keys bound to connection and version. Credential-bearing request
receipts use keyed digests in an archive-excluded table. Responses return
identifiers only. State/history/use inspection carries metadata, never secrets.

`providerJob:queue-crank` binds connectionId, alertId, alertRevision and an
owner-declared HTTPS endpoint `/api/crank/flows/{flow}/trigger`. Dispatch projects an
allowlisted event from that exact immutable budget exception; jobs and use
inspection retain source references, never request or response bodies. `providerJob:dispatch`
takes job id/revision and a request key. A durable compare-and-swap claim
precedes decryption and the network edge. Crank receives Bearer authority and
`{event_id, input}` using the stable job ID; a 201 pending run or 202 held event
is admission only, never proof of a downstream follow-up.

Dispatch rereads the queued credential version. Rotation produces an owned
`credential-rotated` exception without sending; the original owner uses
`providerJob:requeue` with exact id/revision to bind the current version, then
explicitly dispatches once. Revocation is permanent. Transport uncertainty
remains an owned exception; an abandoned claim becomes visibly uncertain when
its lease expires. Neither is automatically retried. The same job controls
protect proposal email. Bounded refusal backoff, explicit reconciliation and native retainer scheduling are described below; unattended external dispatch remains disabled.

Archives retain connection metadata, uses, jobs and outcomes, but exclude the
installation key, ciphertext, private receipts and job execution authority.
Restored connections and jobs are disconnected; old jobs cannot replay even
after credentials are re-entered. New work requires fresh owner authorization.

## Commercial provider readback

The native owner can connect `inkwell` with a credential scoped to `envelopes:read` and `artifacts:read`, and an HTTPS `origin`. It uses GOVERN-008 custody; no send or preparation scope is used. `commercial:signature-bind` takes the proposal `id`/`revision`, `connectionId`, `envelopeId`, `originalSha256`, `reason` and `confirm: "reviewed-exact-pdf"`. Gauge generates and retains a complete immutable original PDF for each signature-required proposal; the native owner downloads it from `/app/proposal-originals/{id}`. The bound `originalSha256` must equal that native original, so an owner cannot substitute another document by attesting to it. Inkwell original bytes must match the stored PDF digest. No filename or owner-attested content mapping grants acceptance. A different proposal version cannot reuse the same envelope at that Inkwell origin, even through another connection. `commercial:signature-readback` takes the proposal `id`/`revision`; it checks native completed status, recipient signing and the original, signed and certificate SHA-256 values through Inkwell's published read-only API. Signed/certificate PDFs are bounded to 256 KiB each and retained as business evidence. Client-link acceptance stays unavailable until evidence verifies, then still requires the recipient's deliberate exact-version response. The existing recipient authority guards also protect `/app/client-proposals/{id}/evidence/{original|signed|certificate}`.

`commercial:delivery-readback` takes a delivery event `id`/`revision`. A known Resend message ID is read directly. After an uncertain send the owner must supply `providerMessageId` and a reason; the response must prove the same recipient, version subject and unique delivery reference. Readback never submits a message. It records only recognized delivery classes, an opaque message ID and fixed exception classes. Rotation allows readback with the current credential; restore strips job authority and refuses it. Provider authorization failures leave an owned visible unresolved outcome.

`providerSync:start` with `connectionId` freezes up to 500 of the native owner's current Resend delivery jobs, their exact proposal identities, source counts and per-currency proposal values. `providerSync:advance` with that snapshot's `id`/`revision` reads one exact saved source and commits its cursor. Authorization failure leaves the same source pending. Rotation permits an explicit resume; a Worker restart retains completed checkpoints and values. Exact request replay returns the saved checkpoint. This pages the Gauge source manifest, not the entire provider mailbox. Source-of-truth/mapping, last successful sync, checkpoint age and unresolved work appear on Access. Snapshots are owner-only across state, history and audit; portable restore retains their history but strips readback authority. Values describe quoted proposals, never invoices or paid cash.

## Signed automation events and durable job limits

Connect `zapier` or `webhook` with a compact JSON credential `{"endpoint":"HTTPS hook URL","signingKey":"a private 16–256 character signing key"}`. Both values are sealed; metadata shows only the signing key's final four characters. Zapier uses its HTTPS Catch Hook URL. `providerJob:preview-webhook` takes `connectionId` and `sourceRef: "kind:id:revision"`. It returns the exact JSON body, event identity, SHA-256 digest, destination account label and credential version. Access shows those exact bytes before release. A private installation-only preview binding expires after fifteen minutes and never enters archives. `providerJob:queue-webhook` requires the returned `previewId`, the same connection and source, `confirm: "release-exact-event"` and an explicit release `reason`. The handler and committing transaction recheck source, owner version, connection version and digest; a changed binding requires another preview. Queueing sends nothing. Dispatch is a separate explicit action and verifies that its derived bytes still match the reviewed digest. After credential rotation or exhausted refusals, review the existing job with `jobId` and `jobRevision`; requeue or resume includes that new preview and confirmation, preserving the original event identity and exact payload. Supported source kinds are `engagements`, approved `time`, `budgetAlerts`, issued `invoices` and recorded `payments`. Each sends a closed field projection, without notes or private costs. One connection and source revision has one event; replay cannot create another. These are explicit owner releases, not unattended subscriptions.

The signed data projections are closed. No other fields are permitted:

- Projects: `name`, `clientId`, `leadId`, `type`, `currency`, `timezone`.
- Approved time: `personId`, `engagementId`, `taskId`, `status`, `start`, `end`, `durationSeconds`, `billable`, `workDate`.
- Budget exceptions: `engagementId`, `phaseKey`, `metric`, `threshold`, `actual`, `budget`, `raisedAt`. For the hours metric, actual and budget are seconds; monetary metrics use integer agency-currency minor units. Their exact values appear in the preview.
- Issued invoices: `engagementId`, `clientId`, `number`, `issueDate`, `dueDate`, `currency`, `totalMinor`, `issuance`. `totalMinor` is the issued pre-tax amount; issuance retains the native-ledger-only boundary.
- Recorded payments: `engagementId`, `invoiceId`, `amountMinor`, `currency`, `date`, `source`, `verification`. The amount is integer minor units; manual payment verification remains explicitly finance-recorded rather than bank or processor verified.

The reference receiver at `./scripts/integrations/webhook-receiver.mjs` independently verifies HMAC over the transmitted bytes, refuses timestamps outside a five-minute window around the receiving clock, checks the documented closed envelope, and atomically retains one review-inbox entry per event identity in SQLite. Identical redelivery acknowledges the retained event after restart; a different body under the same identity is refused. It grants no business-action authority. Import `openWebhookReceiver` into a receiver service, or run `node scripts/integrations/webhook-receiver.mjs --database PRIVATE_PATH --port 8788` with `GAUGE_WEBHOOK_SIGNING_KEY` privately configured. The optional HTTP adapter listens only on loopback; the receiving operator supplies HTTPS and retains the database on durable private storage. Its inbox contains deliberately released personal data and needs the recipient's own authorized retention and erasure process. Local receiver proof does not establish remote deployment, remote deletion or completion of an external workflow.

`providerJob:dispatch` uses the existing durable native-owner claim and credential-version checks. The JSON envelope has `event_id`, `type`, `sourceKind`, `sourceId`, `sourceRevision` and `data`. `X-Gauge-Event-ID` and `Idempotency-Key` carry the same stable ID. `X-Gauge-Signature: t=SECONDS,v1=HEX` is HMAC-SHA-256 of `SECONDS + "." + exactBodyBytes` under the signing key. Receivers must verify it, bound timestamp age and deduplicate the event ID before any permitted follow-up. Zapier's success response or a signed-hook `{accepted:true,event_id}` response proves admission only. No remote write callback is accepted. Crank's trigger credential cannot read downstream runs; completion is not inferred.

Explicit HTTP 429 refusals permit at most three attempts, with durable 60/120-second exponential backoff (capped at 15 minutes); each retry still requires the original native owner to dispatch. Uncertain sends, timeouts and 5xx results cannot retry. Dispatch admits at most ten recently claimed source jobs per connection per minute. `providerJob:cancel` takes exact `id`/`revision` and a `reason`, and cancels only queued or retry-wait work; it cannot undo an in-flight or external effect. Revocation permanently stops further dispatch.

The approved native retainer scheduler stores its claims and outcomes in `retainerJobs`, separate from completed `retainerRuns`. One transaction commits draft/financial source effects and job completion. Abandoned claims recover after a one-minute lease; failed native transactions retry at most three times with bounded backoff, then produce an owned finance exception. Disable cancels pending work. Schedule consent is checked again on each batch, and missing/expired authority is shown on the finance schedule page. This schedules native ledger work only; no external email or webhook is scheduled automatically.

Exhausted explicit rate-limit refusals have a native-owner dead-letter review door, `providerJob:resume-refused` with exact `id`/`revision` and a reason. It refuses uncertain/admitted results, preserves the event ID and the completed attempt round, rechecks the exact source and current credential, and queues a fresh three-attempt round without sending. Dispatch remains a separate explicit native action. At most ten reviewed rounds are retained per source job.

Resend custody declares separate `email:send` and `email:read` operations. Readback is audited as `email:read`, and the provider still enforces the entered key’s real retrieval permission. Existing send-only connection versions must be explicitly rotated/reconnected by the native owner before readback; a missing read scope remains a visible unresolved case with nothing fetched.

## Reviewed signed workflow follow-up

A `receipt` connection holds a verification key (at least 16 characters), sealed under GOVERN-008 and usable only for `followup:verify`; it cannot send a trigger. A workflow may export a flat receipt with exactly `schema: "gauge-followup-v1"`, `eventId`, `sourceRevision`, `remoteReference`, and `taskName`. The remote reference is the admitted Crank run ID, or the stable Gauge event ID for a signed hook. Sign `"gauge-followup-v1\n" + canonical JSON` with HMAC-SHA-256; canonical JSON sorts these keys and retains exact trimmed strings. This domain is distinct from outbound event signatures.

Only the original native owner presents and approves it with `providerJob:apply-followup`: job `id`/`revision`, receipt-key `connectionId`, `receipt` JSON, hexadecimal `signature`, `reason`, `confirm: "apply-exact-followup"`, and current required task `customFields`/`phaseKey`. Access exposes the same review form. The command rechecks the exact source, native owner, original connection, receipt-key version and ordinary task field/phase rules in its committing batch. It creates one unassigned, nonbillable task with zero planned effort; source engagement is derived on the server. Quoted workflow instructions stay literal text. A changed source, wrong event/run, invalid signature, revoked key, missing custom fields or other role writes no task. Receipt/event replay returns the first native effect; changed receipt data cannot reuse it. Raw authentication signatures are neither stored nor hashed into portable request receipts.

The receipt and native effect are business history, labelled workflow-authenticated and owner-applied. This does not infer whole-workflow completion from admission. There is no automatic callback or unattended write door; restore keeps history but strips provider-job authority. Future unattended follow-up requires the policy ruling carried by CONNECT-016/FOLLOWUP-004.

`providerJob:queue-crank-source` takes the same exact `sourceRef`/`reason` plus the declared Crank trigger `endpoint`. It supports the same closed project, approved-time, budget, invoice and payment sources. Crank receives `{event_id,input}` with Bearer authority and the same signed exact-body headers. Crank’s published contract authenticates the trigger with its Bearer credential; Gauge does not claim Crank verifies the additional HMAC. One connection/endpoint/source/revision retains one event across queue replay. Existing `queue-crank` remains the budget-alert shortcut.

The same `providerSync:start`/`advance` door supports Inkwell: it freezes up to 500 latest owner-bound released proposal originals, with binding/proposal revisions and exact per-currency quoted values. A page rechecks that binding and native source, then verifies all published Inkwell artifacts under the current explicitly rotated read credential. A failed current read never counts an old verified artifact as a successful fresh reconciliation and never deletes retained legal evidence. Exact replay retains one checkpoint; a changed/revoked source stays an owned exception without requesting new provider data. These cursors do not enumerate a provider account.

## GitHub evidence and approved issue follow-ups (CONNECT-007, partial)

Connect a `github` provider connection through `provider:connect`; its sealed credential is the App number, the installation number and the base64 PEM private key joined by colons (up to 8192 characters). Gauge signs a short-lived RS256 App token only at dispatch, exchanges it for an installation token limited to one named repository and the least permissions the operation needs (`metadata` and `pull_requests` and `issues` read for reads, `issues` write for a follow-up), and never stores, returns or logs either token. The connection declares `repo:read` and `issue:write`; every use is recorded as metadata only, and rotation, revocation and disconnection refuse the next request.

Every GitHub command is owner-only in a native session (the adopted conservative default, pending ct) and takes a request key; no other role, grant, agent, app credential or client reads or writes any GitHub record, and archives carry the evidence but never the credential.

- `github:select-repo` with `connectionId`, `fullName`, `engagementId` and `reason` lists the installation's repositories and selects only one the installation holds, binding it to one project. A repository the installation does not hold is refused with 403 before any request names it, and the refusal is audited without the name.
- `github:sync` with the selection `id` and `revision` reads the latest 30 pull requests (each with its reviews) and 30 issues. Evidence keeps number, title, state, labels, review counts, dates and the link inside the selected repository, always `billable: false`, and never code, diffs, commit messages, branches, bodies, comments or logins. A repeated read rewrites nothing. A repository the installation no longer grants records a `repository-not-granted` exception and keeps earlier evidence. There is no commit door: commits and pushes alone create no evidence, time or billing.
- A merged pull request whose title or body has a line `Gauge milestone: <exact milestone name>` that matches exactly one milestone of the bound project proposes a `githubEffects` delivery. `github:effect-approve` or `github:effect-decline` with the effect `id`, `revision` and `reason` decides it; approval records one ordinary milestone delivery dated by the merge in the agency timezone, with a reason naming only the evidence id. The milestone is not accepted, authorized or billable until the existing client decision and finance authorization.
- `github:followup-draft` (`repoId`, `title`, `body`, `reason`) saves exact issue text; `github:followup-send` creates that issue once. The claim commits before the request, a timeout or server failure stays `uncertain` and is never retried, and the created issue returns as evidence on the next read. `github:followup-cancel` withdraws a draft.
- `github:remove-repo` stops reading a selection; earlier evidence stays with the owner.

## Bounded native retention (GOVERN-006, partial)

Only the native owner uses `privacy:policy` with explicit `personalDays`, `fileDays`, `evidenceDays` and `reason` (current policy id/revision on update), `privacy:exit` with `personId`, `date`, `reason` (current exit id/revision on revision), and SELECT-only `privacy:preview` with `personId`. The preview returns a fingerprint, removals, lawful financial/audit holds with the anonymized profile they keep (`retain.anonymizedAs`) and blockers. `privacy:erase` requires that exact `personId`/`fingerprint`, `confirm: "erase-reviewed-native-scope"`, `lawfulReceiptRemoval: "authorized"` and a reason. It removes the current profile, profile/leave revision history, private leave notes, favorites and eligible receipt bytes. Financial records and immutable audit remain on legal hold; source originals, other text and connected copies remain. The erasing transaction always writes the completion record. This is bounded native erasure, not a complete personal-data certificate. No automatic deletion runs; automatic execution of the owner's retention schedule is not built.

`GET /api/gauge/privacy/journal` downloads the native-owner-only trusted later Base journal. Keep it with backups; the portability module accepts it as `laterJournal`. The normal local CLI can use a later post-erasure archive with `rer import --journal LATER_ARCHIVE`. An old archive with that later checkpoint is refused before publishing any rows; a post-erasure archive restores anonymous attribution without erased bytes. Without the later journal, an empty destination cannot know an erasure happened elsewhere.

## Owned operational cases (FOLLOWUP-002, partial)

Native owner only: `case:open` takes `type` (scope-risk, blocked-input, staffing-gap, billing-exception, client-decision), `title`, `sourceRef` (`kind:id@revision` for opportunities, engagements, milestones, resourceRequests, budgetAlerts or packets), optional `ownerId` (omit it for the owner, the default responsible person; otherwise an existing active, non-exited person), `nextAction`, `dueAt` (ISO timestamp with offset) and `reason`. It captures the native forecast baseline for the opening agency date. Every later command sends exact case id/revision and reason: `case:edit` updates nextAction/dueAt; `case:snooze` takes `until`; `case:reassign` and `case:escalate` take ownerId (empty for the owner)/nextAction/dueAt and grant the responsible person no access; `case:reply` takes replyState (ambiguous/answered/unverified), quotedReply and externalReference; `case:attempt` links an actually attempted owner-approved proposal email by jobId. A linked provider attempt is never completion. Events and record revisions preserve history.

`case:preview-close` takes case id/revision and returns the current server-computed projection/fingerprint and whether its economics changed from the baseline. `case:close` requires that fingerprint, an exact native client `acceptanceId`, `confirm: "close-verified-case"` and reason. Acceptance must be current, live-authorized, after case opening, from the same proposal/opportunity and reflected in a converted engagement. Every forecast input is fenced again in the closing transaction; a changed input refuses closure. Closed cases are immutable. No case command sends mail or invokes an external provider; use the existing explicit approved request door and link its actual attempt. Case data remains owner-only in state, pages, history and audit (ct, 22 Oct). Project-linked internal cases may use the native recovery closure below.

## Budget-risk rules (FOLLOWUP-003, partial)

The native owner configures one rule per project on Review or through
`budgetRisk:save` with `engagementId`, a `metric` of `hours`, `fee` or
`expenses`, a whole-number `threshold` from 1 to 1000, optional `ownerId`
and `reason`. Omit `ownerId` to assign the case to the owner. Editing uses
the exact rule `id` and `revision` and requires new approval. To start or
resume the rule, use `budgetRisk:approve` with its `id` and `revision`,
the current `budgetId` and `budgetRevision`,
`confirm: "approve-budget-risk"` and `reason`. `budgetRisk:pause` takes the
exact rule `id` and `revision` and a `reason`.

Recorded time, expense and milestone changes use the project-level BUDGET-002
usage calculation. Fees use frozen approved values, applicable quote or card
rates for submitted time, and finance-set entry overrides. Monetary thresholds
count priced amounts in the approved budget currency. A claim awaiting mileage,
per-diem or currency pricing can contribute once approval supplies its amount.

A move from below the threshold to at or above it opens one case per rule and
approved budget revision, with the crossing's sources and a 24-hour due time.
New approved terms require fresh approval. Crossings missed while a rule was
paused or awaiting approval are skipped. Review, state, record history and
audit keep rule and case details owner-only. Archives preserve the rule,
approval history and cases. A restored rule requires fresh owner approval
on that installation.

## Kantata historical evidence (MIGRATE-004, partial)

Finance/owner uses `kantata:preview` with `package: {manifest, files?, workbooks?, zip?}`. The manifest explicitly names `flavor: "ox"|"sx"`, account/org, administrator attestation, IANA timezone, consecutive complete year windows, per-object permissions, an independent count and client/month/currency financial control report, and `mapping: {flavor, version: "kantata-ox-v1"|"kantata-sx-v1", objects, fieldScopes}`. Object roles are clients, people, skills, projects, estimates, tasks, schedules, time, expenses, rates, invoices, payments, wip, customFields and customValues. Every role has an explicit artifact, format (CSV/JSON; OX time may be XLSX), stable ID column and semantic-column map. JSON declares its top-level array; XLSX declares its exact worksheet. No flavor borrows the other map.

OX sourceKind is `ox-insights-and-time` or `ox-data-export` (the latter requires retained exportJob id/status complete/downloaded true). SX is `sx-salesforce-export` (original bounded flat object CSV ZIP) or `sx-salesforce-api` (complete capture with no next page token). Raw artifacts and the manifest remain in custody. `tests/fixtures/kantata.mjs` documents the synthetic adapter shape; it is not a claim that all provider exports have these columns. Each artifact is at most 2 MiB, the SX ZIP expands to at most 8 MiB/64 flat CSV members and the package has at most 1,000 records. No formulas execute.

Kantata also requires independent `historyRange: {from,to}` reaching both ends of the declared year windows, and `complete: true` plus `filters: "all-records"` on every object descriptor. Missing source extent and filtered or truncated originals produce findings and refuse apply.

The source controls are `{counts: {ROLE: count}, financial: {"clientSourceId/YYYY-MM/ISO": {timeSeconds,billableSeconds,timeCostMinor,timeValueMinor,expenseMinor,invoiceMinor,paidMinor,outstandingMinor,wipMinor}}}`. Quantities and minor units are safe integers; currencies remain separate. Missing permissions, incomplete windows, unresolved joins/custom options and mismatched independent controls are visible findings; none can apply. `kantata:create` requires the reviewed fingerprint and key; `kantata:resume|read|rollback|undo` take the job id. The owner of an import controls its journal. Ten source rows apply per batch; replays use stable source identities. The existing `/api/gauge/imports/ID` download returns retained originals.

`kantata:report` takes namespace and optional source fieldId, returning finance-only historical groups and source IDs. Practice/Office grouping reconciles the retained source evidence. It is labelled historical controls, with no claim of current native utilization/profitability, native approval, invoice issuance, payment settlement or cutover. Native financial adoption, receipt adoption and approved cutover remain gaps. A separate owner-confirmed bounded native draft adoption is available below.

`kantataAdopt:preview` (native owner only) takes a completed imported `namespace` and `config: {scheduleAllocations: {SOURCE_SCHEDULE_ID: [{date,seconds}]}}`. Multi-date source schedules require explicit unique dates within their captured period, whole-day-bounded seconds and an exact sum equal to the source; no dates are inferred. Missing mappings and existing required native fields are findings, with no write. `kantataAdopt:create` requires the exact fingerprint/config, `confirm: "adopt-reviewed-native-drafts"` and reason. It creates a journal; `kantataAdopt:advance` with exact journal id/revision and reason creates up to ten effects per stage. It retains source IDs/custody and creates finance-only field definitions, draft work and tentative allocations, with no operator or approval. Custom values are applied under the actual definition revision using the ordinary field normalization after their native relationships exist. Each batch binds the source fingerprint; changed source evidence refuses continuation. An already-existing native target is never overwritten.

The adoption journal is owner-only, including audit exports. `kantataAdopt:undo` takes exact id/revision, `confirm: "undo-untouched-native-adoption"` and reason. It removes at most ten untouched effects per call, refuses native edits/approvals/dependencies and protects field values/reports outside the adoption. Reverse native adoption before source evidence can be undone. Source estimates, invoices, payments and WIP remain historical evidence, and native receipt adoption and cutover remain unavailable. An old source approval never approves a draft; after the owner performs ordinary native review, native Practice/Office reports reconcile, while source-billed time stays excluded from new billing.

## Reviewed incumbent move-in

Scoro now uses `import:scoro:preview`, `import:scoro:create`, `import:scoro:read`,
`import:scoro:resume`, `import:scoro:rollback`, `import:scoro:undo`,
`import:scoro:originals` and `import:scoro:report` through the ordinary authenticated
command door. Finance/owner authorization is repeated in each handler and each
import-kit transaction. `GET /api/gauge/imports/{id}` downloads the original
artifacts and manifest for that operator's import job. Source records do not enter
non-finance state, history or native reports.

`package` has `manifest` and `files`. `manifest` names `provider: "scoro"`,
`mappingVersion: "scoro-v1"`, stable `account`, agency-matching ISO `currency`,
IANA `timezone`, `authorized: true`, ordered inclusive `windows` with `from`, `to`
and `complete`, and object-level `permissions`. The importer reads the agency
currency and refuses all mismatches without conversion. `units.time` and
`units.bookings` explicitly select `seconds`, `minutes` or `hours`; quantities
must convert exactly to whole seconds. `objects` maps each source object to an
array of independently grouped original report/capture descriptors. Every object,
including empty objects, needs its own stable ID mapping and permission. See
`tests/fixtures/scoro.mjs` for the executable synthetic documented format.

Each descriptor has `columns` (semantic field to original header/JSON field),
`grouping` (explicit dimension array), `format`, and either `artifact` or JSON
`pages`. CSV is exact UTF-8 text. XLS/XLSX files are original base64 bytes and
require an exact `worksheet`; formulas are refused and nothing executes macros,
external links or source notes. Legacy XLS accepts compound BIFF workbooks;
XLSX uses the bounded value-only ZIP decoder. `filters: "all-records"` declares
an unfiltered report. A date-only filter is `{from,to,includeArchived:true}`;
its union must cover every declared historical window. Other filters and missing
coverage produce findings and prevent apply. Distinct grouped reports reuse stable
source identities; conflicting values refuse apply instead of being summed.

JSON descriptors declare captured `apiVersion: "v2"`, a top-level `array`,
`pagination: {page,next,total}` mapping metadata field names, and ordered
`pages: [{artifact,cursor}, ...]`. Each original page must declare its sequential
page number, total pages and next cursor (null on the last page). A missing,
truncated or out-of-order capture cannot be applied. This is uploaded capture
intake; it never contacts Scoro or represents a live connection.

Shared source completeness additions for Scoro, Teamwork, Productive, Rocketlane
and Float: `administrator: true` is required alongside owner authorization.
`historyRange: {from,to}` supplies the independently reviewed source history
extent; the contiguous windows must reach both ends. Every original descriptor
requires `complete: true`. A filtered or truncated export cannot apply merely
because its retained rows add up.

`controls.clientFinancial` is a separately supplied source report, keyed by
source client, month and currency, with the same explicit metrics as
`controls.financial`. Both reports must reconcile. `outstandingMinor` is the
source invoice amount less its captured paid amount, grouped by the original
invoice month. `paidMinor` is grouped by payment date, so later-month cash does
not reduce an unrelated month's invoices. Unknown or missing required metrics
cannot be substituted with zero. The preview exposes `clientFinancial`, including
retainer opening, closing and signed carry balances. All controls and coverage
metadata are retained in the fingerprinted original manifest and installation
archive. Historical finance never grants native approval or settlement authority.

`controls.counts` holds independent source object counts. `controls.financial`
holds independent `projectId/YYYY-MM/currency` controls for raw, billable, billed
and unbilled seconds; bill/cost, expenses, invoices and payments in minor units;
scheduled/leave seconds, budgets and signed retainer balances. Every measure is
explicit, including zero. The fixture documents the field names. The preview
returns discrepancies and `canApply`; create requires its exact `fingerprint` and
a unique request `key`. At most ten unique source records apply per request.
Changed source identities conflict; a changed namespace is not a reconciliation.

`nativeDrafts: true` additionally prepares source-linked clients, people,
engagements, tasks, dated rates and time drafts. `projectLeads` and
`projectMembers` must explicitly map captured people. Only an owner create with
`confirm: "adopt-reviewed-native-drafts"` can apply these effects. No account,
grant, terms, approval, invoice issuance or payment settlement is imported.
Source invoice-line/allocation links mark time billed, blocking native rebilling
even after fresh native approval. Source finances remain labelled historical
evidence. `import:scoro:report` takes `namespace` and `groupBy` (`project`, `client`
or `person`) and returns reconciled controls and source records, including the
separate raw and billable durations, original offset timestamps and billing links.
Cutover is a separate MIGRATE-010 obligation and remains unavailable here.

### Teamwork.com source semantics

The same reviewed package protocol uses `provider: "teamwork"`,
`mappingVersion: "teamwork-v1"` and the `import:teamwork:*` actions. Uploaded JSON
captures declare `apiVersion: "v1"` or `"v3"`. Timesheet CSV/Excel, invoice
Excel/accounting exports and capture pages all retain original custody; they
must reconcile under the same stable identities. See
`tests/fixtures/teamwork.mjs` for every required semantic object and field.

Time maps positive integer `minutes`, `userWorkDate`, UTC `auditTimestamp`,
explicit `isbillable`/`isbilled` and optional `invoiceId`; `units.time` is
`"minutes"`. The work date is never recomputed from the UTC audit timestamp,
including across DST. Project `archived` is retained source evidence. Task lists,
subtask `parentId`, dependencies, milestones and proof decisions retain their
source relationships. A captured proof approval grants no native approval.
Value-retainer periods carry `familyId`, inclusive dates, signed `openingMinor`,
`allowanceMinor`, `usedMinor`, `closingMinor`, `carryInMinor` and `carryOutMinor`.
Opening plus allowance minus use must equal closing and outgoing carry; each
later period's opening/incoming carry equals the prior signed outgoing carry.
Project/month source controls reconcile time, invoices, payments, budgets and
retainer balances. Source retainer periods do not create native recurring bills;
RETAINER-001 through RETAINER-005 retain their ordinary native review doors.

### Productive source semantics

`provider: "productive"`, `mappingVersion: "productive-v1"` and
`import:productive:*` use the same review/journal/report doors. Manager-authorized
CSV/value-only XLSX table exports and uploaded v2 JSON captures must retain deals,
phases, service/phase/person rates, bookings, recurring budgets, time versions,
expenses, invoice attributions and retainer periods. The executable documented
synthetic format is `tests/fixtures/productive.mjs`.

Every time/current-version row captures its `unit` and it must match
`units.time`; worked and billable quantities are converted independently into
exact whole seconds. Each current time revision must reconcile to its retained
latest version. `draftInvoiced` requires an attribution with the captured draft
identity, even when there is no invoice number. `invoicedManually` remains a
billed state without manufacturing a number or native invoice. Either flag blocks
native rebilling after fresh approval. Each time row's captured `rateId` must
cover its person/service/phase/work date, and independently captured bill/cost
values must equal those quantities at the dated override. Retainer opening,
allowance, use and signed closing balances reconcile separately from recurring
budget history; neither creates native recurring billing authority.

All incumbent capture adapters now preserve numeric JSON lexemes before mapping
and reject duplicate keys rather than accepting a rounded/last-key-wins value.
Money descriptors may explicitly set `moneyUnit: "decimal-major"`; exact decimal
text with at most two places converts once to integer cents. Otherwise
`units.money: "minor-units"` (the default) requires whole integer minor units.
There is no inferred unit, rounded source decimal or currency conversion.

### Rocketlane source semantics and held cutover

`provider: "rocketlane"`, `mappingVersion: "rocketlane-v1"` and
`import:rocketlane:*` accept owner-authorized tracked-time reports and complete
uploaded v1 API captures. Source accounts map to client identities; phase/task
and ad-hoc time remain distinct. `minutes` is a positive integer, and captured
`auditEpoch` retains its explicit `units.auditEpoch` (`seconds` or `milliseconds`).
Source approval decisions and rate histories retain original identities;
current time names its exact approval and effective rate override. Neither
source approval nor imported rate history approves native work.

Allocations preserve `SOFT`/`HARD`, named-person versus placeholder identity,
explicit `minutes-per-day`, and the original unique `dates` inside the captured
period. No dates are distributed or invented and no placeholder becomes a real
person or receives access. Additional original invoice, payment and attribution
exports must be named in `financeExports.artifacts` with `complete: true`.
Limited time APIs alone cannot establish billing/payment completeness. Finance
allocation joins establish source-billed time and must reconcile independently
to invoices and project/month source totals. The synthetic documented package is
`tests/fixtures/rocketlane.mjs`.

Conservative default pending ct: `import:rocketlane:cutover-preview` reviews a
completed owner source job and fingerprints its current records, revisions,
original job fingerprint and agency currency. `cutover-approve` requires the
exact review fingerprint, a unique request key, a reason and
`confirm: "accept-source-comparison-only"`. It writes an owner-attributed audit
receipt for the source comparison only. There is no provider action, automatic
shutdown/deletion, native financial ownership transfer or payment authority;
operational cutover remains held. The same request cannot create a second
receipt. An accepted receipt holds source undo until the owner audits a
`cutover-withdraw` with its `id` and reason. These receipts remain historical
annotations after restore; fresh native owner authentication is still required.
MIGRATE-008 remains partial until the operational cutover policy is decided and
its resulting native ownership workflow is proven; MIGRATE-010 retains the
broader parallel-run and retirement comparison.


### Float source snapshots (MIGRATE-009, partial)

`import:float:preview/create/resume/read/report/originals/rollback/undo` uses
that same exact-fingerprint, live finance/owner, ten-record journal. Use
`provider: "float"`, `mappingVersion: "float-v1"`, complete contiguous calendar
year windows, explicit object permissions and independent counts/project-month
controls. `tests/fixtures/float.mjs` documents a synthetic two-window package.
The native Imports section provides preview, apply, retained originals and
source controls. This adapter does not contact Float or claim provider access.

Map `clients`, `people`, `projects`, `phases`, `rates`, `budgets`, `allocations`,
`time`, `workweeks`, `leave` and `deletions`. Float `/tasks` allocations are
separate from `/logged-time` actuals and `/timeoffs` leave. Uploaded v3 JSON
pages declare their array, page/next/total metadata and every original page;
CSV and value-only workbook rows use the same stable source identities.

- Allocations carry `projectId`, `personId`, `phaseId`, inclusive `from/to`,
  `unit: "hours-per-day"`, and the exact original `daily: [{date,hours}]`.
  No aggregate is distributed into invented dates. Split allocation/leave
  rows at month boundaries using original daily detail. `budgetId` and repeated
  `phaseBudgetMinor` must match one independent `budgets` identity; repeated
  task-row budget values never add to the project budget.
- Actuals carry `workDate`, `duration`, `billable`, their explicit `unit`,
  `rateId`, `billMinor` and `costMinor`. Rates retain person/project, effective
  date, historical cost and project bill rate. The latest applicable captured
  rate must reproduce actual cost/value exactly, rounded half up per entry.
- Workweeks carry non-overlapping effective `from/to` and all seven `weekdays`
  keyed `0` (Sunday) through `6`, in `hours-per-weekday`. Each actual needs a
  captured workweek covering its date. Leave retains exact daily hours.
- Deletion records carry a stable event `id`, `entity` (`allocations`, `time`
  or `leave`), `recordId`, positive integer `sequence` and timezone-bearing
  `auditTimestamp`. Identical repeated events across reports count once;
  conflicting event identity, duplicate sequence or a missing sequence refuses.
  The original target row remains in custody with `sourceDeleted: true` and is
  excluded from source totals. This never deletes native business records.
- `deletionCoverage: {complete:true,fromSequence,toSequence,missed:false}`
  declares the exact uploaded event interval. If `missed:true`, include
  `missedAt` and `fullComparison: {complete:true,asOf,artifacts:[...]}`.
  `asOf` must be newer than the missed interval and `artifacts` must name
  every mapped allocation, actual, leave, people, project, phase, rate,
  workweek and budget original. An old or incomplete comparison cannot repair
  missed coverage. This is reviewed uploaded evidence, not a live event-feed
  freshness or webhook claim.

Float currently imports historical source evidence only. `nativeDrafts:true`
refuses rather than silently omitting native capacity, allocation or leave
adoption. Native adoption and follow-on deletion reconciliation remain pending;
MIGRATE-010 retains operational cutover and billing-ownership obligations.


## Reviewed leave (RESOURCE-003)

`leave:request` and the compatibility action `save:leave` both create a requested absence with `personId`, inclusive `from` and `to`, positive `dailySeconds` and `note`. The private `note` must be exactly `Personal time`, `Vacation` or `Prefer not to say`; free text is refused, including medical or legal details. Staff and leads request only their own absence; finance can submit for a person. Neither submission changes capacity, accepts an existing record id or trusts a supplied approval status.

Only the owner uses `leave:decide` with the exact `id`, `revision` and `outcome`: approve or reject a request, or cancel an approved absence. The stored administrative reason is fixed by the outcome; optional `reason` must match that fixed text. Approval immediately recomputes staffing conflicts and supplies scoped in-app lead alerts. Every decision is audited. No outbound notification is sent. Previously declared absences retain their historical capacity effect and can be cancelled through the same owner decision controls.

Only the person sees their private category in state, revision history and pages. Other people's audit exports withhold raw leave payloads as hash stubs and retain the redacted decision view. HR-system synchronization remains RESOURCE-006.

## Consolidated invoices and partial time (INVOICE-002)

Finance may send `packet:create` with `consolidate: true` and approved sources from several projects or phases. The primary `engagementId` must supply at least one source; every project must have the same live client and currency. Packet approval and invoice issuance repeat these checks. Lines retain `engagementId`, `projectName`, `phaseKey` and exact source revisions; issued lines additionally freeze source and project snapshots and `remainingMinor`. A fixed charge’s remaining amount is its approved phase or project fee less its gross cumulative target.

`packet:partial` takes `engagementId`, the latest approved `budgetId` and `budgetRevision`, approved time `sourceId` and `sourceRevision`, integer `durationSeconds`, and `title`. It prepares a draft reserving the first available range of frozen billing seconds; ordinary packet approval and issue remain separate decisions. Portion prices are differences of cumulative half-up values, preserving the whole source amount through the final cent. Cancelled drafts release their ranges; the original cannot be edited or billed in full while any portion remains reserved. Capped engagements use `cap:draft`. Recurring principal billing keeps RETAINER-005’s existing schedule, consent and exception doors.

Consolidated documents count once in agency totals. Project and phase reports use their source lines; receipt, promise and dispute shares use cumulative half-up cents weighted by line amounts net of issued credits as of the report day. These are native report allocations, never provider settlement.


### Exact client invoice access

The native owner uses `invoice:release` with the issued invoice `id` and `revision`,
`contact` (an already email-confirmed native member without an internal Gauge grant),
`days` (one to thirty, default seven), `reason` and a unique request `key`.
The acknowledgement identifies an `invoiceAccess` record. Release sends no mail.
`GET /app/client-invoices/<access-id>` requires that recipient's live native session;
`format=pdf`, `format=detail-pdf` and `format=csv` serve only the retained original
and attachments chosen at issue. It exposes no internal state or finance permissions.
The native owner revokes with `invoice:revoke-access`, the access record's exact
`id` and `revision`, a `reason` and a unique request `key`.
Every document request rechecks live owner and recipient authority, expiry and the
issued revision; views are audited and recorded as `invoiceViews` with the PDF digest.
Finance sees the access and view history. Portable archives retain those business
facts but omit `g_invoice_access_authority`; a restored recipient needs a fresh release.
Verified sender, outbound invoice mail and bounce reconciliation are not implemented.


## Operational revenue journals (FINANCE-005, partial)

These are operational accountant inputs under a user-recorded policy. They do not certify ASC 606 recognition or post accounting. All writes use the ordinary native command door and request keys. In Billing, the owner can configure fixed-fee phase schedules and finance can prepare, review, approve, or withdraw phase journals. The phase cards show the latest approved balance for each scheduled phase. Approved journals join the Billing handoff selector.

The owner calls `revenue:schedule` with `engagementId`, exact approved `budgetId` and `budgetRevision`, `mode` (`service-delivery`, `milestone`, or `time`), `accountant`, `policy`, `reason`, and `accounts: {receivable, deferred, unbilled, revenue}` containing four distinct account references. One policy and account mapping bind each engagement to its exact approved budget. Phased terms support service delivery for each fixed-fee phase, up to that phase's approved fee. Unphased schedules continue to support all three modes. Duplicate creation is refused. The owner can call `revenue:policy` with the current schedule `id` and `revision`, `accountant`, `policy`, and an audited `reason` to revise only the recorded accountant instruction. Terms and journal accounts stay fixed; approved journals keep their original policy, while outstanding drafts need withdrawal and fresh preparation under the current schedule revision. Prior policy revisions remain in the ordinary revision history. There is no provider credential or automatic authority in the policy reference.

Finance calls `revenue:prepare` with `scheduleId`, `scheduleRevision`, `date`, and `evidence`. Every phased journal requires the approved fixed-fee `phaseKey`. Service delivery also takes `amountMinor`, reserving one delivery month per phase, or per engagement for unphased terms. Other modes take `sourceId` and `sourceRevision`: an approved accepted milestone with finance authorization, or approved billable hourly time with frozen economics. A source cannot be recognized twice. `revenue:approve` requires the draft `id`, `revision` and a review `reason`. Changed source revisions, prior approved recognition or invoice basis refuse approval; `revenue:withdraw` with a reason releases a draft for fresh preparation. Approved journals never change and closed agency periods refuse dated writes.

Finance state includes `data.revenueSchedules` and `data.revenueRecognitions`. Every journal retains its policy, exact sources, cumulative billed and recognized amounts, deferred and unbilled balances, prior balances and balanced mapped debit and credit movements. These are approval-time snapshots. Phased journals also retain the phase key and name. Their billing basis uses the immutable issued lines attributed to the engagement and phase, including line credits and voids through the journal date. Unphased journals use engagement-attributed lines and hold corrections to consolidated invoices for accountant reconciliation. To review billing with zero new recognition, prepare a journal with `journalType: "reconciliation"`, the schedule, date and evidence. It requires changed net issued value and records balanced movements in receivable, deferred and unbilled accounts. A phase can use this for its opening prepaid balance before service delivery. An unphased reconciliation requires a prior approved journal. One draft per schedule, phase and reconciliation date can be reserved.

For service delivery only, `journalType: "correction"` takes an exact approved original delivery `sourceId` and `sourceRevision` from the same schedule and phase, plus `correctedAmountMinor` (nonnegative), date and evidence. Its signed delta cannot take cumulative recognition below zero or above the approved fee. One correction per original delivery is supported; approved originals stay immutable. Every correction requires another active finance person or owner, including when no review limit is set; its author and non-finance roles cannot approve it. Scheduled work neither approves journals nor sends them to a provider. Changed invoice or prior-journal inputs still refuse approval. Milestone and time corrections and repeated delivery corrections remain unimplemented.

`handoff:prepare` accepts approved `revenueRecognitions` source references. Their separate `recognition` category carries the mapped balanced journal and balance reconciliation in the immutable CSV details. Phase journal details include `phaseKey` and `phaseName` beside the reviewed balances. The ordinary exact-artifact `handoff:record-result` reconciles accepted and rejected recognition amounts and never claims independently verified provider acceptance or posted accounting.

## Read-only accountant grant (GOVERN-003, partial)

The owner assigns `grant` with `role: "accountant"`, an active `operatorId`, `personId`, and `enabled`. An accountant's `GET /api/gauge/accountant` lists reviewed accounting handoffs, their separate control totals and user-recorded results, and completed operational close identities. `GET /api/gauge/handoffs/{id}` allows accounting inputs only; payroll inputs are refused. Accounting expense downloads omit private unit-rate snapshots, FX approval metadata and finance review notes for accountants, preserving exact approved source revisions, amounts, currencies and remaining accounting details. Finance and owner downloads retain the original immutable bytes and hash. The accountant view is deterministic and identified by `x-gauge-artifact-view: accountant`; `x-gauge-artifact-sha256` hashes the downloaded bytes, while `x-gauge-source-artifact-sha256` binds the immutable finance original. Finance can record a receiver result using the hash of either exact download. The result keeps the hash of the CSV the receiver used and reconciles its exact line identities and quantities. The complete finance artifact remains in the handoff. `GET /api/gauge/closes/{id}` downloads operational close evidence. The Review page provides these read-only links.

Every Gauge mutation is denied to this role, including time, invoices, journal approval, grants, invitations and keys. All other Gauge read doors are denied, including raw state, audit exports, histories, archives and invoice documents. Every read rechecks the live native session and grant version; revocation immediately refuses further downloads. This bounded scope is a conservative default awaiting ct approval. Client roles and configurable grants remain absent.

The owner can assign `role: "resource-manager"` with `personId`, nonempty `engagementIds` and `planningPeople` arrays (up to 100 each), and an audited `reason`. This explicit scope authorizes only `save:staffing`, `save:resourceRequests`, `resource:fill`, `staffing:preview` and `staffing:apply`. The Staffing page reuses these ordinary command doors. State exposes only selected project identities, selected skill profiles, calendars, approved private-labeled leave, staffing and resource requests; global availability deducts competing bookings without disclosing their sources. Private costs and custom fields are excluded. Raw histories, downloads, invoices, time changes, identity operations and all other mutations are refused. The granting owner must remain active, and live grant versions enforce immediate narrowing and revocation. Native Access provides the explicit project and roster selection. These planning semantics are a conservative default pending ct approval.


## Reviewed Float native adoption

These commands require the native owner session and a unique request key. Every
mutation repeats authority and exact revision checks in its committing batch.
Imports exposes the same commands with visible text controls.

- `floatAdopt:preview` takes the imported `namespace` and a reviewed `config` with
  `projectLeads` (source project ID to captured person ID) and `projectMembers`
  (source project ID to captured person IDs). It returns the exact `fingerprint`,
  effect counts and findings. A completed, reconciled source import is required.
- `floatAdopt:create` takes that same input, `fingerprint`, a review `reason` and
  `confirm: "adopt-reviewed-float"`. It creates one resumable journal per source
  account. Exact replays return that journal; changed mappings are refused.
- `floatAdopt:advance` takes journal `id`, `revision` and `reason`. Each batch
  creates at most five native effects: source-linked clients, people and projects,
  exact effective weekday calendars, tentative daily staffing and explicitly
  owner-reviewed approved daily leave. The bounded adapter admits at most 1000
  native effects. Actual time and historical finance stay source evidence.
- `floatAdopt:deletion-preview` takes adoption `id` and a complete original Float
  `package` containing the continued deletion capture and independently reconciled
  source controls. Previously captured events cannot change. All retained source
  object values must match; changes beyond deletions need a separate migration.
  Missing or gapped coverage refuses. A missed interval needs a newer complete
  original comparison. The preview binds exact linked native revisions.
- `floatAdopt:deletion-start` takes the same package and ID, returned `fingerprint`,
  `reason` and `confirm: "delete-linked-untouched-float"`. It records reviewed
  original custody and creates a bounded continuation journal.
- `floatAdopt:deletion-advance` takes adoption `id`, current `revision` and `reason`.
  It removes at most five linked untouched native daily effects per batch.
  Committed staffing, later edits, native approvals or delivery-plan dependencies
  hold removal. Original evidence, exact revision history and audited receipts
  remain, including after installation restore. Replayed captures apply once.

Source reversal is held while a native adoption journal exists. These commands
create no operator grants, native source-time approval, provider deletion or
financial cutover authority. MIGRATE-010 retains cutover; CONNECT-013 retains live
provider access. `data.floatAdoptions` is visible only to the native owner.


### Toggl Track Detailed Report

Through `POST /api/gauge/command`, the native owner sends
`import:toggl:preview` with
`package: {account, leadEmail, timezone, sourceAdmin, from, to, controls, filename, base64}`.
Use the source workspace ID as `account`, the original CSV filename, and the exact
CSV bytes encoded as base64. `sourceAdmin: true` attests that a workspace administrator
exported the full date window unfiltered with rounding off. `from` and `to` are
inclusive ISO dates. `controls: {rows, worked, billable}` contains the source report
entry count and two independent duration totals in `HH:MM:SS`. The response includes
physical and unique counts, client/month totals, existing mappings and blocking
findings. `import:toggl:create` takes the reviewed package, the preview `fingerprint`
and a unique request `key`. Use `import:toggl:read` with the returned job `id`.
For `import:toggl:resume`, `import:toggl:rollback` and `import:toggl:undo`, send the
job `id`, its `state`, its `fence` as `revision`, and the key
`{id}:{verb}:{state}:{revision}` with the verb `resume`, `rollback` or `undo`.
Retrying a committed step returns its recorded progress. `GET /api/gauge/imports/{id}` returns the original CSV and
review settings as JSON. Add `?file=csv` for the exact CSV bytes. See [MOVE-IN.md](MOVE-IN.md#toggl-track-move-in)
for export settings, identity rules and limits.

## Complete historical source controls and original custom fields

Harvest completeness now requires original `finance.json`, coverage and independent counts for expenses, estimates, invoices, payments and retainers, mandatory raw and billable time-cost controls, and independent client, month and currency financial totals. Preview returns `financialCounts` and `financialControls`. Signed retainer carry, refunds and invoice-cohort paid amounts remain distinct from dated cash. Original source finance uses finance-only archive downloads and grants no native issuance or settlement authority.

### Harvest invoice cutover

Native finance and owners call `import:harvest:cutover-preview` with a completed Harvest import `jobId`, a `cutoverDate` on the first day after the comparison month, and independently reconciled `invoiceCount`, `invoiceMinor`, `paymentCount` and `paymentMinor` from that month's USD shadow ledger. Counts are whole numbers and totals are signed USD cents. The preview compares original invoice dates and receipt dates separately. It returns both totals, any blockers and each positive opening with its source reference, original dates, exact amount and fingerprint.

For adoption, map `projectId`, `dueDate` and the original invoice number as `reference` under `manifest.finance.columns.invoices`. Map `reference` to the source ID column when it is also the original invoice number. The USD invoice must resolve to an active imported client and that client's USD engagement. Payment history must begin on or before the original invoice date. Payment or refund activity already captured on or after cutover holds that invoice for reconciliation. The full original finance download retains fields outside the structured mappings.

The native owner calls `import:harvest:cutover-adopt` with the same comparison inputs, the `invoiceId` and its `fingerprint`, `confirm: "adopt-harvest-opening"`, a `reason` and the usual request `key`. The command creates one immutable native receivable at the cutover date for the exact opening cents. The same key and inputs return the original acknowledgement. A second request key for the same Harvest account and invoice is refused. Billing links back to the retained source invoice and supports manual receipts dated on or after cutover. A client receipt must itself be dated on or after cutover to allocate it to the opening balance. The receivables API reports these balances in `openingBalanceMinor`; statement CSVs with adopted invoices include an opening balance column. Original billing and earlier collections stay in the Harvest archive.

Forecast captures use original page envelopes and a separate original `forecast-metadata.json` containing independent per-object counts and source history coverage. A flat array or administrator completeness attestation alone cannot establish coverage. CSV metadata binds the independent row count to the exact original SHA-256. See MOVE-IN.md for the bounded envelope and field mappings.

`field:import-preview` and `field:import` additionally accept original `source-custom-fields-v1` exports from each documented source importer. The existing owner-only field door preserves both CSV originals, source field and value identities, explicit source type and scope maps, reviewed native relationships and all seven native types. Values remain private to finance; later source imports cannot inherit wider native visibility. The exact package, mappings and native value histories remain portable. The owner-only `field:import-undo` door takes the current import ID and revision plus a reason. It restores untouched adopted values and their prior source and version metadata, preserves later native edits, retires unused imported definitions while retaining source schemas and original journals, and refuses stale reversal or silent reapplication of an undone source revision. Broader native financial adoption and cutover remain outside its authority. See MOVE-IN.md and `tests/fixtures/source-custom-fields.mjs` for the format.

## Reviewed client scope requests

Native owner and finance sessions use `change:preview` with `asOf` and `changes` on the FINANCE-003 basis: one scope alternative and optional deadline alternatives from the same engagement. `change:prepare` binds the fingerprint, name, reason and latest `previousId`. A different owner or finance person reviews that exact version using `change:review`. One person cannot self-review through another role or account. Internal approval retains its label and supplies neither client consent nor adoption authority. Ordinary `projectScenario:adopt` refuses change requests.

`change:release-review` is native-owner-only and takes the exact `id`, `revision`, confirmed `contact` with current review-enabled sponsor access to that project, customer `description`, `reason` and one to 30 `days` (default seven). It sends nothing. Release generates a closed immutable customer document from the stored comparison: prior and proposed scope, currency, amount, effort, rounding, expense allowance and dates. Costs, margins and internal review reasons are absent. Release shows a key once and stores only its hash in installation authority. Replacement releases invalidate previous keys. The release binds the project invitation and the issuing-owner and recipient versions; a lifecycle change requires fresh release. `change:revoke-review` immediately removes the exact `reviewId` authority.

The invited project lists only released changes that pass the same current review and live authority checks as the review page. Superseded, withdrawn, expired, revoked and stale reviews are omitted. The native recipient opens the exact document at `/app/client-changes/CHANGE_ID/REVIEW_ID`, from the invited project or by entering the separately shared review key. Both require current review-enabled sponsor access under the invitation used for the release. The API at `/api/gauge/client-changes/CHANGE_ID/REVIEW_ID` accepts the key in `x-gauge-review-token`, never a query string. Both doors recheck current recipient, owner, expiry, project scope, baseline and supersession. The form and API accept an exact `revision`, request `key`, `outcome` and `reason`. An accepted outcome additionally requires `signatureName` and boolean `consent: true`. The retained signature binds the native confirmed account, typed name, document digest, change fingerprint and response revision. Rejection retains its reason without fabricating a signature. Responses alone change no business record outside the comparison and audit.

`change:adopt` requires a native owner, exact current `id` and `revision`, request `key` and explicit `reason`. It refuses pending, rejected, stale, superseded, revoked, expired or restored authority. Live sponsor permission, recipient and releasing-owner versions and the complete native baseline are checked again in the transaction. The native scenario planner applies exactly the accepted effect set atomically, once. Prior approved terms remain intact; new terms reference that prior record and the signed change. No packet or invoice is created. A successful retry with the same request key returns the original acknowledgement; changed content and a fresh second adoption are refused. Adopted customer terms remain readable while their review authority is live.

Default ADOPTED pending ct for SALES-005: explicit owner release, native identity-bound client consent and separate once-only native-owner adoption. This is not an external signature-provider or legal-compliance claim. Internal review remains internal. Archives retain the exact document, signed response, comparison and history, exclude all review authority and cannot resume adoption. CONNECT-018 retains broader external signature-provider handoffs.

## Exact client delivery review

The native owner uses `milestone:release-review` with exact milestone `id` and `revision`, a confirmed recipient `contact`, an explicit client `description`, reason and optional `days` (one to 30, default seven). The current delivery must have no decision. The command retains review history inside the milestone and creates separate installation authority. For a separate review-key release, the first acknowledgement also returns `token`. Storage retains only its SHA-256 hash. Replaying the same request returns the acknowledgement without the token. Save the token when first shown; it cannot be recovered from state, history, audit or receipts. Existing releases made before token protection require a fresh owner release. `milestone:revoke-review` takes the current milestone revision, `reviewId` and reason. No mail is sent.

The confirmed non-staff recipient supplies `X-Gauge-Review-Token` with the shown-once value and their native session when reading `GET /api/gauge/client-milestones/<milestone-id>/<review-id>`. It exposes only the released name, delivered date, description, exact delivery ID, current revision, expiry and that recipient’s own confirmed response summary. Staff-recorded decisions and other reviews never project internal reasons or become client confirmation. The same route accepts JSON POST with request `key`, current `revision`, `outcome` (`accepted` or `rejected`) and reason, with same-origin checks and a 16 KiB bound. The server supplies recipient identity, date and delivery binding. A rejection creates an owned issue; changing the delivery invalidates access. Native session, current owner authority, exact recipient email, absence of an internal grant, expiry and revocation are fenced in the committing batch. Client responses create no packet or invoice and cannot authorize finance. Full archive restore preserves decisions and release history while excluding recipient authority. Every access attempt to an existing review is recorded with method, status and actor in the business audit. The owner opens the Client review access audit link beside the milestone to inspect it. ct approved this bounded PARTIAL release policy on 25 October 2026; the owner release and revocation forms and direct recipient decision screen are available. CLIENT-004 retains recipient accounts and delivery notifications.

## Invoice email delivery

After `invoice:release` authorizes the retained issued document for its confirmed recipient, the native owner may call `invoice:queue-mail` with that access `id` and `revision`, a connected `sendgrid` or `resend` `connectionId`, and an explicit `reason`. Queueing sends nothing. One access release owns one durable mail job; its event in `commercialEvents` has type `invoice-delivery` and binds the invoice revision, retained PDF digest, recipient and job. The configured `MAIL_FROM` address must be verified by the selected provider.

The owner dispatches that exact job through `providerJob:dispatch`. The provider accepts the retained invoice PDF and selected detail attachments with their original bytes. The message contains the exact hosted page, invoice revision, PDF digest and durable delivery reference. Acceptance records an opaque provider message ID and remains separate from mailbox delivery. Revoked or expired recipient access refuses dispatch; an uncertain submission never retries automatically.

`invoice:delivery-readback` takes the delivery event `id` and `revision`. Readback checks the accepted message identity, recipient, subject and durable delivery reference. SendGrid additionally retains the exact Email Activity message ID separately from its submission ID. Delivery failures remain actionable beside the invoice. Missing provider permissions or unavailable history stay unresolved; suppression lists never stand in for exact-message bounce evidence. A fresh explicit owner authorization is required before another send. Provider reconciliation snapshots include both proposal and invoice delivery sources. Restore keeps the immutable documents and delivery history while dropping installation authority and credentials.


## Agency Stripe payments

The native owner connects Stripe on Access using the existing sealed provider custody form. Choose `stripe` and enter compact JSON containing `secretKey` and `webhookSecret`. Only that password field accepts provider credentials; provider account labels and invoice references must never contain them. Keys, ciphertext, provider receipts, payment consent and execution claims do not leave in an installation archive. Restored hosted addresses stay inactive in Gauge until fresh connection and owner review.

`stripe:account` takes the provider connection `id` and `revision`. It reads merchant requirements and canonical live or test mode. Complete onboarding and resolve Stripe restrictions in the agency Dashboard before live collection. `stripe:checkout` takes the exact invoice `id` and `revision`, `connectionId`, `method` (`card` or `us_bank_account`) and positive integer `amountMinor`. Partial amounts reserve only their exact outstanding amount; active or uncertain instructions cannot be issued twice. Explicit `testMode: true` is required for test credentials and cannot authorize live collection. ACH needs a USD invoice and an eligible enabled merchant account. The payer enters payment information only at the returned Stripe-hosted checkout.

`stripe:reconcile` takes a payment link `id` and `revision`. Current Session, PaymentIntent, charge, refunds, disputes and balance transactions determine the outcome; hosted return pages and callback order never establish cash. ACH processing and unavailable processor balances remain pending. Only canonical successful collection with an available balance allocates cash. Refunds, disputes and returns reduce the allocation using immutable dated signed entries. Fees retain their provider currency; a different fee currency never becomes an invented converted amount. Excess principal stays explicitly unapplied.

`stripe:refund` takes the processor payment `id` and `revision`, `amountMinor`, `reason`, and an `ownerInstruction` exactly matching `Refund AMOUNT CURRENCY for payment ID`, with AMOUNT in integer cents. Gauge records a durable claim before the external request and uses Stripe idempotency. An unconfirmed request requires reconciliation, never another automatic submission. Acknowledgement alone does not alter paid cash.

Configure Stripe to POST signed events to the exact connection URL shown on Access: `/api/gauge/stripe/webhook?connectionId=ID`. Raw bytes, timestamp tolerance and HMAC are verified, the event is retrieved through Stripe, and only its safe canonical projection is retained once. Callbacks create a needs-owner-reconcile signal; they authorize no allocation or refund. `stripe:poll` explicitly reads the next due batch of at most ten instructions; no unattended schedule ships under the pending policy.

`stripe:payout` takes `connectionId` and `payoutId`. Gauge paginates automatic payout membership, excludes the payout's own debit, and reconciles member net amounts against the payout amount. Manual payout membership is refused. A paid Stripe payout remains distinct from independent bank reconciliation.

These payment controls currently use the conservative native-owner policy awaiting ct approval. Finance retains existing invoice balance reads; provider metadata stays owner-only. `tests/journeys/stripe-native.mjs` runs the public payment and archive journeys. `tests/journeys/stripe-sandbox.mjs` uses only an explicitly injected held Stripe test key for the real hosted checkout and readback journey.

## Client project and delivery review

The native owner uses `client:invite-project` with `engagementId`, a confirmed non-staff `contact`, `days` (one to 30) and a reason. Invite and native email confirmation happen through the existing Access door first. A fresh invitation replaces earlier authority for that recipient and project, so later revocation cannot fall back to an older grant. The command sends no notification and grants no monetary access. Native finance uses `client:share-money` with the exact invitation `id` and `revision`, the individual monetary choices (`yes` or `no`) and a reason. `client:revoke-project` takes that exact identity, revision and reason. These commands use ordinary request keys and committing authority checks.

The recipient opens `/app/client-projects/{engagementId}` or reads `GET /api/gauge/client-projects/{engagementId}` after native sign-in. The closed projection contains the invited project scope, deliverables, milestones, authorized review links and retainer statements. Finance-selected approved budget amounts and aggregate burn appear only when expressly shared. Burn reports whole-project approved effort, separately provisional stopped pending effort, and frozen approved hourly commercial work value in the project currency, never staff costs or rates. Missing approved hourly values keep the total unknown beside a known subtotal and missing-value count; these figures are not invoiced or paid amounts. Retainer value statements and currency custom fields each require their own current monetary-sharing choice. Client, project and task custom fields require everyone visibility under both the current definition and the value’s saved definition version. Broadening a definition never publishes an old private value; an explicit audited resave publishes its new version. The projection carries the selected value and definition revisions, never a staff record. Source traces contain work date, duration, status, service and revision, without staff names, notes, costs or private rates. Current recipient, releasing owner, client identity, expiry and invitation revision are checked again before returning data. Internal routes grant no additional rights. Archives preserve business audit but exclude project recipient authority.

Owner milestone controls release one exact delivery under the existing `milestone:release-review` policy. Recipients without current project access need the shown-once key and `/app/client-milestones/{milestoneId}/{reviewId}` link shared separately; current project recipients open the released review from their project page. The owner can also [post a portal notification](#in-app-delivery-notifications). The key is entered in a POST body, never in the address. Native recipient review and reasoned acceptance or rejection reuse the exact API authority and transaction checks. Rejection opens its owned issue. Acceptance creates no packet or invoice and does not authorize finance billing. All new controls have visible text labels.

ct approved the project invitation policy with riders on 26 October 2026. The project carrier is proved by clientPortalJourney, including exact-delivery decisions, renewable access, current owner-version fences and independent monetary selection. CLIENT-003 and CLIENT-004 retain their separately named work. The native journey now proves selected aggregate burn, permitted custom fields, nonzero retainer rollover, linked corrections and value statements, and full restore with no recipient authority. A fresh matching email remains refused after restore until the new installation owner issues a new invitation; monetary sharing starts off and requires a separate finance choice. The bounded direct-delivery carrier uses the existing ct-approved policy.


### Client invoice financials (CLIENT-003)

The Financials section on an invited sponsor’s project lists retained invoices
explicitly released to that recipient for the same client and project. An exact
invoice release is the monetary sharing choice for that invoice. Each invoice
shows its currency, issued total, issued credits, recorded and allocated
receipts, and outstanding balance. A void has zero outstanding. Unapplied
client receipts, private references and internal dispute notes remain private.

`GET /api/gauge/client-projects/{engagementId}` returns these summaries in
`financials` for sponsors. The returned invoice page and PDF links carry the
project ID and recheck both the invitation and the exact release on each read.
The separately issued invoice link retains its independent recipient policy.

Submit a dispute through Financials or
`POST /api/gauge/client-projects/{engagementId}/disputes` with JSON
`{key, accessId, accessRevision, revision, amountMinor, reason}`, where
`revision` is the issued invoice revision. The native sponsor session and
same-origin request are required. Gauge records the dispute on the agency’s
current date. An invoice can have one open dispute, and the amount must be
positive and within the outstanding balance when committed. A retry with the
same key returns its acknowledgement while access is current. Billing shows
the client submission to finance through its existing dispute review controls.
The dispute leaves the invoice balance unchanged. Finance can still resolve an
open dispute on the retained original after voiding it.

Each invoice summary includes `latestClientDispute` for the signed-in sponsor’s
own submission. It is `null` if they have submitted no dispute for that invoice.
The summary includes the disputed `amountMinor`, `openedDate`, `status`, and,
once finance resolves it, the `outcome` and `resolvedDate`. The portal shows
the same result and keeps finance’s resolution note private.

### Renewable project invitations

`client:invite-project` accepts either `days` from 1 to 30 or `months` from 1 to 12. Calendar-month access clamps to the final day of the destination month. `client:renew-project` takes the invitation `id`, current `revision`, duration and audited `reason`; only a current native owner renews, without re-entering the recipient. An expired or stopped releasing owner grants no access; renewal binds the current owner and authority version and preserves the expressly selected monetary choices. A changed client relationship requires a fresh invitation.

`GET /api/gauge/client-projects` and `/app/client-projects` list exactly the signed-in recipient's currently authorized projects. Project links open exact released milestone reviews without requiring their separate review keys. Every response still rechecks the current project invitation and exact delivery authority, including inside a decision transaction. The separate shown-once key remains available to recipients without current project access.

`client:share-money` now requires an explicit `yes` or `no` for each of `shareBudget`, `shareBurn`, `shareRemaining`, `shareValue` and `shareFields`. They select the approved budget amount, approved hourly commercial burn and provisional effort, remaining budget after approved hourly work, retainer value statements and public currency custom fields independently. Remaining budget becomes unknown when approved hourly value is unknown; this is not an invoice or payment balance. Migration retains previously explicit sharing choices. Fresh invitations disclose no monetary detail. All choices are audited; invitations, renewals, sharing and revocation send nothing. Invitation and renewal email notices belong to CLIENT-004.

Project invitations capture the releasing owner’s authority version. Deactivation or an authority change permanently stops that version, even if the former owner is later reactivated. A current owner explicitly renews it. Invitations created before this version binding remain stopped until renewal; migration preserves their separate monetary choices.

### In-app delivery notifications

On the owner’s **Release exact delivery for client review** form, select **Notify in the client portal**. API callers pass `notifyInPortal: "yes"` to `milestone:release-review` with the exact milestone revision. The recipient must be a current sponsor on that project with delivery review enabled. The command records the exact invitation and delivery in the release audit and returns the usual acknowledgement without a review key. Omit the choice or pass `"no"` for the separate review-key flow.

The recipient’s **Client projects** page shows pending **Delivery notifications**. `GET /api/gauge/client-projects` returns them in `notifications` with the exact milestone, review and delivery IDs, the project and delivery names, delivered date and review link. Opening a notice rechecks the invitation and delivery. A decision clears the pending notice. The current released review remains available from the project while permission lasts. Superseding the delivery, revoking the invitation or revoking the review removes the notice and closes the link. An invitation replacement cannot inherit it. Installation archives retain the exact notice and audit history. A restored installation requires a fresh notice release under its own invitation. This choice posts only inside Gauge.

## Weekly client status reports (CLIENT-002)

On an engagement, the assigned native lead or finance opens **Weekly status reports** and publishes a week ending. Each publication keeps the delivered work, remaining work, project and milestone forecast dates, risks and next decisions. **Revise this week** starts from the latest version for that date. Publishing gives the revision its own link and keeps earlier versions and their responses readable.

Use `client:publish-status` on `POST /api/gauge/command` with a request key, `engagementId`, `engagementRevision`, `reportDate` (YYYY-MM-DD), `delivered`, `remaining`, `risks` and `decisions`. Supply an optional `forecastDate` and up to 30 `forecasts` entries with `milestoneId`, `milestoneRevision` and `forecastDate`. To revise a publication, supply the latest report's `id` and `revision`. The week ending stays the same.

The invited client opens a version from the project's **Weekly status reports** list. A direct report link returns a signed-out reader to that version after sign-in. `GET /api/gauge/client-projects/{engagementId}` lists summaries under `statusReports`. A recipient reads a specific version at `GET /api/gauge/client-projects/{engagementId}/status-reports/{id}` and replies at the same path with POST. Supply a request `key`, the report `revision` and an `outcome` of `acknowledged`, `comment` or `question`. Comments and questions require `message`. Questions require a `milestoneId` from that version. Acknowledgement is once per recipient per version. Recipients see their own responses and the assigned lead and finance can read all responses on the engagement.

The report captures whole-project approved hourly work value and effort when published, along with the remaining balances of retainer periods whose active dates cover the week ending. Current finance settings apply to every version. Sponsors need `shareBurn` for the burn section and `shareValue` for the retainer balances, including hour-based balances. Both start off on new invitations. Reports include only commercial aggregates and client-facing text and dates. Invitation revocation takes effect on the next request, including reply retries.

## Client intake and follow-through

On an engagement, the assigned lead or native finance opens **Request client inputs**,
sets the questions, requested file, due date, first in-app reminder and repeat interval.
The invited recipient opens the existing client project, fills the form and uploads
one file per submission. Empty answers and a missing file may be submitted for review;
acceptance refuses either omission. Rejection requires a reason and leaves the request
due. Every new submission keeps the earlier answers, file and review decisions.

Native commands use the normal request key and exact revision:

- `intake:request`: engagementId, title, questions (an array or one question per line),
  fileLabel, due, reminderOn and everyDays (one to 30 calendar days).
- `intake:review`: id, revision, outcome (accepted or rejected) and reason.
- `intake:remind`: id, revision, on and reason; advances the reminder by its interval.
- `intake:escalate`: id, revision and reason; records the blocked input for its lead.

The recipient form posts multipart data to
`/app/client-intake/<engagementId>/<requestId>` with key, revision, answer0 onward and
file. Only the current invited project recipient may submit; a native staff command
cannot impersonate that person. Request-key replay creates one submission, changed
content refuses, and revocation also refuses an already successful replay. Every
write checks live authority inside its committing batch. Submitted intake remains
due until its latest complete revision receives explicit lead or finance acceptance.

Files are limited to 512 KiB. The submitting recipient while invited, the assigned
lead and native finance can download exact retained bytes from
`/api/gauge/intake-files/<fileId>`. Download always uses an opaque attachment with
content sniffing disabled. Another project, unrelated staff and other recipients
cannot read the file. No file executes and no invitation or intake command sends mail.
Archives retain requests, file versions, decisions and reminders; restored data carries
no project recipient authority.

A delivery template accepts intakeForms with title, questions, fileLabel, everyDays
and offsetDays. Applying the exact immutable template creates each requested intake
on the agency business calendar. Later template versions do not rewrite requests
already created. The template editor carries one intake form; the command may carry
several.

Optional chestUrl and blotterUrl retain a reference to broader shared-file work in
Chest or accounting-practice requests in Blotter. They must be HTTPS links without
embedded credentials, query data or fragments. Opening a reference leaves Gauge and
uses the other product's permissions; Gauge neither fetches it nor grants access.


### Forecast backtesting

A native owner previews a read-only comparison with `learning:preview` through `POST /api/gauge/command`. Select one to fifty original converted project estimates with `selections` entries containing `engagementId`, `engagementRevision`, `estimateId` and `estimateRevision`; provide `name`, `reason`, `completedThrough` and a `candidate` with `role` and integer `basisPoints` (10000 keeps original effort). Optional `excludedClients` entries bind a client `id`, `revision` and exclusion `reason`. Review exposes the same selection and comparison forms.

The current comparison supports completed fixed-fee projects with approved actual work, completed tasks and no later committed work. Exclusions and incomplete inputs are explicit. Effort MAPE and margin error use the same eligible projects; fewer than five yields insufficient history. The original estimate retains fixed fees and cost assumptions, while final margin uses FINANCE-006. A candidate changes only its selected role effort and corresponding retained estimated cost. Currencies are never pooled, and missing costs remain unknown.

`learning:save` takes the same inputs plus the preview's `sourceDigest` and a fresh request `key`. It refuses changed sources and keeps immutable numeric scores, exact source references and selection reasons in `learningCohorts`, with an owner-only audit. The installation archive carries this business evidence without adding execution authority. Saved score figures and their comparison revision are included in the ordinary report calculation CSV. Payment-timing evidence remains unavailable; manual bank receipts remain user-recorded. No comparison offers adoption, changes an estimate or executes a payment.


### Client role ceilings (GOVERN-003)

The existing project invitation accepts `clientRole` as `sponsor` or `collaborator` and `reviewEnabled` as `yes` or `no`. Omitted fields preserve the existing sponsor behavior. A collaborator always has scope and delivery decisions disabled; explicitly requesting otherwise returns 403. The native owner alone sends `client:configure-role` with the current invitation `id`, `revision`, those two choices and a reason. Unsupported roles are refused. The command changes the invitation revision and records its decision in the business audit. It never grants an internal Gauge role.

Collaborators see project scope, tasks, milestones and permitted nonmonetary custom fields. They see no budgets, burn or retainer statements. Finance sharing cannot widen that ceiling. A sponsor may inspect finances only after the separate finance sharing command, and may decide separately owner-released scope, change orders and exact deliveries. Turning review permission off refuses the next review request and previously successful decision replays. Changing a sponsor to collaborator clears monetary sharing; a later sponsor assignment requires fresh finance sharing.

A delivery-only invitation also refuses independently released invoice and commercial-proposal documents for the same client. Revocation preserves an inert deny record until an explicit replacement invitation; removing project access cannot revive an older exact-delivery review. Authority remains excluded from business archives under the existing project-authority table policy. No notice is sent. This conservative client-role policy awaits ct approval. General configurable native roles remain a GOVERN-003 gap.

### Exact project scope sign-off (GOVERN-003)

On an engagement's **Client project access** panel, the native owner releases the saved scope to a current sponsor with review permission. The `scope:release-review` command takes the invitation `id` and `revision`, the `engagementId` and `engagementRevision`, the current `reviewRevision` if there is an earlier release for that invitation, a reason, and 1–30 `days` (default seven). A replacement release gets a new review link. An already decided engagement revision requires a new saved engagement revision before another release to the same invitation.

The project read includes `scopeReview` with the link and current outcome when the release is accessible. The sponsor can open `/app/client-projects/ENGAGEMENT_ID/scope/RELEASE_ID` or `GET /api/gauge/client-projects/ENGAGEMENT_ID/scope/RELEASE_ID`. Posting to the API route takes the release's current `revision`, a request `key`, an `outcome` of `accepted` or `declined`, and a reason. The decision records the exact engagement revision, released document digest, responder and time. A release expires or stops on a change to the engagement revision, sponsoring authority or releasing-owner lifecycle. Releasing a new version preserves the previous evidence. The decision is independent of the scope edit, change-order adoption and billing workflows. Archives retain scope evidence and exclude the project invitation needed to use its links.

Existing change-order releases are carried forward only when they can bind to an eligible current invitation. Releases without one require fresh owner action. A review key cannot bypass the sponsor permission or revive a review after the invitation is replaced.



### Saved report snapshots and native downloads

`saved:save` creates a profitability or utilization definition from the existing custom-field datasets. It accepts `name`, `dataset`, `group` (a permitted custom field), `from`, `to`, `customFilters`, `measures` (permitted numeric or currency custom-field IDs), and `columns`. Profitability columns are `budgetMinor`, `costMinor`, `earnedMinor`, `marginMinor`, `eacFeesMinor`, `eacCostMinor` and `forecastMarginMinor`; utilization columns are `approvedSeconds`, `billableSeconds`, `availableSeconds` and `utilizationPercent`. These select existing calculations; arbitrary expressions never execute. Omitted columns retain the dataset defaults. Editing supplies the definition's exact `id` and `revision`, keeps creator identity and appends ordinary business history.

`GET /api/gauge/saved/:id` returns the definition, permitted result, displayed table, formulas, overlap warning and source fingerprint. The native Review form opens the same view with `savedReport` in its query. Finance can read saved definitions; a lead reads only their own utilization reports. Current field policy and project access are checked again at each read; narrowing access to a retained project refuses the saved read.

Append `.csv`, `.xlsx` or `.pdf` to the saved-report endpoint and send its exact `revision` and `fingerprint` query parameters. Each native download contains the same captured rows, exact minor units, seconds, formulas and explicit unknowns as the displayed table. Source or definition changes require reopening the report. Text is formula-safe, currencies remain distinct and overlapping cohorts cannot be summed. Restoring business records preserves definitions and history, without restoring sessions or grants. Scheduling, outbound sending, warehouse delivery and BI feeds remain unavailable.
## Invoice collection assumptions

Native owner and finance sessions may submit `cash:approve` with a request key,
`from`, `to`, `asOf`, `engagementId`, `sourceKey`, `fingerprint`, an integer
`collectionPercent` from 0 to 100 and a reason. The source key and fingerprint
come from the cash item's `probabilityBasis`. An existing assumption also requires
its exact `id` and `revision`. Blank or null percentage restores the client
fallback; zero means no expected collection. The Review cash section offers the
same source-specific approval form.

The approval retains the finance approver, source references and immutable prior
revisions. Changed scheduled amounts, dates, source revisions or payment terms
invalidate it; the report labels the client fallback and asks for renewed approval.
A client probability change alone does not replace a valid invoice override.
One issued invoice override applies to every project share of that document, with
one approval revision. It applies to the remaining collectible balance, including
promised portions, after dated receipts, credits and standing disputes. Exact
scheduled retainer fee and fixed-source approvals follow their frozen source
identities into an issued invoice; combined documents retain each source's share
rather than applying that percentage to unrelated lines. Regrouped hourly cycle
projections need a separate issued-invoice approval. The invoice original,
approved commercial terms and payment records are never edited by an assumption.

Cash items show collectible open amounts, applied percentages, approvers and exact
assumption revisions. Calculation drills and the revision-bound report CSV retain
the same assumption records. Business export and restore preserve these records
and their history; they supply no payment or scheduled-execution authority.

The finance state read also returns `cashConverted`: each reporting month keeps
its on-terms `minor`, currency `buckets` and exact source `placements`, a separate
`historical` curve with the same fields, and `rangeLowMinor` and `rangeHighMinor`.
Each source converts half up to cents at the approved rate effective on that
curve's receipt date, using the as-of day once overdue. Placements retain the
original receipt date, applied day, source amount, converted amount, and exact
rate ID and revision. A missing rate or any incomplete source forecast withholds
the affected total and range, preserving known subtotals and named unknowns.
The Review amounts link to `cashConverted:<currency>:<month>:expectedMinor` and
`historicalExpectedMinor` calculation figures; the report CSV includes the same
figures and source revisions. Conversion changes no commercial or payment record.
For unissued milestones a later recorded current client acceptance moves the
expected invoice date; actual issued dates remain immutable. Disputed amounts
stay open receivables and appear separately on their invoice source, excluded
from expected cash. Historical timing remains a finance-recorded assumption;
settled-history qualification and processor settlement still require their
separately authorized provider proof.

## Native post-adoption outcome comparison

On Review, native owner and finance sessions can capture current inputs for an
adopted financial scenario and then compare its observed outcome. The commands
are `recovery:outcome-capture` with the scenario's exact `id` and `revision`,
then `recovery:outcome-compare` with those references and the returned
`basisDigest`. Both commands are read-only. They recheck current authority and
refuse source drift, unadopted scenarios, stale scenario revisions, supplied
outcome figures and success claims. Captures confer no approval or execution
permission and cannot change case status.

New financial scenario comparisons retain a versioned before and expected
observation alongside the existing exact human adoption and effect revisions.
The observation uses canonical FINANCE-006 margin and supported FINANCE-007
expected cash. Current delivery dates, global dated load, approved native
terms, invoices and payment records are reread with the original projects,
currencies, as-of day and capacity window fixed. The result gives separate
currency and month figures, observed variance, changed source revisions,
collection assumptions and explicit unknowns. An incomplete amount is unknown,
with its known source detail preserved. Historical observations never become
current approval, and later records never rewrite them.

Scenarios without the retained calculation basis cannot be reconstructed and
are refused, as are incompatible future calculation bases or changed project
currencies. Cash source detail returns calculation fields and revision
references rather than personal document copies. Manual receipts remain
user-recorded; provider outcomes, cross-system freshness and settlement remain
unproved. Restore retains the comparison as business
history and requires fresh native authority to read it; it replays no adoption
or provider action.

In Review, the native owner can choose **Review recovery targets** on a
project-linked internal case. `case:preview-recovery` takes the case's exact
`id` and `revision` plus `scenarioRef` in the form `scenarioId@revision`.
The adopted native plan must cover the case project and follow case opening.
The preview returns the current comparison, whether a planned outcome for the
case project changed from the retained baseline, target checks and misses with
observed variance, eligibility and a fingerprint. It checks planned dates by their
deadlines, exact committed project staffing by person and day in the retained
window, agency-wide capacity on those booked days, and the margin and monthly
expected cash targets for each affected project, including historical timing.
Unknown targets or observations hold closure. The current forecast uses the
agency date at review (`outcome.observedAsOf`) and the plan keeps its original
forecast date (`outcome.asOf`). A change in the agency date requires a fresh
preview.

`case:close-recovery` takes the same references, the preview's `fingerprint`,
`confirm: "close-native-recovery"` and a decision `reason`. It requires the
ordinary command request key and rechecks the case, plan and all observed
sources in the committing batch. It records one case closure and retains the
owner, plan, case source revision, forecast dates, source fingerprint and each
verified target and its observed value and variance in case history and the
business audit. Client-decision and opportunity-linked cases use the commercial
acceptance path.
