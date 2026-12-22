# Supabase

Migrations are applied to the hosted project with `npx supabase db push`.
Local `supabase start` needs Docker and is not required for this project.

## Schema verification

`supabase/verify_schema.sql` exercises the trigger, foreign-key and RLS
behaviour set up across migrations 0001-0015: cross-project stage
rejection, the audit trigger, the stage-change log, the durability of the
`cell_events` name snapshot against both a stage rename and a hard stage
delete (on separate fixtures, so destroying one stage cannot disarm the
other check), an explicit assertion that the project-delete cascade race is
still armed before it runs, a full project delete/cascade, and — since
0006/0007/0008 — that RLS is enabled on every table, that `gs_credentials`
and `credential_access_log` carry exactly the policies (or absence of
policies) they're supposed to, that the security-definer helper/trigger
functions are configured correctly, that the `cells` trigger firing order is
both named and timed correctly, and that no foreign key in the schema is
left with a bare `ON DELETE` (no action). Since 0009, it also checks that the
`drawings` storage bucket exists and is private, that its two storage
policies exist, and that the last two functions (`assert_stage_belongs_to_project`,
`set_cell_audit_columns`) pin `search_path`. Since 0011/0012/0013 it also
checks that `set_cell_audit_columns` stamps `updated_at`/`updated_by` only
when `stage_id` actually changes (so a geometry-only save no longer
re-stamps every cell on the deck), that `deck_stages`' `(deck_id,
seq)` uniqueness is `deferrable initially deferred` and that both stage
writes the config panel issues are accepted — a reorder that swaps two
`seq` values in one statement, and a middle-stage removal that renumbers
the survivors past the vacated `seq` — and that a non-admin cannot forge
`cells.updated_at` or `cells.updated_by` while a plain stage change is
still accepted and still stamped.
Since 0014 it also checks that deleting a stage a cell currently sits at
writes exactly one `cell_events` row carrying the deleted stage's name (it
used to write a nameless one, permanently, because `cells.stage_id` is `ON
DELETE SET NULL` and 0005 dropped the recovering foreign key), that returning
a cell to "not started" while its stage is still alive is still logged with
that name, and that a whole-project delete still succeeds with the new
`before delete` trigger inside its cascade.
Since 0015 it also checks that `public.cells` is a member of the
`supabase_realtime` publication — Realtime replicates that publication and
nothing else, so without the membership the GS screen's channel subscribes
successfully and then receives nothing at all. Like checks 29-31, check 32
reports `FAIL` until its migration is applied.
Since 0022/0023 it also checks (34, 35) that `coworker_names()` and
`set_report_note()` are security definer with a pinned `search_path`, that
`anon` cannot execute either, that `cell_events` carries the four report-note
columns and the named `cell_events_report_edited_by_fkey`, and that
`authenticated` still holds no UPDATE on `cell_events` -- `set_report_note()`
is meant to be the only client-reachable write onto the audit table. Both
report `FAIL` until their migrations are applied.
Since 0024/0025 (work items) every fixture in the script hangs off a `works`
row via `_verify_seed_work`, the progress checks read and write `cell_states`
instead of `cells.stage_id`, and four rows were added: `cell_states` is
published with `REPLICA IDENTITY FULL`, `cells` carries none of the four
progress columns, the three new tables carry their policies, and the four
`cell_states` trigger functions pin `search_path`. Two checks plant their
sentinel with `cell_states_assert_gs_write` held for one statement, because
the stamper now writes `updated_at` on insert too.
Run it after any change to these
migrations:

```bash
nvm use 22
npx supabase db query --linked -f supabase/verify_schema.sql
```

Every returned row must begin with `PASS` — 45 rows in a passing run against
a project with `0001`–`0032` applied (measured 2026-09-07 on dev); row 46
arrives with `0037` and reports `FAIL` until it is applied. Rows 47–51 arrive
with the Vật tư migrations `0043`–`0051` (storekeeper role, the project
columns, RLS on every `vt_` table and view, the `vattu` bucket and its five
policies, every `vt_` function pinned with the exact execute grants), all
catalog-only; each reports `FAIL` until its migration is applied. Rows 46 and
47 name the contractor role since `0053` and report `FAIL` until it is
applied. Rows 52–56 arrive with the Gói thầu migrations `0053`–`0056` (the
contractor's isolation, RLS on the thirteen `gt_` tables and the
`gt_packages_v` view, the read predicates, the `goithau` bucket and its four
policies, every `gt_` function pinned with the exact execute grants), all
catalog-only; each reports `FAIL` until its migration is applied. Since
`0057`–`0060` (4.1.0) rows 53 and 56 count their tables and functions too and
rows 57–58 check `0057` and `0059`, so a project with only `0053`–`0056`
reports those four rows as `FAIL`. Since `0061`–`0064` (5.0.0) row 17
expects the `cells_fill_layout` trigger, row 23 the five drawings storage
policies, rows 56 and 57 count the new functions and view columns, and rows
59–63 check `0061`, `0062`, `0063` (schema, storage) and `0064`; a project
with only `0057`–`0060` reports rows 17, 23, 56, 57 and 59–63 as `FAIL`.
Since `0065`–`0067` (5.1.0) row 26 expects the steps' unique key per drawing,
row 56 counts `gt_item_delete_impact` too, and rows 64–66 check `0065`,
`0066` and `0067`: 66 rows in a passing run, and a project with only
`0061`–`0064` reports rows 26, 56 and 64–66 as `FAIL`.

The `0019` note check reports `FAIL` until that migration is applied, and the
three note tests in `tests/rls.integration.test.ts` are `it.skip`ped for the
same reason -- unskip them in the change that applies it.

The teardown also RESETS the fixture bay on deck `AD` -- stage back to null,
note back to empty -- and prunes the `cell_events` it accumulates. It does not
touch deck `DD`: that bay and its one event are read-only evidence two tests
look for. Fixtures are seeded by hand and inserted `on conflict do nothing`, so
without this reset every run starts on whatever the last one left, and a test
that asserts on a CHANGE quietly becomes an assertion about nothing.

`0019`–`0032` are applied to the dev project, and production now holds
`0001`–`0032`. The owner pushed `0001`–`0029` together with the current Edge
Function on 2026-09-04, then `0030` (effort columns on `cell_states` /
`cell_events`, the `set_cell_event_effort` backfill RPC, the effort rule in the
GS write guard) and `0031` (`work_decks.deadline`) with the `v1.4.0` release,
and `0032` (`employees`, `cell_states.waste_order`, `cell_events.waste_order`)
with `v1.5.0` on 2026-09-07. `CHANGELOG.md` records which release carried
which migration. No Edge Function change since 2026-09-04.

Every migration from `0027` on is additive for DATA -- each new column is
nullable or defaulted and no row is rewritten -- so one arriving early never
breaks the app already deployed. The app that NEEDS it is the fragile side: it
writes or reads the new columns and fails against a database without them, so
the migration always goes first. `0032` is the one exception worth naming: it
replaces `set_cell_event_effort` with a seven-argument signature and drops the
six-argument one, so between its push and the deploy the admin backfill on the
old app fails. Minutes apart, and only that one action.

`0033` (`stage_plans`, the KPI plan window per coat — Feedback Rv5 item 9) is
**applied to dev on 2026-09-09 by the owner, and not yet to production.** It
is a new table with its own two policies and two triggers, plus a
`do $$ ... $$` block at the end that raises if the columns, the primary key,
the policies, the triggers or the two check constraints are not what the
migration claims — so applying it is self-verifying and needs no new
`verify_schema.sql` row. Purely additive: it alters nothing that already
exists, so it is safe to apply to production ahead of the app that needs it,
and unlike `0032` there is no window in which the deployed app breaks. The
`stage_plans` cases in `tests/rls.integration.test.ts` passed against dev on
2026-09-09, so the two policies are verified by a real viewer session and not
only by shape.

`0034` (`is_viewer()`, and `my_projects()` / `my_works()` re-created so a
viewer reads every project — Feedback Rv6 item 7, Linh's "theo đề xuất") is
**applied to dev on 2026-09-15 by the owner, and not yet to production.** It
creates one predicate and replaces the bodies of three existing functions
(`my_projects`, `my_works`, `coworker_names`) with the same names, signatures,
return types and grants, so the thirteen member read policies and the
`drawings` storage policy that call them are untouched and keep working. Its
`do $$ ... $$` block raises if any of the three functions gained an overload,
lost its definer or pinned `search_path`, or stopped consulting `is_viewer()`;
if `is_viewer()` or either set function returns anything with no caller; or if
the read policies no longer route through the two functions — so applying it
is self-verifying and needs no new `verify_schema.sql` row (rows 14 and 34
still hold). Purely additive: no table, column or policy changes, so it is
safe to apply to production ahead of the app that needs it. The
`0034` cases in `tests/rls.integration.test.ts` (a viewer with no
`project_members` row reads every table of a project it was never assigned
to and writes none of them; a GS with no assignment still reads nothing) run
against dev in the owner's full suite; run them before the PROD push.

`0035` (`decks.kpi_plan_color`, `decks.kpi_actual_color` — the KPI chart's
Plan and Actual colours per deck, Feedback Rv6 item 5c) is **applied to dev
on 2026-09-15 by the owner, and not yet to production.** Two nullable `text`
columns on `decks`, each with a check
constraint admitting null or `#RRGGBB` (the same six-digit form the
StageConfigPanel hex field enforces for `stages.color`); null is the system
default the chart uses today. No policy, trigger or function work:
`decks_admin_all` carries the admin write and `decks_member_read` (through
`my_projects()`, so a viewer reads it on every project since `0034`) carries
the read for the GS and the viewer, and both already cover every column of
the row. Its `do $$ ... $$` block raises if either column is missing, not
text, NOT NULL or defaulted; if either check constraint is missing or does not
say "null or `#RRGGBB`"; if the pattern admits a five-, seven- or no-hash
value; or if `decks` no longer carries exactly the two `0006` policies — so
applying it is self-verifying and needs no new `verify_schema.sql` row.
Purely additive: no row rewritten, so it is safe to apply to production
ahead of the app that needs it; the deployed app selects its deck columns by
name and never sees these. **The reverse order is not safe:** the app built
from this branch names the two columns in its deck selects
(`progressApi.ts` `DECK_SELECT`, `decksApi.ts`), and PostgREST answers a
select that names a missing column with `400 column decks.kpi_plan_color does
not exist` rather than omitting it — every screen that loads decks would
error. Apply `0035` first, deploy the app second, as was done for `0033`. No
new `tests/rls.integration.test.ts` case: the policies are unchanged and
their `decks` cases already run.

`0036` (`works.quantity_label`, `works.unit` — the quantity a work is measured
in and its unit, Feedback Rv6 item 3, Linh: "the unit belongs to the work") is
**applied to dev: pending (the owner applies it; fill in the date), and not
yet to production.** Two `text not null` columns on `works` defaulting to
`Diện tích` and `m²`, each with a check constraint bounding the trimmed text
to 1–30 characters (the same rule `saveWorks` enforces before writing), so
every existing work reads exactly as it did until an admin edits it. The
`*_m2` numeric columns (`decks.total_area_m2`, `cells.area_m2`,
`stage_plans.planned_area_m2`) are NOT renamed: they hold the quantity in the
work's unit, and their column comments now say so (RV6-38). No policy, trigger
or function work: `works_admin_all` carries the write and `works_member_read`
(through `my_works()`) the read, and both already cover every column. Its
`do $$ ... $$` block raises if either column is missing, nullable or
undefaulted; if a default is not the string the app hard-coded until now; if
any existing row did not take the defaults; if either length constraint is
missing or does not say "btrim … between 1 and 30"; if the rule admits a blank
or a 31-character value or refuses a 30-character one; if any of the three
`*_m2` columns is gone; or if `works` no longer carries exactly its two
policies — so applying it is self-verifying and needs no new
`verify_schema.sql` row. Purely additive: safe to apply to production ahead of
the app that needs it; the deployed app selects its work columns by name and
never sees these. **The reverse order is not safe:** the app built from this
branch names both columns in every work select (`worksApi.ts`
`WORK_COLUMNS`, `progressApi.ts` `WORK_SELECT`, `projectsApi.ts`,
`gsApi.ts`), and PostgREST answers such a select with `400 column
works.quantity_label does not exist` — the KPI, Sàn, Công việc and GS screens
all fail to load (seen on dev on 2026-09-15 while the code was ahead of the
database). Apply `0036` first, deploy the app second. The `mapWork` defaults
only cover a row that lacks the fields, which a 400 never produces. No new
`tests/rls.integration.test.ts` case: the policies are unchanged and their
`works` cases already run.

`0037` (two BEFORE row triggers, `employees_assert_unique_name` and
`profiles_assert_unique_name` — one person, one row on the Nhân lực screen,
rules NL-03/NL-06) is **not yet applied to dev or production**. Names compare
as `lower(btrim(full_name))`, as `employees_name_key` does: two GS/Visitor
accounts never share a name (hidden ones included), and an employee never
shares one with a visible GS/Visitor account (a hidden one is allowed: that is
an account parked by "Đổi phân quyền" to Nhân viên). Admin accounts are outside
the rule. A refusal is SQLSTATE `PPDUP` with DETAIL `account`, `hidden_account`,
`employee` or `retired_employee`, which the app and the `admin-users` Edge Function translate. The lookup runs
only for an admin, the service role and SQL sessions: a BEFORE trigger fires
before RLS checks the new row, so for anon or a GS it would confirm that a
name exists; those callers are refused first with RLS's own 42501, which also
stops a security definer function they call from writing a name around the
rule. For the same
reason `0037` revokes INSERT on `profiles` from `anon` and `authenticated`
(only the Edge Function creates accounts) and on `employees` from `anon`.
**It changes no row.** Before the push, run the read-only report
`supabase/queries/nhan_luc_duplicates.sql`; every row with
`blocks_migration = true` must be renamed or merged by hand first, because the
migration's first block raises (before creating anything) while one exists.
Its closing `do $$ ... $$` block raises if either function is not a pinned
definer raising `PPDUP`, if either trigger is missing, disabled or on other
events, if `employees_name_key` is gone, or if the data breaks the rule;
`verify_schema.sql` row 46 re-checks the same on demand. Deploy order:
`0037`, then the Edge Function (its `create`, `unhide` and new `change_role`
translate the refusal and order their writes around it), then the app. The
deployed app keeps working against `0037` alone; a refused write shows the
database's English message until the new app ships. The owner-run cases are in
`tests/nhanLuc.integration.test.ts`.

`0038` (the Piping module — Reinstatement, Manpower, CAM Insulation, spec
`2026-10-07-piping`) is **not yet applied to dev or production**. Ten new
`piping_*` tables. Nine carry `<table>_admin_all`; eight of those also carry
`<table>_member_read` through `my_projects()` (a GS reads its projects, a
viewer every project since `0034`), while `piping_notes` carries no member
policy at all, so admin notes are unreadable by a GS or viewer at the database
level. `piping_import_log` is append-only-by-system, as `0008` made
`credential_access_log`: one admin SELECT policy, INSERT/UPDATE/DELETE revoked
from `authenticated`, written only by the import functions. No member write policy
anywhere: the field writes through three security definer functions
(`piping_add_reinstatement`, `piping_set_manpower_actual`,
`piping_set_spool_actuals`) that check `is_admin()` or `is_gs()` plus
membership themselves (42501 otherwise) and enforce the field rules — no day
after today in Vietnam, the Test Pack cap (`Vượt tổng Test Pack (đã có X / Y)`,
`Admin chưa nhập tổng Test Pack`), fill-empty-only for a GS on Manpower,
PH ≤ IH ≤ IW and confirm-before-overwrite on spools, clearing a date admin-only.
The admin's plan imports go through `piping_replace_reinstatement_plan`,
`piping_replace_manpower_plan` and `piping_replace_spools`, one transaction
each, each writing one `piping_import_log` row; `piping_enable` creates the
settings row and the three default crew groups. Each function's contract
(arguments, result, errors) is the comment above it in the migration. Rules
that must hold for direct admin writes too (cap, future day, actual order,
no delete of a crew group with data, real calendar dates, `extra` keyed by a
configured column) are triggers and CHECK constraints on the tables, or
validation inside the functions. Every function locks the project's
`piping_settings` row first (FOR UPDATE for the imports and the Test Pack cap,
FOR SHARE for the other field writes) and spools in id order after it, so an
import and a field write queue instead of deadlocking; the cap also holds under
REPEATABLE READ (the racer gets 40001). File limits count file rows: 20 000
rows per Plan file (distinct days for Manpower), and for the spool actuals
20 000 distinct spools / 60 000 changes. Measured on a throwaway Postgres 15
container: 20 000 spool changes 1.0 s, a 60 000-change Actual import 1.6 s, a
20 000-row Insulation Plan re-import 1.0 s. `anon` holds no privilege on any
piping table. Its `do $$ ... $$` block
raises if a table, policy, grant, function shape, caller check, trigger, named
foreign key, index or the actual-order constraint is not what the migration
claims, and calls every function with no caller to prove it refuses with
42501 — so it is self-verifying and needs no new `verify_schema.sql` row.
Purely additive: safe to apply to production ahead of the app that needs it;
the reverse order is not (the Piping screen selects these tables). The owner-run
cases are the `0038: piping` describe in `tests/rls.integration.test.ts`
(scratch projects `RLSP` / `RLSQ`, purged by `tests/rls-teardown.sql`).

`0039` (Piping, follows `0038`; **not yet applied to dev or production**) adds
three admin-only security definer functions for Cấu hình, with `0038`'s
conventions (pinned search_path, revoked from `public`/`anon`, 42501 caller
check first, Piping must be enabled, the project's `piping_settings` row locked
FOR UPDATE first): `piping_rename_spool_column(project, column, label)` renames
an extra spool column and moves its key in every spool's `extra` in one
transaction, first dropping any older value under the new label (any letter
case) from every spool (returns the spools changed; a duplicate label is
refused as `Cột "L" đã có trong dự án`); `piping_delete_spool_column(project,
column)` deletes the column and strips its key from every spool in one
transaction (returns the spools changed) -- so no value ever outlives its
column or resurfaces under a later one; and `piping_reorder(project, 'group' |
'column', ids)` writes `sort` 1..n in one statement, refusing a list that is
not exactly the project's current rows. A label equal to a built-in spool
header is refused by the app (admin UI); the database does not enforce it. Its `do $$ ... $$` block
checks the shape, grants and caller check of all three and calls each with no
caller to prove the 42501. Purely additive; changes nothing `0038` created. The
owner-run case is the `0039:` test at the end of the `0038: piping` describe.

`supabase/scripts/purge_user.sql` removes one test account together with the
bays it ticked (owner request, 2026-09-04). It is a dry run until its
`v_confirm` literal is set; read its header before running it anywhere.
The `0025` dev backfill was checked: every project's percentage was identical
before and after it, to ten decimals.

The Vitest global teardown runs `tests/rls-teardown.sql` through
`supabase db query --linked`, i.e. against whatever project the CLI is linked
to. Since 2026-09-04 it refuses to run unless that ref equals
`RLS_TEST_PROJECT_REF` in `.env.test.local`, because a unit-test run right
after a production migration push (CLI still linked to PROD) executed the
teardown there once. Relink to dev (`npx supabase link --project-ref <dev>`)
after every production push.

Checks 29-31 arrived with `0014` and report `FAIL` until that migration is
applied — check 29 with `from_stage_name NULL`, which is the defect it fixes,
reproduced. Check 32 arrived with `0015` and reports `FAIL` with `0 membership
row(s)` until that migration is applied, which is the state in which realtime
is silently dead. Once this project holds real data, stop running this script against
it and use a disposable copy. It is self-cleaning in every ordinary outcome, but
a cleanup step that fails and is caught leaves that check's `VERIFY` fixtures
behind — see check 9's comment.

**WARNING: this script inserts and then deletes test rows. Never run it
against a database holding real project data.**

This script connects as `postgres`, which bypasses RLS entirely (see the
banner at the top of the file). It verifies structure only — it cannot
observe whether an actual `authenticated` session is correctly allowed or
denied. That is what the RLS integration suite below is for.

## RLS integration suite

`tests/rls.integration.test.ts` (run via `npx vitest run
tests/rls.integration.test.ts`, or as part of `npm test`) is the only place
real RLS decisions are observed, because it is the only thing here that runs
as an ordinary `authenticated` session rather than as `postgres`. It holds
three suites:

- **as a GS session** — the member read policies, the stage-only update
  guard, and the escalation attempts a supervisor could make.
- **as an admin session** — the eleven policies that resolve through
  `is_admin()`. Each one gets a positive assertion through the admin session
  *and* the same operation through a GS session, which must be refused. The
  pairing is the point: a policy rewritten to `using (true)` passes every
  positive-only assertion, and only the GS half notices.
- **the `admin-users` Edge Function** — the four actions, the create
  rollback, the inactive-admin 403, the GS 403 and the malformed-body 400,
  all through `functions.invoke` with a real session JWT.

It is skipped, not failed, when unconfigured. Required run order, once:

1. In the Supabase dashboard, create all three auth accounts: the bootstrap
   admin (`linhdeptrai123`, see below), the test GS (`rlstest-gs`) and the
   test admin (`rlstest-admin`, which also needs a `profiles` row with
   `role = 'admin'`). See `.env.test.local.example` for the exact steps.
2. `nvm use 22 && npx supabase db query --linked -f tests/rls-fixtures.sql`
   — every returned row must say `PASS`. A `FAIL` means one of the three
   accounts above is missing or misconfigured; the suite must not be
   trusted until this script reports all-`PASS`.
3. Copy `.env.test.local.example` to `.env.test.local` and fill in the
   Supabase URL/anon key and the two passwords chosen above.

Bays and steps are read-only tables for every client (`0063`, `0065`), so the
suite writes them through `save_layout_cells` and `save_layout_stages`, and
needs `0001`–`0067`; the SQL fixture runs as `postgres` and writes `cells`
directly.

Set `RLS_TESTS_REQUIRED=1` to make the suite fail loudly instead of
silently skipping when `.env.test.local` is absent.

`tests/vattu.integration.test.ts` does the same for the Vật tư module
(`0043`–`0051`) with all four roles: the admin fixture above, a Thủ kho
fixture `rlstest-storekeeper` (create it on the Nhân lực screen, then set
`RLS_TEST_STOREKEEPER_USERNAME` / `_PASSWORD`; `tests/rls-fixtures.sql`
precondition 9 checks it), and a throwaway GS and Visitor it makes through
`admin-users` (not `rlstest-gs`, which other suites flip mid-run while Vitest
runs files in parallel). It checks that the GS, the Visitor and the Thủ kho read every
`vt_` table, view and read function (each filtered to a row the run wrote, so
an empty answer is a refusal) and none of `vt_alert_recipients`,
`vt_import_log`, `vt_audit_log`; that the Thủ kho runs every writer function
(request, delivery, put-away, Nhập khác, transfer, issue, return, repair,
dispose, asset register and import) on scratch data and is refused all 27
admin functions with 42501; that the GS and the Visitor are refused all 43
write functions; that no client writes a `vt_` table directly; and that the
`vattu` bucket is read by everyone and written per folder. It is skipped
unless the storekeeper variables are set too. Its rows cannot be deleted by any
session (no DELETE grant on `vt_` tables, by design): statement 3b of
`tests/rls-teardown.sql` purges every row hanging off its `RLSV` keys, and its
two storage objects (`materials/rlsv-test.jpg`, `repairs/rlsv-test.pdf`) keep
fixed names that each run overwrites.

### Teardown is a separate step

The admin and Edge Function suites write. Their `afterAll` hooks remove
everything an authenticated admin session can reach, but two kinds of
residue are out of reach of *any* session by design — the `auth.users` rows
the `create` action makes, and the `credential_access_log` rows `reveal`
writes (0008 revoked write grants on that table from `authenticated`, so the
only role that may read the log cannot edit it, test suites included). So
after running the suite against a live project:

```bash
nvm use 22
npx supabase db query --linked -f tests/rls-teardown.sql
```

Every returned row must say `PASS` — ten rows, the last four of which check
that the shared fixtures the script must *not* touch are still intact.
`tests/rls-fixtures.sql` repeats the same purge at setup, and unconditionally
restores `rlstest-admin`'s `active` flag, because a killed run skips both the
`afterAll` hooks and the teardown script.

**`rlstest-admin` can read every GS password through the Edge Function.**
Give it a long random password, and treat it as a real admin credential.

## One-time dashboard setup

See spec §12. In short:

1. Authentication → Providers → Email: disable **Allow new users to sign up**.
2. Create the bootstrap admin `linhdeptrai123@app.local`, then insert its
   `profiles` row with `username = 'linhdeptrai123'`, `role = 'admin'`.
3. Storage: nothing to do. `0009` creates the private `drawings` bucket as
   part of `db push` -- this step used to say "create the bucket by hand" and
   was left behind when the insert moved into the migration. `0045` creates
   the private `vattu` bucket the same way, and `0054` the private `goithau`
   bucket.
4. Edge Functions → `admin-users` → Secrets: `CRED_ENC_KEY`.
   `SERVICE_ROLE_KEY` is injected by the platform as `SUPABASE_SERVICE_ROLE_KEY`.

### Adding an admin

There is no in-app way, on purpose: `admin-users` hardcodes `role: 'gs'`, so an
admin can only be minted by someone holding the database. An admin reads every
project, reveals every GS password and deletes every deck; a path to one from
inside the app would be the most valuable thing here to compromise.

1. Dashboard → Authentication → Users → Add user → Create new user.
   Email `<username>@app.local`, a password, and tick **Auto Confirm User**.
   An unconfirmed user is refused at login with the same message as a wrong
   password, which is a bad thing to work out over a phone call.
2. Edit the two literals at the top of the DO block in
   `supabase/create_admin.sql`, then
   `npx supabase db query --linked -f supabase/create_admin.sql`.
3. It prints every admin account and whether each can sign in. Hand the
   credentials over in person or by a channel the recipient already trusts --
   never through a repo, a ticket or a chat log.

The dev bootstrap admin and a customer's admin should not be the same account:
the dev one is in `.env.test.local`, its password is known to whoever set the
project up, and the integration suite signs in as it.

Never commit any of these values.

- `0040_piping_column_functions_reapply.sql` — re-creates the three 0039 functions (rename, delete, reorder of
  extra columns / groups) exactly as the current 0039 defines them. 0039 was revised after it reached the
  development project; a pushed migration never re-runs, so dev kept the first version (no
  `piping_delete_spool_column`). On a database that ran the current 0039 this changes nothing.
- `0041_piping_rv8.sql` — Piping Rv8: `piping_settings.chart_colors` (chart colours per project), the import-log
  kinds `reinstatement_actual` / `manpower_actual`, three Update Plan functions (`piping_merge_reinstatement_plan`,
  `piping_merge_manpower_plan`, `piping_merge_spools`), two Actual imports (`piping_import_reinstatement_actual`,
  `piping_import_manpower_actual`), and `piping_set_spool_actuals` re-created with only its order message changed
  (Pip ≤ Paint ≤ Insu). Apply before deploying the 2.1.0 app: it reads `chart_colors` on every Piping page.
- `0042_piping_column_kind.sql` — Piping Rv9: `piping_spool_columns.kind` (`'text'` / `'number'`, default `'text'`,
  named check `piping_spool_columns_kind_check`); existing columns become `'text'`. Apply before deploying the 2.2.0
  app: it selects `kind` on every Piping page.

The Vật tư module (3.0.0, spec `2026-12-05-vattu`) is ten migrations, `0043`–`0052`, applied to dev on 2026-12-05 and
not yet to production. Deploy order, each step safe for what is already deployed: `0043` → redeploy the Edge Function
`admin-users` → `0044`–`0052` → deploy `vt-digest` with its secrets and Vault entries (optional, see
[Vật tư alert email](#vật-tư-alert-email-vt-digest)) → the 3.0.0 app. Every one of them ends in a self-verifying
`do $$ ... $$` block (shape, grants, caller checks; `0045`–`0048` also run a rolled-back probe of every function), and
`verify_schema.sql` rows 47–51 re-check the same on demand. The owner-run cases are `tests/vattu.integration.test.ts`
(below).

- `0043_storekeeper_role.sql` — a fourth role, `storekeeper` ("Thủ kho"): `profiles_role_check` admits it,
  `is_storekeeper()` (the shape of `is_viewer()`), and `0037`'s two name triggers re-created with the storekeeper in
  every role list (one person, one name). `my_projects()`, `my_works()` and `coworker_names()` are untouched, so a
  storekeeper reads nothing of paint or Piping. Redeploy `admin-users` right after it: the function creates and
  switches Thủ kho accounts (and removes the memberships of an account switched to Thủ kho); before `0043` that write
  fails on the role check, which is why the migration goes first. `supabase/queries/nhan_luc_duplicates.sql` lists
  Thủ kho accounts with the GS/Visitor ones.
- `0044_projects_vattu_fields.sql` — `projects.manager` (Giám sát trưởng, text), `start_date`, `end_date` (checked in
  order by `projects_vt_dates_check`) and `active` (default true: Đang hoạt động / Ngưng). A display filter, not an
  access rule: no policy reads `active`. Changes no row. The 3.0.0 app selects `active` on every project list, so it
  must not ship before this.
- `0045_vattu_schema.sql` — the twenty `vt_` tables, the five `security_invoker` views (`vt_stock`,
  `vt_material_list`, `vt_line_progress`, `vt_pending_putaway`, `vt_project_material`), the predicates `vt_can_read()`
  (any ACTIVE admin, storekeeper, gs or viewer), `vt_is_admin()`, `vt_is_writer()` (admin or storekeeper), the
  definer reads `vt_projects()` and `vt_people()`, internal helpers (per-material advisory locks, the no-negative-stock
  assertion), the stamp and change-log triggers (`vt_audit_log`, plus `projects_vt_audit` on a change of one of the
  four `0044` columns), the storage bucket and the seven warehouses of Linh's sheet. RLS: one SELECT policy per table,
  `<table>_read` through `vt_can_read()` on seventeen, `<table>_admin_read` through `is_admin()` on
  `vt_alert_recipients`, `vt_import_log` and `vt_audit_log` (B4); no client write grant anywhere (every write is a
  definer function of `0046`–`0048`), nothing for `anon`. Every `vt_` foreign key onto `projects` is ON DELETE
  RESTRICT, so a project with Vật tư rows cannot be deleted (23503; the Projects screen says so); onto `employees` it
  is SET NULL (the `*_name` snapshot keeps the person).
- `0046_vattu_master_rpcs.sql` — the 19 admin functions: settings, alert recipients, warehouses, locations, usage
  places and their order, the catalogue (save, images, import), projects (create, edit, import), budget (import Plan
  / Update Plan, edit a line), Tồn đầu (save, import), Kiểm kê, batch dates, cancelling a movement.
- `0047_vattu_flow_rpcs.sql` — the daily flows: 15 functions for the admin or the Thủ kho (requests, their lines and
  deliveries, put-away, Nhập khác, transfers of stock rows and assets, issues, returns, Sửa xong, Thanh lý, the asset
  register) and 6 admin-only ones (edit or cancel a delivery or an issue, cancel a return, undo an asset
  registration).
- `0048_vattu_history_rpcs.sql` — the history imports: requests with deliveries and issues (admin), the asset
  register (admin or Thủ kho; a Thủ kho creates neither employees nor old projects). History rows are `historical`
  and never write `vt_movements`, and an import re-run of the same file adds nothing.
- `0049_vattu_digest_cron.sql` — pg_cron and pg_net (guarded: a refusal is a NOTICE), `vt_digest_call()` (internal,
  reads the Vault) and the job `vt-digest` at 00:00 UTC. Until the Vault entries exist the job does nothing.
- `0050_vattu_monthly_figures.sql` — `vt_monthly_figures(from, to)`, security invoker: one row per month, project
  and material for the trends.
- `0051_vattu_keep_name.sql` — `vt_keep_person` and `vt_write_issue` (both internal) re-created so an admin edit of
  an issue keeps a person stored as a name only.
- `0052_vattu_hardening.sql` — `vt_lock_materials` locks only known materials and refuses more than 2 000 ids,
  `vt_check_place` reads the warehouse and location `FOR SHARE` (now volatile), `vt_dispose_asset` leaves an asset
  in stock to the admin (a Thủ kho disposes only of one in repair), `vt_set_return_file` refuses a cancelled return.
  Same signatures and grants; a rolled-back probe verifies each.

`0045` also creates the private storage bucket `vattu` (10 MB; JPEG, PNG, WebP, PDF) as part of `db push`, like
`drawings`: nothing to create by hand. Five policies on `storage.objects`, all scoped to `bucket_id = 'vattu'`:
`vattu_read` (any account `vt_can_read()` admits), `vattu_materials_insert` / `_update` (admin, `materials/<material
id>.jpg`, the catalogue photos) and `vattu_repairs_insert` / `_update` (admin or Thủ kho, `repairs/<return
id>.<ext>`, repair slips). No DELETE policy: a new photo overwrites the old one, nothing is removed. As `0010` notes,
the policies are the only boundary on `storage.objects`.

The Gói thầu module (4.0.0, spec `2026-12-14-goithau`, phase 1) is four migrations, `0053`–`0056`, not yet applied to
production. Deploy order, each step safe for what is already deployed: `0053` → redeploy the Edge Function
`admin-users` → `0054` → `0055` → `0056` → the 4.0.0 app. Every one of them ends in a self-verifying `do $$ ... $$`
block (shape, grants, caller checks) with rolled-back probes that impersonate callers through the JWT claims, and
`verify_schema.sql` rows 46–47 and 52–56 re-check the same on demand.

- `0053_contractor_role.sql` — a fifth role, `contractor` ("Nhà thầu"): `profiles_role_check` admits it,
  `is_contractor()` (an ACTIVE contractor, the shape of `is_storekeeper()`) and `is_contractor_account()` (any
  contractor account, locked included), and `0043`'s two name triggers re-created with the contractor in every role
  list. Isolation (R-ISO): `employees_read` and `coworker_names()` refuse any contractor account; the triggers
  `project_members_refuse_contractor` / `work_members_refuse_contractor` refuse it a membership, so `my_projects()` /
  `my_works()` (untouched) never hand it paint or Piping reads; `profiles_lock_contractor_role` refuses every role
  change to or from contractor, whoever writes. `anon` reading `employees` now gets 42501 (it cannot execute
  `is_contractor_account()`) where it got 0 rows. Redeploy `admin-users` right after it: the function creates Nhà
  thầu accounts (called from Gói thầu › Nhà thầu) and refuses role changes to or from contractor; before `0053` its
  create fails on the role check (23514), which is why the migration goes first.
  `supabase/queries/nhan_luc_duplicates.sql` lists Nhà thầu accounts with the GS/Visitor/Thủ kho ones.
- `0054_goithau_schema.sql` — the thirteen `gt_` tables (contractors and their accounts, packages and the accounts
  given each, items, steps, drawings, zones, zone states and events, item percents and events, the configuration
  log), `package_id` on every child with composite foreign keys (a row cannot point into another package), the
  predicates `gt_my_packages()` (the packages the caller reads: every package for an active admin, Visitor or Thủ
  kho, those of `my_projects()` for an active GS, its own for an active contractor), `gt_can_read(package)` and
  `gt_is_progress_writer(package)`, internal helpers, the stamp, audit (`gt_audit_log`, the eight configuration
  tables) and shape triggers, and the view `gt_packages_v` (owner rights, `security_barrier`, filtered by
  `gt_my_packages()`: project and contractor names without a read on `projects`). RLS: one SELECT policy per table,
  `package_id in (select gt_my_packages())` on everything under a package, own rows of an active contractor on the two
  account tables, `is_admin()` on `gt_audit_log`; no client write grant (every write is a definer function of
  `0055`/`0056`), nothing for `anon`. `gt_packages.project_id` is ON DELETE RESTRICT, so a project with a package
  cannot be deleted (23503; the Projects screen says so).
- `0055_goithau_config_rpcs.sql` — the 18 admin functions: contractors, linking an account to its contractor, the
  packages of an account and the accounts of a package, packages (save, delete, copy configuration), items (save with
  steps, reorder, delete), drawings (create, image, rename, delete, copy zones from a Sàn deck) and the zones of a
  drawing.
- `0056_goithau_progress_rpcs.sql` — the 4 progress functions for the admin or a contractor given the package:
  `gt_set_zone_steps`, `gt_set_item_pcts`, `gt_undo_zone_event`, `gt_undo_pct_event`, with the work-date window
  (`edit_window_days`) and the "not before the latest update" rule.

`0054` also creates the private storage bucket `goithau` (25 MB, PNG only, path `<packageId>/<drawingId>.png`) as part
of `db push`: nothing to create by hand. Four policies on `storage.objects`, all scoped to `bucket_id = 'goithau'`:
`goithau_read` (the admin, or a reader of the package in the first folder, through `gt_my_packages()`) and
`goithau_admin_insert` / `_update` / `_delete` (admin). The admin's read covers the files of a package already deleted,
so the client can remove them.

Gói thầu phases 2 and 3 (4.1.0, spec `2026-12-14-goithau` §16–§17) are four more migrations, `0057`–`0060`, not yet
applied to production. Deploy order, each step safe for what is already deployed: `0057` → `0058` → `0059` → `0060`
→ the 4.1.0 app; no Edge Function changes. All four are additive: the 4.0.0 app keeps working on them
(`gt_save_package`, `gt_copy_config` and `gt_delete_item` keep their signatures, `gt_packages_v` only appends
columns). Each ends in a self-verifying `do $$ ... $$` block with rolled-back probes that impersonate callers, and
`verify_schema.sql` re-checks them on demand: row 53 counts 24 `gt_` tables and 21 package read policies, row 56
counts 41 write functions and 45 functions `authenticated` executes, row 57 covers `0057` and row 58 covers `0059`;
each reports `FAIL` until its migrations are applied. Every new table follows `0054`: `package_id` with composite
foreign keys, one SELECT policy through `gt_my_packages()`, no client write grant (every write is a definer function),
nothing for `anon`; `gt_stamp` on every table but `gt_manpower` and `gt_overtime` (their sheet is stamped), `gt_audit`
on every table but the three manpower ones.

- `0057_goithau_p2_schema.sql` — `gt_packages` gains `hours_per_shift` (8), `warn_pct` (5) and `thinner_norm_pct`
  (10); the tables `gt_plans` (one per step), `gt_plan_zones`, `gt_plan_zone_members`, `gt_roles`,
  `gt_manpower_sheets` (one per day and shift), `gt_manpower` and `gt_overtime` (non-zero figures only); the
  `security_invoker` views `gt_direct_hours_daily` and `gt_manpower_days` (hours = headcount × the CURRENT
  `hours_per_shift`); `gt_packages_v` re-created with the three settings appended. The trigger
  `gt_packages_seed_roles` gives every new package six roles (Foreman, Line QC, Supervisor indirect; Blaster,
  Painter, Helper direct), and the migration backfills the same six into every existing package; those inserts reach
  `gt_audit_log` without an actor, so a 4.0.0 «Nhật ký cấu hình» lists them under the raw name `gt_roles`. Locks:
  the `alter table gt_packages` holds ACCESS EXCLUSIVE on it until commit (package reads wait, briefly), and the new
  foreign keys hold SHARE ROW EXCLUSIVE on the tables they reference.
- `0058_goithau_p2_rpcs.sql` — 9 functions: `gt_save_package_settings`, `gt_save_plan`, `gt_clear_plan_area`,
  `gt_save_plan_zone`, `gt_delete_plan_zone`, `gt_save_role`, `gt_reorder_roles`, `gt_delete_role` (admin) and
  `gt_save_manpower` (admin or a contractor of the package, inside the `edit_window_days` window); the internal
  `gt_assert_entry_date`. `gt_copy_config` also copies roles and settings, `gt_delete_item` refuses an item with
  manpower, and `gt_items_assert_parent` keeps a leaf with plans, plan zones or manpower a leaf (same signatures).
  Deploy lock: the trigger is replaced with CREATE OR REPLACE TRIGGER, which holds SHARE ROW EXCLUSIVE on `gt_items`
  until commit (reads go on, item writes wait).
- `0059_goithau_p3_schema.sql` — the tables `gt_materials`, `gt_paint_systems` (one per step), `gt_receipts` and
  `gt_issues`, and the `security_invoker` view `gt_stock` (received and issued per material). Deploy locks: each
  CREATE TABLE ... REFERENCES holds SHARE ROW EXCLUSIVE on `profiles`, `gt_packages`, `gt_items` and `gt_steps` until
  commit (reads go on, writes wait).
- `0060_goithau_p3_rpcs.sql` — 10 functions: `gt_save_material`, `gt_reorder_materials`, `gt_delete_material`,
  `gt_import_materials`, `gt_save_paint_system`, `gt_delete_paint_system` (admin) and `gt_save_receipt`,
  `gt_delete_receipt`, `gt_save_issue`, `gt_delete_issue` (admin or a contractor of the package); the internal
  `gt_fmt_qty`. An issue of a system paint is booked on the step the paint systems resolve, and no write may take a
  material's stock below 0. `gt_copy_config` also copies materials (without `plan_qty`) and paint systems,
  `gt_delete_item` refuses an item with issues, and `gt_items_assert_parent` is replaced again with the same lock as
  `0058`.

Release 5.0.0 (spec `2026-12-17-rv8-goithau-san`: Gói thầu Rv8 and Sàn with many drawings) is four migrations,
`0061`–`0064`, live in production since the 5.0.0 release. They had to reach it before the app. Deploy order: `0061` →
`0062` → `0063` → `0064` → the 5.0.0 app; no Edge Function changes. Apply `0063` off-shift (below). Every file carries
the same deploy paragraph in its header, ends in a self-verifying `do $$ ... $$` block with rolled-back probes that
impersonate callers through the JWT claims, and sets `lock_timeout` to 10 s first, so a busy table fails the
migration instead of queueing behind field writes.

- `0061_goithau_rv8_schema.sql` — waste hours and reason on `gt_zone_events` and `gt_pct_events` (a reason exactly
  when the hours are above 0), the package KPI colours `kpi_plan_color` / `kpi_actual_color` (null = the app's
  defaults; `gt_packages_v` re-created with them appended last), `gt_roles.color` (not null, filled from the palette
  by `seq` by the trigger `gt_roles_default_color` and backfilled with the audit trigger held for that statement),
  `slip_id` on receipts and issues and `slip_no` on issues, the `security_invoker` view `gt_manpower_role_days`,
  `gt_actor_name()` (null for the admin) and `gt_stamp()` replaced (an admin's update keeps `updated_by` and
  `updated_by_name`), and the backfill that clears every stored admin name on the `gt_` tables (an admin's last
  edit goes back to a non-admin creator). `gt_audit_log.actor_name` is untouched.
- `0062_goithau_rv8_rpcs.sql` — a GS of the package's project becomes a writer: `gt_is_progress_writer` and the 9
  entry functions (progress, undo, manpower, receipts, issues) let an active GS in, with the contractor's limits.
  `gt_set_zone_steps` / `gt_set_item_pcts` gain `p_waste_hours` (default 0) and `p_waste_reason` (default null), split
  over a multi-zone save by area share and kept on the first event of a percent save, and check the writer before
  any zone or item name; `gt_save_role` gains `p_color` (default null); new `gt_save_package_kpi_colors` (admin) and
  the multi-line slips `gt_save_receipt_slip` / `gt_save_issue_slip` (all lines or none, «Dòng N: …»);
  `gt_copy_config` also copies the colours. Events and undo stamps store `gt_actor_name()`.
- `0063_deck_layouts_schema.sql` — the tables `deck_layouts` (a deck's drawings: image, quantity, `qty_mode`
  area / even / manual, `gs_edit`, the GS ceiling) and `work_layouts` (a weight per work and drawing, summing to 1
  per work and deck, checked at commit); `layout_id` on `cells`, `zones` and `stage_plans` (`stage_plans_pkey` becomes
  `(stage_id, layout_id)`), `cells.qty_manual`, cell codes unique per `(layout_id, code)` instead of `(deck_id,
  code)`; the seed, fill, guard, zone-layout, weight and touch triggers (created after the backfill); RLS (one
  SELECT policy per new table, no client write grant) and INSERT / UPDATE / DELETE on `cells` revoked from
  `authenticated` and `anon`;
  the `drawings` storage policies (`drawings_admin_all` replaced by admin read / delete / insert / update, insert and
  update only on `{projectId}/{deckId}/{layoutId}.png`). Backfill: one drawing per deck (its drawing name or "Bản vẽ
  1", image fields copied, quantity = `total_area_m2`, `area`, no GS drawing) at weight 1 for every work containing
  the deck; no cell id changes, and a proof block fails the migration, naming the deck, unless every deck keeps its
  cell count, Σ cell area, total area, zones and KPI plan rows, and has exactly one drawing.
- `0064_deck_layouts_rpcs.sql` — the 11 functions every client write of drawings goes through: `create_deck_layout`,
  `update_deck_layout`, `set_deck_layout_image`, `reorder_deck_layouts`, `deck_layout_impact`, `delete_deck_layout`,
  `save_work_layout_weights`, `save_layout_cells` (the cells of ONE drawing in one transaction, for the admin and for
  a GS on a `gs_edit` drawing within its ceiling, never over a cell with progress), `copy_gt_drawing_to_deck`,
  `duplicate_deck` (same signature, copies the drawings) and `gt_copy_deck_zones` (new `p_layout`, default null = the
  deck's only drawing). Each ends with `deck_sync_total`, which keeps `decks.total_area_m2` = round(Σ drawing
  denominators, 2) for legacy readers.

The window between `0061` and the 5.0.0 app: the 4.1.0 app keeps reading correctly. What keeps working: the
contractor's Gói thầu entry (every 4.1.0 function signature stays callable; the new parameters have defaults, so
its waste is 0), the GS's Sàn progress entry (`cell_states`, `cell_events` and realtime untouched), the admin's
Gói thầu configuration, `createDeck`, zone and `zone_cells` inserts and `work_decks` upserts (the seed and fill
triggers give them the deck's only drawing), and clearing a Sàn KPI override (a plain update by stage). What is
refused loudly, with nothing lost: the admin's deck drawing upload (the storage policies refuse the old
`{projectId}/{deckId}.png` path, and the stored file is never overwritten), cell geometry edits (the old `syncCells`
upsert on `(deck_id, code)` fails with 42P10 before its delete step; any other client write of `cells` is 42501),
deck drawing and area edits («Sàn đã chuyển sang nhiều bản vẽ: tải lại trang để dùng bản mới», from
`decks_guard_layout_columns`), deck duplication's drawing copy, and saving a Sàn KPI plan window (the `stage_plans`
upsert on `stage_id` fails with 42P10). GS entry in Gói thầu exists only in the 5.0.0 app. Caveat: after the deploy,
a 4.1.0 tab left open that clears a KPI override clears it for every drawing of that stage; retype it to recover.

Locks and duration, each held until the migration commits: `0061` alters `gt_zone_events`, `gt_pct_events`,
`gt_packages`, `gt_roles`, `gt_receipts` and `gt_issues` (ACCESS EXCLUSIVE: Gói thầu reads and writes of them wait,
briefly). `0063` first locks `decks` and `work_decks` in SHARE ROW EXCLUSIVE (reads go on, deck writes wait, so no
deck appears between the backfill and its proof), then alters `cells`, `zones` and `stage_plans` (ACCESS EXCLUSIVE:
reads of them and GS progress saves, whose `cell_states` / `cell_events` rows reference a cell, wait). It rewrites
every `cells` row once to set `layout_id`; `cells` is published for realtime with REPLICA IDENTITY FULL, so the
update writes one full-row WAL record per cell and every open GS screen receives one realtime `cells` UPDATE per
cell while it runs. Its run time grows with the number of cells: apply it off-shift. `0062` and `0064` only create
and replace functions. With `lock_timeout` at 10 s a migration that cannot get its lock fails whole and can be
pushed again.

`verify_schema.sql` re-checks all four on demand: row 17 (`cells` has only the `cells_fill_layout` trigger), row 23
(five `drawings` storage policies), row 56 (44 `gt_` write functions, 48 that `authenticated` executes), row 57
(`gt_packages_v` ends with the two KPI colours), row 59 (`0061`), row 60 (`0062`: a GS in `gt_is_progress_writer`
and the 11 writers, the defaulted parameters), row 61 (`0063` schema: RLS, grants, `layout_id` not null, the unique
`(layout_id, code)`, the 9 triggers, every deck with a drawing, every weight sum 1, every `total_area_m2` in step),
row 62 (`0063` storage) and row 63 (`0064`: the 11 functions pinned, executable by `authenticated` only, one overload
each). A passing run with only `0001`–`0064` returned 63 rows, all `PASS`.

Lesson from dev: the first `db push` of `0063` failed at its first statement («LOCK TABLE can only be used in
transaction blocks») and applied nothing. `db push` runs a file as one extended-protocol transaction without a
transaction block, where `SET LOCAL` and `LOCK TABLE` are refused or ignored; the earlier dry runs wrapped the file
in `begin … rollback`, which IS a transaction block, so they could not catch it. All four files therefore set
`lock_timeout` with `set_config('lock_timeout', '10s', true)` and take the deck lock inside `do` blocks, where both
hold until commit. A `begin … rollback` dry run remains useful for everything else, but cannot prove a file
`db push` will accept.

Release 5.1.0 (spec `2026-12-22-rv9b-feedback`: steps per drawing, free cell shapes, GS area split, deleting a Gói
thầu item) is three migrations, `0065`–`0067`, not yet applied to production. Deploy order: `0065` → `0066` → `0067`
→ the 5.1.0 app at once after; no Edge Function changes. Apply all three off-shift, in one `db push`. Every file ends
in a self-verifying `do $$ ... $$` block with rolled-back probes that impersonate callers, and sets `lock_timeout`
to 10 s first.

- `0065_layout_stages.sql` — `deck_stages.layout_id`: each drawing of a deck has its own steps per work, unique by
  `(work_id, layout_id, seq)`. The deck's first drawing keeps its step rows and ids; every other drawing gets copies,
  and its bay states, plan zones and KPI windows move to them. A proof block fails the migration unless every row
  still stands at a step of the same position and name. Triggers keep a bay, a zone and a KPI window on a step of
  their own drawing. `deck_stages` becomes read-only for clients; steps are saved with the new `save_layout_stages`
  (one drawing at a time; the deck's drawings without steps in that work get a copy; names are compared trimmed,
  NFC and without case). A new drawing starts with the steps of the deck's first drawing that has some.
- `0066_free_shapes.sql` — `cells.poly` and `gt_zones.poly` (3 to 40 points, null = the rectangle) and
  `deck_layouts.gs_area_split` (a GS drawing whose bays share the ceiling by drawn area). `save_layout_cells` and
  `gt_save_zones` check the shapes and refuse a new or reshaped one that overlaps another; overlaps already stored
  stay savable. `create_deck_layout` and `update_deck_layout` gain `p_gs_area_split` (defaulted); the three copy
  functions carry the shapes.
- `0067_goithau_delete_item.sql` — `gt_delete_item` gains `p_confirm_name` (default null): with the item's name the
  admin deletes an item together with its progress, manpower, overtime and issues; without it such an item is
  refused as before. `gt_item_delete_impact` returns what a delete takes (rows, and the manpower, overtime and waste
  hours). The counts stay in `gt_audit_log`, on the row of the deleted item (`new_row -> 'impact'`); the deleted rows
  cannot be restored from the app. `gt_undo_pct_event` (same signature) refuses with «Không tìm thấy lần cập nhật»
  when the item was deleted while the undo waited: until now it returned as if it had undone something. A zone undo in
  the same race was already refused («Zone đã thay đổi, tải lại rồi thử lại»).

Before the push, on production (read-only; needs `0063`):

```sql
select
  (select count(*) from deck_stages s where s.name <> btrim(normalize(s.name, NFC))) as step_names_not_normal,
  (select count(*) from zones z join deck_stages s on s.id = z.stage_id
    where s.deck_id <> z.deck_id) as zones_at_a_step_of_another_deck;
```

The second count must be 0: otherwise the proof of `0065` stops the push and nothing is applied, so repair those
zones first. The first is for information: such names are kept as stored.

After the push, the drawings without steps in a work where another drawing of the deck has some (must be 0; row 64
of `verify_schema.sql` counts them too):

```sql
select count(*) as drawings_without_steps
from (select distinct work_id, deck_id from deck_stages) w
join deck_layouts l on l.deck_id = w.deck_id
where not exists (select 1 from deck_stages s where s.work_id = w.work_id and s.layout_id = l.id);
```

What a 5.0.0 tab left open does until it reloads. **Tell every GS to reload the page once the app is out**, and the
admins too:

| Where | What the open tab shows |
|---|---|
| A deck with one drawing | Works as before, except saving its steps (below). |
| A deck with several drawings | Each step appears once per drawing, the % is wrong, and every bay moved to a copied step is drawn as not started. The stored progress is right. |
| A GS tap on a bay of the second or a later drawing | Refused with «Không lưu được tiến độ. Kiểm tra kết nối rồi thử lại.»: the screen drops the server's «tải lại trang» text, so it reads like a network fault. Nothing is saved. |
| Saving steps (admin) | Refused at its first write (42501); nothing is deleted. |
| Saving bays or zones | Works on a drawing of rectangles. Refused with «Tải lại trang rồi lưu lại» where a 5.1.0 page has drawn a free shape or switched the area split on, and on a new overlap. |
| Saving a plan zone or a KPI window on the second or a later drawing | Refused when its step is the first drawing's («Bước không thuộc bản vẽ của zone / của kế hoạch, tải lại trang rồi thử lại»). Nothing is saved. |
| Deleting a Gói thầu item | As before: refused when it has data. |

Locks, each held until its migration commits: `0065` takes `decks`, `works`, `work_decks`, `deck_layouts`, `cells`,
`cell_states`, `zones` and `stage_plans` in SHARE ROW EXCLUSIVE (reads go on, writes wait) and `deck_stages` in ACCESS
EXCLUSIVE; `0066` takes `deck_layouts`, `cells` and `gt_zones` in ACCESS EXCLUSIVE (reads wait too). Both take them
all at once or not at all, retry for about 20 s, then abort with «the … tables stayed busy for 20 s, nothing was
changed»: push again when it is quieter. `0067` alters no table. `cell_states` is published for realtime, so open GS
screens receive one UPDATE per state moved to a copied step; decks with one drawing send none.

`verify_schema.sql` re-checks all three: row 26 (the unique key, still deferred), row 56 (45 `gt_` definers, 49
functions that `authenticated` executes), row 64 (`0065`: column, foreign key, grants, five triggers, functions, no
row at a step of another drawing, no drawing left without steps), row 65 (`0066`: columns, checks, helpers,
defaulted parameters, every stored polygon valid) and row 66 (`0067`). A passing run returns 66 rows, all `PASS`.

## Vật tư alert email (`vt-digest`)

Every morning at 07:00 Vietnam time (00:00 UTC; pg_cron on Supabase runs in UTC) the job `vt-digest` (0049) calls
`vt_digest_call()`, which POSTs to the `vt-digest` Edge Function with a shared secret. The function emails the
active addresses of Cấu hình > Email cảnh báo through [Resend](https://resend.com): expired and expiring batches,
then the count of every other alert. It sends nothing when the switch is off, nobody is listed or there is nothing
to report. Until every step below is done it answers "not configured", Cấu hình shows **Chưa cấu hình**, and
nothing else in the app changes (MAIL-2).

Do every step once per environment (dev and prod each have their own key, secret and Vault entries; never reuse a
prod value on dev). Never commit any of these values, and keep them out of chat and tickets.

1. **Resend.** Create an account, add the company's sending domain under Domains and publish the DNS records it
   lists until the domain shows *Verified*. Without a verified domain Resend refuses to send to anyone but the
   account owner. Then API Keys → Create, permission *Sending access*, restricted to that domain.
2. **Function secrets.** `VT_DIGEST_SECRET` is any long random string; it is checked against the Vault entry of
   step 4, so keep it at hand until then. `VT_APP_URL` (optional) is the app's address; the email links to
   `<VT_APP_URL>/vat-tu` and has no link without it. `ADMIN_APP_ORIGIN` is already set for `admin-users` and is
   shared by every function.
   ```bash
   VT_DIGEST_SECRET="$(openssl rand -hex 32)"   # also needed in step 4; the CLI never shows it again
   npx supabase secrets set --project-ref <ref> \
     RESEND_API_KEY="<resend api key>" \
     VT_DIGEST_FROM="Vật tư <canh-bao@your-verified-domain.vn>" \
     VT_DIGEST_SECRET="$VT_DIGEST_SECRET" \
     VT_APP_URL="https://<deployed-domain>"
   npx supabase secrets list --project-ref <ref>   # names and digests only, never the values
   ```
3. **Deploy.** `npx supabase functions deploy vt-digest --no-verify-jwt --project-ref <ref>`.
   `--no-verify-jwt` matches `[functions.vt-digest] verify_jwt = false` in `config.toml`: pg_cron has no user
   JWT, so the function checks every call itself (the secret header, or an active admin's JWT; else 403).
4. **Vault**, with the same secret as step 2. Prefer Dashboard → Integrations → Vault → *Add new secret*
   (names `vt_digest_url` and `vt_digest_secret`): the value never passes through a saved query. The SQL editor
   works too, but never save a snippet that contains the secret, and clear it after running:
   ```sql
   select vault.create_secret('https://<ref>.supabase.co/functions/v1/vt-digest', 'vt_digest_url');
   select vault.create_secret('<VT_DIGEST_SECRET>', 'vt_digest_secret');
   ```
   To rotate: set a new `VT_DIGEST_SECRET` (step 2), then
   `select vault.update_secret((select id from vault.secrets where name = 'vt_digest_secret'), '<new>');`.
5. **pg_cron and pg_net.** 0049 enables both. If `db push` printed `0049: pg_cron not enabled` or
   `pg_net not enabled`, enable them under Database → Extensions, then run section 3 of
   `0049_vattu_digest_cron.sql` (the `do $$ … cron.schedule …` block) in the SQL editor. Check with
   `select jobname, schedule, command, active from cron.job where jobname = 'vt-digest';`
   (one row, `0 0 * * *`, `select public.vt_digest_call()`).
6. **Switch it on.** Cấu hình > Email cảnh báo: add the addresses and turn on **Gửi email cảnh báo hằng ngày**
   (`digest_enabled` is off by default, so the 07:00 run sends nothing until then; "Gửi thử" works either way).
7. **Test.**
   - Cấu hình > Email cảnh báo shows **Đã cấu hình** (else the (?) names the missing secrets). Add an address and
     press **Gửi thử**: it sends now, whatever the switch says and even with no alert ("Không có cảnh báo").
   - The scheduled path: `select public.vt_digest_call();` in the SQL editor sends exactly what 07:00 would (it
     respects the switch and the "nothing to report" rule). Its answer lands in
     `select status_code, content from net._http_response order by created desc limit 5;` — 200 with
     `{"sent":true,…}` or the reason it did not send; 403 means the Vault secret and `VT_DIGEST_SECRET` differ.
   - Function logs: Dashboard → Edge Functions → `vt-digest` → Logs (a refused send logs `vt-digest: Resend <status>`,
     status only); the reason itself is in Resend → Logs.
