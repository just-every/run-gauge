Your Gauge data lives on your computer. Export it to keep a copy, to move to another computer, or before you reset.

## Back up the installation

Stop Gauge to pause writes and scheduled work during the backup. Then export the installation.

```sh
rer dev --stop
rer preview --stop
rer export --output exports/gauge.rer
```

The verified archive holds supported business records, the saved agency currency and timezone, revision history, receipt files and import originals. Restoring it preserves stored currencies and amounts; it does not convert them. It leaves out sign-in sessions, credentials and private settings. Keep a protected copy outside the checkout. It contains confidential business records and history, including rates, field values and original files. The local `exports/` directory is ignored by Git.

Keep the archive, source and private configuration together for an adapted installation.

- The `.rer` archive and its export receipt. Owner-defined custom fields, their value history, approval limits and invoice presentation settings live in the database and travel with the archive.
- The business edition's committed source and exact revision (`git rev-parse HEAD`). Include public assets and `src/branding.json`. Setup can change this file, so check `git status --short` after choosing a name or colour and commit the intended public changes with the edition.
- A private record of the owner mailbox and the settings needed for the new installation. Keep secrets in a secure store. Use fresh session and setup credentials and re-authorize providers at the destination.

## Restore into an empty Gauge

A restore only goes into an empty installation, and it refuses a damaged archive. Use a fresh checkout of the saved business revision, or reset a checkout only after you have verified a separate copy of the archive. Install its pinned dependencies first. Copy the archive into the destination checkout’s `exports/` before running the commands.

```sh
rer install
rer import --input exports/gauge.rer --yes
rer setup --owner-email you@example.com
rer dev
```

Run setup with the original owner mailbox, then use the new private sign-in link. If Finish setup opens again, confirm the restored currency and timezone. Check the company name on the sign-in page and spot-check a known record, custom field and download. Review operator grants and reissue client access where needed. Keep the original archive until that review is complete.

## Rehearse an upgrade

For an edition that shares Gauge's Git history, create a worktree from the exact business revision you backed up. Set `seed_revision` to the newer Gauge commit you have reviewed and already fetched.

```sh
business_revision="$(git rev-parse HEAD)"
seed_revision=REPLACE_WITH_REVIEWED_GAUGE_COMMIT
git worktree add -b gauge-upgrade ../gauge-upgrade "$business_revision"
cd ../gauge-upgrade
git merge --no-commit --no-ff "$seed_revision"
git diff --cached --name-status "$business_revision" -- migrations/core
```

1. Keep the live checkout at its current revision. Resolve any merge conflicts in the upgrade worktree. Keep applied migration files byte-for-byte and add any business migrations as new files. Review public branding, local adapter settings and edition-owned files before regenerating the source lock.
2. Run `rer install`, `rer run source:lock`, `rer run source:check` and `rer verify` on the candidate. Commit the reviewed candidate and record its revision. Import a copy of the pre-upgrade archive into its empty local state, then run setup and check the same records and downloaded files you checked before upgrading.
3. If restore refuses the schema or migration history, keep the archive and inspect the exact reported cause. Rehearse restore at the saved source revision first. Upgrade that restored copy in place to test its forward migrations, and export it again after verifying the result. Keep both revisions and archives until the candidate passes. The old checkout and its pre-upgrade archive give you a recovery path.

## Reset

`rer reset --yes` removes this copy's local data, owner and settings. Export first if you want to keep anything.

```sh
rer dev --stop
rer export --output exports/gauge.rer
rer reset --yes
```
