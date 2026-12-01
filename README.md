<p><img src="public/brand/mark.svg" width="56" height="56" alt="Gauge"></p>

# Run it locally

Gauge is an MIT-licensed agency operations seed for owner-led design, marketing and software agencies of about 5–40 people. It keeps engagements and agreed terms, effective-dated rates, capacity, time and expense approval, operational economics, weekly exceptions and deduplicated billing-preparation packets in your own workspace. An agent you already run can prepare time drafts, staffing alternatives, billing packets and change orders; the right person approves each one. [CONTRACT.md](CONTRACT.md) lists the seventeen first-release clauses and [ACCEPTANCE.md](ACCEPTANCE.md) records their proof. Source code: [just-every/run-gauge](https://github.com/just-every/run-gauge).

Two lines, the same as [run-gauge.com/run](https://run-gauge.com/run). Install `rer` once (it brings its own Node if you have no Node 22 or later; if its last line puts `rer` on your PATH, run that line first):

```sh
curl -fsSL https://runeditrun.com/install.sh | sh
```

Then start Gauge. `rer` clones it into `run-gauge`, installs everything, makes you the owner and starts it:

```sh
rer dev just-every/run-gauge
```

Already have Node 22 or later? `npx -y @runeditrun/rer dev just-every/run-gauge` does both steps in one line. To start it again later, run `cd run-gauge && rer dev`. To choose the owner yourself, run `npx -y @runeditrun/rer install just-every/run-gauge`, then from the checkout:

```sh
rer setup
rer dev
```

`rer dev` alone also works on a fresh checkout: it installs, sets up a local owner and starts the app. Open the `RER_OPEN` link it prints on this computer (it is a sign-in credential: keep it private). The owner finishes first-run setup at `/setup`; afterwards `/` is the Base Lobby with **Sign in**, and Gauge lives at `/app`. Stop the server with `rer dev --stop`. On headless or proxied machines, see the [local launch troubleshooting](RUN-LOCALLY.md#headless-and-proxied-checkouts).

Gauge starts with no business records. Local operation uses the real Worker with persistent local D1 and Base's native sessions; no model, calendar, mail, accounting or cloud account is needed. Use the Node version in [`.node-version`](.node-version) and the exact pnpm and `@runeditrun/rer` versions in [`package.json`](package.json). The global launcher can be newer than the checkout’s pinned RER version.

## Daily use

- **Engagements:** clients, people, engagements with lead, members and scope, terms and change orders, tasks and fixed-fee milestones.
- **Time** and **Expenses:** record, submit, return, approve and correct with history; receipts stay private.
- **Capacity:** dated calendars, leave, tentative and committed staffing, next-month remaining time.
- **Rates**, **Billing**, **Imports** (finance): effective-dated rates, billing packets approved and downloaded once, Harvest move-in and owner-run [Clockify](MOVE-IN.md#clockify-move-in) and [Toggl Track](MOVE-IN.md#toggl-track-move-in) imports.
- **Review:** the week's exceptions and agent proposals awaiting your decision.
- **Access** (owner): invite operators and grant staff, lead, finance or agent roles.

The owner holds finance authority. Other operators have no Gauge authority until the owner maps them to a person and role under Access. An agent operator gets the `agent` role and may only prepare proposals; see [API.md](API.md).

## Adapt Gauge for your business

- Set the installation name and six-digit hex colour in `src/branding.json`
  before local setup. Setup also accepts `APP_NAME` and `PRIMARY_COLOR` in its
  answers file. The Lobby, sign-in, workspace and shared client page frame use
  that brand. Optional `clientProjectsTitle` and `clientProjectsIntro` set
  the heading and introduction of the invited-client project list.
  Restart or rebuild after editing the file.
- Define typed fields under **Access → Custom fields** as the owner. Client
  fields appear in the finance-only client form and list on **Engagements**.
  **Find a client** searches displayed custom values, including choice labels.
  **Download all active clients (CSV)** includes the client name, ID and one
  column per active client field. After a search, **Download matching clients (CSV)**
  exports just the results with the same columns. Use an [installation
  archive](MOVE-IN.md#whole-installation-portability) to move or restore exact
  records, field definitions and history. Leave new fields optional if the
  business needs to capture them later.
- Use **Time → Set timesheet policy** to adjust the submission deadline and
  review rules. The review queue marks unapproved entries overdue after the
  deadline in the worker’s saved timezone (the agency timezone is the fallback).

The [Fernleaf Field Services example](examples/fernleaf-field-services/README.md)
applies all three changes from an empty installation.

The [Juniper Legal example](examples/juniper-legal/README.md) adds client invoice
wording, a finance-only engagement field in search and CSV, and an owner-set
billing approval rule. See [Back up and restore](docs/backup-and-restore.md) to
preserve the edition and rehearse an upgrade. Run `rer run source:lock` and
`rer run source:check` with the checkout’s pinned package manager.

The [Kettle & Crumb runbook](examples/kettle-and-crumb/RUNBOOK.md) takes an Auckland bakery from a Clockify Detailed Report to a reconciled 40-café directory, driver access and a Monday dispatch deadline. It includes the fictional export and a check against the opening roster.

## Commands

```sh
rer build
rer verify
rer check
rer describe
rer export --output exports/gauge.rer
rer import --input exports/gauge.rer --yes
rer reset --yes
rer deploy
```

`rer verify` builds the Worker, typechecks, runs the Worker/D1 flow tests and the native sign-in check, then loads the public pages in Chromium (run `pnpm exec playwright install chromium` once). `rer export` writes a verified archive of every record, revision history, receipt file and import original; `rer import` restores it only into an empty installation and never restores sessions or credentials, so run `rer setup` afterwards and sign in again. `rer reset --yes` removes local state: export first. `rer deploy` needs an owner's own cloud account; no hosted deployment has been accepted for Gauge.

The owner guides (getting started, the weekly flows, move-in, backup and restore) are the Markdown in [docs/](docs/site.json); `rer build --site` publishes them with the homepage at run-gauge.com/docs. The site is live at https://run-gauge.com. Harvest is the first move-in kit: read [MOVE-IN.md](MOVE-IN.md). Billing packets are preparation for your bookkeeper, not invoices; Gauge does no tax, payment, payroll or ledger posting. Related sibling for payroll: [Envelope](https://github.com/just-every/run-envelope). Read [OPERATIONS.md](OPERATIONS.md) and [RUN-LOCALLY.md](RUN-LOCALLY.md) for setup answers, private settings and deployment inputs.
