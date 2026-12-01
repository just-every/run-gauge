Your Gauge data lives on your computer. Export it to keep a copy, to move to another computer, or before you reset.

## Export everything

Stop Gauge first, so nothing writes during the backup, then export:

```sh
rer dev --stop
rer export --output exports/gauge.rer
```

The archive holds portable business records, the saved agency currency and timezone, every revision history row, every receipt file and every import original, with an integrity receipt. Restoring it preserves stored currencies and amounts; it does not convert them. It leaves out sign-in sessions, private installer settings, integration credentials
and the client-link and scheduled-job authority listed by the export receipt.
Internal person-to-role mappings can travel with the operator records. Verify
the intended access with fresh sign-ins before reopening the restored workspace.
Archived development personas are suspended. [Restore a staff test session](/docs/access#repeat-the-staff-check-after-a-restore). Keep it somewhere safe: it contains your rates and costs.

## Restore into an empty Gauge

A restore only goes into an empty installation, and it refuses a damaged
archive. Use the business checkout at the version that made the backup.
In a fresh checkout, install dependencies first. Use an absolute path
to the original archive so the destination does not depend on its own
`exports/` directory:

```sh
rer install
rer import --input /absolute/path/gauge.rer --yes
rer setup --owner-email you@example.com
rer dev
```

Use the same owner email as the installation that made the archive.
Setup establishes a fresh owner sign-in for the restored checkout. Gauge receipts are
stored in database rows, so the CLI can report zero files even when receipts
were restored. Open and download a receipt as part of the readback.

## Verify the copy you kept

After copying a backup to its storage destination, check the copy before you need it.
Run this from an installed Gauge checkout. The command reads the whole archive and
checks its product, metadata, record and attachment integrity without opening a
database or displaying business records.

```sh
rer run --script scripts/installer/verify-backup.mjs /absolute/path/gauge.rer
```

For a restore drill, use the same Gauge source revision on both sides. In the
fresh checkout, run `rer install`, import the backup, and export again to a new
path **before** setup or sign-in. Compare the two archives in the fresh checkout:

```sh
rer export --output exports/restored.rer
rer run --script scripts/installer/verify-backup.mjs /absolute/path/gauge.rer exports/restored.rer
```

The comparison checks installation identity, erasure history, schema and
portable content, including explicit SQLite row identities. It accepts the
expected provider sign-in reset on an immediate
re-export. The two archive files can have
different bytes because export metadata such as the creation time changes. An
intentional schema change can also change the content hash. For an upgrade, do
the comparison before the upgrade, then verify representative records, revision
history and attachment downloads under the new code.

## Reset

`rer reset --yes` removes this copy's local data, owner and settings. Export first if you want to keep anything.

```sh
rer dev --stop
rer export --output exports/gauge.rer
rer reset --yes
```
