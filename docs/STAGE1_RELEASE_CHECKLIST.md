# Stage 1: legal-record protection release gate

This change is validated in Staging only. A READY Preview or a successful
health check is not authorization to deploy to Production.

## Before requesting Production approval

1. Check the exact commit on the READY Preview and verify the Preview uses the
   Staging Supabase project. Sign in as a lawyer and an admin in each relevant
   office. Test finalization with no tasks, with a task kept open, with one
   completed and one cancelled (with a reason), and with a task query failure.
2. Verify via the deployed API that a normal `PATCH /api/cases` cannot close a
   case; a direct browser update and a direct insert of a terminal case must
   also fail. Verify the linked-case deletion guard and exceptional deletion
   audit using synthetic, unlinked records. Do not test on client data.
3. Confirm the finalization audit contains the actor, office, case transition,
   and one decision per open task. Re-run
   `node scripts/verify-stage1-finalization-staging.js`: its synthetic writes
   and intentional failure trigger are inside a rolled-back transaction.
4. Record the results of the targeted tests, build and full test suite,
   distinguishing unrelated existing failures from Stage 1 failures.

## Production window (requires separate explicit approval)

1. Take a fresh encrypted transactional snapshot using the dedicated
   `BACKUP_ENCRYPTION_KEY`; validate decryption without printing secrets.
   Record all existing task IDs and their office, status, done, due date and
   update time. Do not assume the old count of 33 is still current.
2. Check the Production migration registry and run a dry-run selecting only
   each missing Stage 1 migration. Apply `077`, `078`, `079`, `080`, `081`,
   `082`, `083` in that order, **only if missing**. Never rewrite a migration already
   applied. Reload PostgREST schema cache and verify the policies, guards,
   RPC grants and triggers.
3. Publish exactly the validated commit to Production and check authenticated
   case/task/fee paths as well as health and unauthorized access. Compare
   tasks by ID and relevant fields with the pre-window snapshot.
4. If anything fails, stop and report. Neither a historical snapshot restore
   nor a schema rollback is automatically safe: newer data/audits may exist.
   Get explicit approval for the specific recovery operation.

Migration `081` replaces the `080` guard and requires the finalization API;
rolling it back without rolling back the application breaks closure. The `082`
guard prevents creating a case directly in a terminal state. Migration `083`
requires the updated API and makes every case edit advance `updated_at`.
