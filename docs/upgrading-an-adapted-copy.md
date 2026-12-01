# Upgrade an adapted Gauge checkout

Keep the Gauge release or commit you started from recorded in your own Git
history. Commit public branding and other source adaptations on your business
branch. Gauge settings such as custom fields, report definitions and timesheet
policy live in the database. Keep an [installation backup](backup-and-restore.md)
and a private copy of any configuration you need to reconstruct the installation.

## Rehearse before updating the working installation

1. Stop writes and export from the installation you are updating. Restore into
   an empty checkout at the **current business commit** first. Check the
   re-export there before testing new source. Keep the original checkout and
   archive available throughout the rehearsal.
2. Add the seed as a separate remote in the rehearsal checkout and fetch the
   release you want. Read its change log, release declaration, and migration
   diff before merging. Replace the example tags with your actual starting and
   target releases.

   ```sh
   git remote add gauge-upstream https://github.com/just-every/run-gauge.git
   git fetch gauge-upstream tag v0.1.1 tag v0.1.2
   git show v0.1.2:RELEASE.json
   git diff --name-status v0.1.1 v0.1.2 -- migrations/core
   git switch -c upgrade/gauge-v0.1.2
   git merge --no-commit v0.1.2
   ```

3. Use `git status` to see conflicts. Example files under your own directory
   merge independently when the release leaves them alone. If both sides edit
   a shared file such as `src/branding.json`, port the business values into
   the release's structure. If `RELEASE.json` conflicts, take the incoming
   Gauge version and migration metadata and keep business notes in the business
   directory. Preserve the installation identity and the names and contents of
   applied SQL migrations. Resolve an application-code conflict against both
   sides and rerun the affected business journey.
4. Reconcile package pins and the package lockfile before `rer install`.
   Regenerate a conflicting `sources.lock.json` after resolving source files.
   Build it from the merged tree instead of combining hashes by hand.

   ```sh
   rer install
   rer run source:lock
   rer run source:check
   git add sources.lock.json
   rer verify
   ```

5. Start development in the **same rehearsal checkout** to run pending local
   migrations against the restored data. Check the existing records and history,
   customer presentation, a staff sign-in and forbidden actions, a report
   download and an attachment. Record the release and commit that passed before
   updating the working installation. Repeat the backup with writes paused
   immediately before updating the working installation.

If the rehearsal fails, keep the source checkout and archive and investigate
there. To roll back after a migration, use the pre-upgrade source with its
pre-upgrade archive in a fresh location. Switching Git revisions alone leaves
the migrated database in place.
