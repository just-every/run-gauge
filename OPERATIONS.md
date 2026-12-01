# Gauge operations

Run all first-party operations from the composed, runnable edition checkout
with `rer`. To get a runnable checkout, run `npx -y @runeditrun/rer dev just-every/run-gauge` (set up only: `npx -y @runeditrun/rer setup just-every/run-gauge`; without Node: `curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-gauge`). Inside that checkout, `rer dev` alone launches it for review. The detailed flags and effects are in
`RUN-LOCALLY.md` and `SEED-COMMAND-CONTRACT.md`.

```sh
rer install
rer setup --owner-email you@example.com
rer dev
```

Use the setup prompt instead of the owner-email flag when entering the real
mailbox. Open the `RER_OPEN` URL printed by `dev` on this computer; the app
opens signed in as the owner and no email is sent. Stop `dev` with
`rer dev --stop` or Ctrl-C, and stop `preview` with
`rer preview --stop` before build or verification.

```sh
rer verify
rer reset --yes
rer export --output exports/installation.rer
rer import --input exports/installation.rer --yes
rer deploy
rer describe
```

Use `rer describe` to inspect the checkout's actual
capabilities. `rer check --profile first-party` validates the
declared command contract; it does not run application journeys or contact a
provider.

## Local data and recovery

Setup and development use explicit owner identity and real local migrations.
Dev and preview use the same owner and canonical `.wrangler/state`; dev sign-in
answers only on loopback with this checkout's dev key. Any process that can read
the checkout can read that key and sign in as the owner. Private settings are
kept in `.dev.vars` with mode 0600 and are not copied into build output.

Local export creates a private archive with an integrity receipt and explicit
exclusions. Gauge's archive carries business records, revision history, receipt
bytes, billing sources, export receipts, proposals, provider job history and
import-kit custody, plus the owner records its adapter declares in
`scripts/installer/portability-policy.mjs`. The archive excludes sessions, sign-in
and provider credentials, execution authority, historical development mail,
bookkeeping, private settings and transient runtime state. Import validates and
restores atomically into an empty destination. Confirmed reset preserves export archives. Run setup
after restore to establish a fresh owner. Each first-party seed verifies local
export/import/export equivalence across its supported resources. Remote transfer
is available only when the adapter declares complete resource coverage.

See [Back up and restore](docs/backup-and-restore.md) for the source, data and private configuration to preserve and the local upgrade rehearsal.

For an archive from before bank statement matching, restore into an empty
installation on the archive's schema, then apply the forward migrations. The
archive importer refuses to cross the `0101_gauge_bank_matching.sql` payment-table
rebuild directly. The migration carries the restored payment rows forward.

Preserve ambiguous state and applied migration history. Never place a remote
credential, owner secret or local resource ID in source. A schema change needs
a forward migration and verified transition/recovery.

## Deployment

`rer deploy --dry-run` validates the real owner-account
deployment declaration and builds locally without provider requests. Real
deployment requires privately supplied `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN` and the declared owner/session/setup secrets. Supply a
verified sender via `MAIL_FROM` and the selected provider's credentials to send
mail. With `MAIL_PROVIDER=none`, leave the sender and credential unset and use
`rer signin` for owner entry. Follow the owner-account deploy-kit
instructions under `node_modules/@runeditrun/rer/modules/deploy-kit`; account scope,
resource ownership, migrations, receipt and health checks are defined there.
Local validation does not prove hosted acceptance, provider delivery or remote
health.
