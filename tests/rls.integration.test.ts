import { createClient, FunctionsHttpError, type SupabaseClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { toAuthEmail } from '../src/config'

const url = process.env.VITE_SUPABASE_URL
const anon = process.env.VITE_SUPABASE_ANON_KEY
const username = process.env.RLS_TEST_GS_USERNAME
const password = process.env.RLS_TEST_GS_PASSWORD
const adminUsername = process.env.RLS_TEST_ADMIN_USERNAME
const adminPassword = process.env.RLS_TEST_ADMIN_PASSWORD

const configured = Boolean(url && anon && username && password)
// The admin half is gated separately from the GS half on purpose: with only
// the GS credentials present the fifteen GS assertions still run, rather than
// the whole file disappearing. A missing admin credential is not silent
// either -- the loud-fail test below names all six variables.
const adminConfigured = configured && Boolean(adminUsername && adminPassword)

// The fixed id `tests/rls-fixtures.sql` assigns to the 'RLSD' (denied)
// project. Fixed so this suite can reference a project the GS session
// cannot itself read via RLS, without needing a service-role lookup.
const RLSD_PROJECT_ID = '00000000-0000-4000-8000-0000000000d1'

// Scratch projects the admin suites below create and destroy. Distinct codes
// so any residue is identifiable at a glance, and so `tests/rls-teardown.sql`
// can find it without guessing. RLSX is the shared spine of the admin-policy
// suite; RLSY exists only inside the projects_admin_all test (which needs a
// project it can itself create and delete); RLSE belongs to the Edge Function
// suite.
const ADMIN_SPINE_CODE = 'RLSX'
const ADMIN_SCRATCH_CODE = 'RLSY'
const EF_PROJECT_CODE = 'RLSE'
// The per-work permission suite (0028) builds its own project with two works.
const SCOPE_PROJECT_CODE = 'RLSW'
// The effort suite (0030) builds its own project with one work and two stages.
const EFFORT_PROJECT_CODE = 'RLSH'
// The piping suite (0038) builds two projects: one its GS is a member of, and
// one the GS is not, so every cross-project refusal has a real target.
const PIPING_PROJECT_CODE = 'RLSP'
const PIPING_OTHER_PROJECT_CODE = 'RLSQ'

// Accounts the Edge Function's `create` action makes. Every one of them is a
// real auth user, so the prefix is what `tests/rls-teardown.sql` matches on.
const EF_USERNAME_PREFIX = 'rlstest-ef-'

// A syntactically valid uuid that is deliberately not any project's id. Used
// to make the `create` action's last insert fail on
// project_members_project_id_fkey, which is what drives the rollback path.
const ABSENT_PROJECT_ID = '00000000-0000-4000-8000-0000000000ff'

/**
 * A password for an account this suite creates and then destroys. 64 hex
 * characters from the platform CSPRNG, so it is not guessable for the seconds
 * the account exists. It lives only in this process's memory: never written
 * to a file, never logged, and never handed to a matcher that would print it
 * (see `expectSecretEquals`).
 */
function throwawayPassword(): string {
  return `${randomUUID()}${randomUUID()}`.replace(/-/g, '')
}

/**
 * One stamp per run for the full names of the accounts this suite makes: since
 * 0037 a name is unique across accounts and employees, so a fixed name left
 * by a killed run would refuse the next run's account.
 */
const RUN = Date.now().toString(36)
const throwawayName = (label: string) => `${label} ${RUN}`

/** Unique per run, so a leftover account from a crashed run cannot collide. */
function throwawayUsername(kind: string): string {
  return `${EF_USERNAME_PREFIX}${kind}-${Date.now().toString(36)}`
}

/**
 * Asserts a secret equals the expected value without either value reaching the
 * test output. `expect(actual).toBe(expected)` prints both sides in the diff of
 * a failing assertion, which is precisely how a password ends up in a CI log.
 * Comparing first and asserting on the boolean prints only `false !== true`.
 */
function expectSecretEquals(actual: unknown, expected: string): void {
  expect(typeof actual).toBe('string')
  expect(actual === expected).toBe(true)
}

interface InvokeResult {
  status: number
  body: Record<string, unknown>
}

/**
 * Invokes admin-users and returns the status and parsed body for every
 * outcome, success or not. supabase-js turns any non-2xx into a
 * FunctionsHttpError whose `.message` is a generic "non-2xx status code"; the
 * function's own `{ error }` body and the status are only reachable through
 * `.context`, the raw unconsumed Response -- and the status is most of what
 * these tests assert on.
 */
async function invokeAdminUsers(
  client: SupabaseClient,
  body: Record<string, string> | string,
  headers?: Record<string, string>,
): Promise<InvokeResult> {
  const { data, error } = await client.functions.invoke('admin-users', { body, headers })
  if (!error) return { status: 200, body: (data ?? {}) as Record<string, unknown> }
  if (error instanceof FunctionsHttpError) {
    return {
      status: error.context.status,
      body: (await error.context.json()) as Record<string, unknown>,
    }
  }
  throw error
}

interface StepRow {
  id: string
  name: string
  color: string
  weight: number
}

interface BayRow {
  code: string
  x: number
  y: number
  w: number
  h: number
  qty: number
}

/** The drawing of a deck that has exactly one (0063 gives every new deck its first). */
async function layoutOf(client: SupabaseClient, deckId: string): Promise<string> {
  const layout = await client.from('deck_layouts').select('id').eq('deck_id', deckId).single()
  expect(layout.error).toBeNull()
  return layout.data!.id
}

/**
 * Saves the complete step list of one (work, drawing), in seq order, on a deck
 * with one drawing. Since 0065 steps belong to a drawing and are written only
 * through `save_layout_stages`: a direct write is 42501, an admin's included.
 */
async function saveSteps(client: SupabaseClient, workId: string, deckId: string, steps: StepRow[]) {
  return client.rpc('save_layout_stages', {
    p_work: workId, p_layout: await layoutOf(client, deckId), p_stages: steps.map((s, i) => ({ ...s, seq: i + 1 })),
  })
}

/**
 * Saves the complete list of rectangular bays of a deck's one drawing. Since
 * 0063 bays are written only through `save_layout_cells`, and since 0066 a new
 * or reshaped bay may not overlap another.
 */
async function saveBays(client: SupabaseClient, deckId: string, bays: BayRow[]) {
  return client.rpc('save_layout_cells', {
    p_layout: await layoutOf(client, deckId),
    p_cells: bays.map((b) => ({ ...b, qty_manual: false, poly: null })),
  })
}

/** The admin spine's one bay. */
const SPINE_BAY: BayRow = { code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, qty: 100 }

/** Gives a fresh deck its one bay and returns the bay's id. */
async function seedBay(client: SupabaseClient, deckId: string, bay: BayRow): Promise<string> {
  expect((await saveBays(client, deckId, [bay])).error).toBeNull()
  const cell = await client.from('cells').select('id').eq('deck_id', deckId).eq('code', bay.code).single()
  expect(cell.error).toBeNull()
  return cell.data!.id
}

// A suite that silently skips forever provides no coverage signal. When
// RLS_TESTS_REQUIRED=1, an absent .env.test.local must fail the run loudly
// instead of reporting a quiet, easy-to-miss "skipped".
it.skipIf(adminConfigured || process.env.RLS_TESTS_REQUIRED !== '1')(
  'fails loudly instead of silently skipping when RLS_TESTS_REQUIRED=1',
  () => {
    throw new Error(
      'RLS_TESTS_REQUIRED=1 but the RLS integration suite is not fully configured: set ' +
        'VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, RLS_TEST_GS_USERNAME, ' +
        'RLS_TEST_GS_PASSWORD, RLS_TEST_ADMIN_USERNAME and RLS_TEST_ADMIN_PASSWORD ' +
        'in .env.test.local.',
    )
  },
)

// Fixture data (projects RLSA/RLSD, decks AD/DD, stages, cells, the denied
// deck's guide/zone/zone_cells/cell_events, project_members, and the
// gs_credentials / credential_access_log positive controls) is seeded once,
// by hand, via `tests/rls-fixtures.sql` -- see that file and
// supabase/README.md for the required run order. This suite only reads and
// writes through the GS session; it does not create or tear down fixtures
// itself, so re-running it does not depend on Supabase CLI access beyond
// the initial fixture run.
describe.skipIf(!configured)('RLS as a GS session', () => {
  let gs: SupabaseClient
  let gsUserId: string

  beforeAll(async () => {
    gs = createClient(url!, anon!, { auth: { persistSession: false } })
    const { data, error } = await gs.auth.signInWithPassword({
      email: toAuthEmail(username!),
      password: password!,
    })
    expect(error).toBeNull()
    gsUserId = data.user!.id
  })

  it('sees only the project it is a member of', async () => {
    const { data } = await gs.from('projects').select('code')
    expect(data?.map((p) => p.code)).toEqual(['RLSA'])
  })

  it('can name its co-workers through coworker_names(), but an anonymous client cannot', async () => {
    // 0022. profiles stays admin-plus-self; this definer function is the one
    // narrow window a tablet has onto other people's names, and it is granted
    // to `authenticated` only. Anonymous gets the grant refusal (42501), not
    // an empty list -- an empty list would be indistinguishable from "nobody
    // shares a project with you".
    const { data, error } = await gs.rpc('coworker_names')
    expect(error).toBeNull()
    // The fixture GS is alone on RLSA, so the only names it may see are the
    // admins' -- and the precondition check in tests/rls-fixtures.sql
    // guarantees at least one admin profile exists.
    expect((data ?? []).length).toBeGreaterThan(0)
    for (const row of data ?? []) expect(Object.keys(row).sort()).toEqual(['full_name', 'id'])

    const anonClient = createClient(url!, anon!, { auth: { persistSession: false } })
    const refused = await anonClient.rpc('coworker_names')
    expect(refused.error?.code).toBe('42501')
  })

  it('cannot set a report note on a cell event', async () => {
    // 0023. The function is the only write path onto cell_events besides the
    // audit trigger, and it refuses anyone is_admin() does not vouch for. A
    // GS must be told no, not handed a silent no-op.
    const { error } = await gs.rpc('set_report_note', {
      p_event_id: 1, p_report_note: 'x', p_hidden: false,
    })
    expect(error).not.toBeNull()
    expect(error?.message).toMatch(/admin/i)
  })

  it('sees only the decks of that project', async () => {
    const { data } = await gs.from('decks').select('code')
    expect(data?.map((d) => d.code)).toEqual(['AD'])
  })

  it('cannot read gs_credentials at all', async () => {
    // Positive control: tests/rls-fixtures.sql inserts a dummy-ciphertext
    // row for this exact GS account, so the table is not merely empty.
    // gs_credentials has both zero RLS policies AND (since 0007) zero table
    // grants for anon/authenticated, so a GS session is denied at the grant
    // check before RLS is even consulted: PostgREST surfaces this as 42501
    // (permission denied), not an RLS-driven empty result set.
    const { data, error } = await gs.from('gs_credentials').select('user_id')
    expect(error?.code).toBe('42501')
    expect(data).toBeNull()
  })

  it('cannot read the credential access log', async () => {
    // Positive control: tests/rls-fixtures.sql inserts a log row naming
    // this GS account as the target, so the table is not merely empty.
    // error must be checked, not just data: `data ?? []` equals `[]` for a
    // successful empty result AND for `data === null` from any unrelated
    // failure. SELECT is still granted on this table (only INSERT/UPDATE/
    // DELETE are revoked -- see verify_schema.sql check 20), so the denial
    // here must be a policy-driven empty set, not a 42501.
    const { data, error } = await gs.from('credential_access_log').select('id')
    expect(error).toBeNull()
    expect(data ?? []).toEqual([])
  })

  it('cannot read another user profile', async () => {
    // Non-vacuous because tests/rls-fixtures.sql's precondition check "at
    // least one admin profile exists" guarantees a second, real profile row
    // is present (the bootstrap admin, linhdeptrai123). If the policy were
    // `true` instead of `id = auth.uid()`, that row would appear here too.
    const { data } = await gs.from('profiles').select('username')
    expect(data?.map((p) => p.username)).toEqual(['rlstest-gs'])
  })

  it("cannot see another project's deck_guides row", async () => {
    // error must be checked, not just data: `data ?? []` equals `[]` for a
    // successful empty result AND for `data === null` from any unrelated
    // failure (a renamed table, a bad embed, PGRST205) -- an empty array
    // only proves denial once a real, error-free query produced it.
    const { data, error } = await gs.from('deck_guides').select('id')
    expect(error).toBeNull()
    expect(data ?? []).toEqual([])
  })

  it("cannot see another project's zones or zone_cells rows", async () => {
    const zones = await gs.from('zones').select('id')
    expect(zones.error).toBeNull()
    expect(zones.data ?? []).toEqual([])

    const zoneCells = await gs.from('zone_cells').select('zone_id')
    expect(zoneCells.error).toBeNull()
    expect(zoneCells.data ?? []).toEqual([])
  })

  it("cannot see another project's cell_events row", async () => {
    // Disambiguates from the cell_events row GS's own stage-advance test
    // below legitimately creates, which carries a different stage name.
    const { data, error } = await gs.from('cell_events').select('id').eq('to_stage_name', 'RLS Denied Coat')
    expect(error).toBeNull()
    expect(data ?? []).toEqual([])
  })

  it("cannot see another project's cell via the decks join", async () => {
    const { data, error } = await gs.from('cells').select('id, decks!inner(code)').eq('decks.code', 'DD')
    expect(error).toBeNull()
    expect(data ?? []).toEqual([])
  })

  it('can advance the stage of a cell in its own project, and the write lands', async () => {
    // Since 0024 the write is an upsert on cell_states keyed by (cell, work):
    // the first tick on a bay for a work creates the row.
    const { data: stage } = await gs.from('deck_stages').select('id, work_id, deck_id').single()
    const { data: cell } = await gs.from('cells').select('id').single()
    const { data: updated, error } = await gs
      .from('cell_states')
      .upsert(
        { cell_id: cell!.id, work_id: stage!.work_id, deck_id: stage!.deck_id, stage_id: stage!.id },
        { onConflict: 'cell_id,work_id' },
      )
      .select('stage_id')
      .single()
    // A write matching zero rows also returns error === null, so the
    // read-back of the actual value is what proves the write landed.
    expect(error).toBeNull()
    expect(updated?.stage_id).toBe(stage!.id)
  })

  it('can attach a note to the bay it is recording, and the note lands', async () => {
    const { data: stage } = await gs.from('deck_stages').select('id, work_id, deck_id').single()
    const { data: cell } = await gs.from('cells').select('id').single()
    const { data: state } = await gs
      .from('cell_states')
      .select('stage_id')
      .eq('cell_id', cell!.id)
      .eq('work_id', stage!.work_id)
      .maybeSingle()
    // The target is whichever stage this bay is NOT on, read at the moment of
    // the write. An earlier test in this file leaves the bay at the deck's one
    // stage, and re-sending that same value is a note-only update, which 0019
    // refuses -- so a hardcoded target here would make this test's result
    // depend on the order the file happens to run in.
    const target = (state?.stage_id ?? null) === null ? stage!.id : null
    // Written in ONE statement with the stage, which is both what the app does
    // and, since 0019, the only shape the guard accepts.
    const { data: updated, error } = await gs
      .from('cell_states')
      .upsert(
        { cell_id: cell!.id, work_id: stage!.work_id, deck_id: stage!.deck_id, stage_id: target, note: 'Bề mặt còn ẩm, hoãn sơn sang mai' },
        { onConflict: 'cell_id,work_id' },
      )
      .select('note')
      .single()
    expect(error).toBeNull()
    expect(updated?.note).toBe('Bề mặt còn ẩm, hoãn sơn sang mai')
  })

  it('cannot change a note without changing the stage', async () => {
    // The audit trigger fires on a stage change only, so a note-only write
    // would move the note with nothing in cell_events naming who wrote it.
    const { data: stage } = await gs.from('deck_stages').select('work_id').single()
    const { data: cell } = await gs.from('cells').select('id').single()
    const { error } = await gs
      .from('cell_states')
      .update({ note: 'không đi kèm công đoạn' })
      .eq('cell_id', cell!.id)
      .eq('work_id', stage!.work_id)
    expect(error).not.toBeNull()
    expect(error!.message).toContain('a note may only be changed together with the stage')
  })

  it('cannot forge the author of a note it writes', async () => {
    // A legitimate note carrying a forged updated_by. The row exists by now
    // (the tests above create it), so this reaches the UPDATE half of the
    // guard, which is the half that inspects the audit columns.
    const { data: stage } = await gs.from('deck_stages').select('id, work_id').single()
    const { data: cell } = await gs.from('cells').select('id').single()
    const { data: state } = await gs
      .from('cell_states')
      .select('stage_id')
      .eq('cell_id', cell!.id)
      .eq('work_id', stage!.work_id)
      .maybeSingle()
    const { error } = await gs
      .from('cell_states')
      .update({
        stage_id: (state?.stage_id ?? null) === null ? stage!.id : null,
        note: 'x',
        updated_by: '00000000-0000-0000-0000-000000000000',
      })
      .eq('cell_id', cell!.id)
      .eq('work_id', stage!.work_id)
    expect(error).not.toBeNull()
    expect(error!.message).toContain('may be changed by a non-admin')
  })

  it('cannot change a cell geometry column', async () => {
    // Since 0063 no client role holds a write grant on cells, so the refusal
    // comes from the grant, before any policy. The value is checked through
    // the read policy, which the GS does hold.
    const { data: cell } = await gs.from('cells').select('id, area_m2').single()
    const { error } = await gs.from('cells').update({ area_m2: 1 }).eq('id', cell!.id)
    expect(error?.code).toBe('42501')
    const { data: after } = await gs.from('cells').select('area_m2').eq('id', cell!.id).single()
    expect(Number(after?.area_m2)).toBe(Number(cell!.area_m2))
  })

  it('cannot write a bay state on another project, and cannot delete its own', async () => {
    // The insert half of cell_states_member_insert: a state row whose deck
    // is not in my_projects() fails WITH CHECK, which PostgREST reports as an
    // error rather than as zero rows. The fixture ids are read as the admin
    // would see them -- through the seeded DD event, whose cell id a GS can
    // read from cell_events (its own project's rows only, so this is the one
    // DD id it can reach).
    const { data: stage } = await gs.from('deck_stages').select('id, work_id, deck_id').single()
    const { data: cell } = await gs.from('cells').select('id').single()
    const foreign = await gs
      .from('cell_states')
      .insert({ cell_id: cell!.id, work_id: stage!.work_id, deck_id: RLSD_PROJECT_ID, stage_id: stage!.id })
    expect(foreign.error).not.toBeNull()

    const deleted = await gs
      .from('cell_states')
      .delete()
      .eq('cell_id', cell!.id)
      .eq('work_id', stage!.work_id)
      .select('cell_id')
    expect(deleted.error).toBeNull()
    expect(deleted.data ?? []).toEqual([])
  })

  it('cannot create a project', async () => {
    const { error } = await gs.from('projects').insert({ name: 'X', code: 'XXX' })
    expect(error).not.toBeNull()
    expect(error!.code).toBe('42501')
  })

  it('cannot escalate its own profile to admin', async () => {
    // No policy grants a GS UPDATE on profiles at all (profiles_admin_all
    // requires is_admin(); profiles_self_read is SELECT-only). With zero
    // applicable policies, Postgres filters the row out of the UPDATE's
    // view entirely, so this affects zero rows and returns error === null
    // -- the escalation is disproved by reading the role back, not by an
    // error.
    const { data, error } = await gs
      .from('profiles')
      .update({ role: 'admin' })
      .eq('id', gsUserId)
      .select('role')
    expect(error).toBeNull()
    expect(data ?? []).toEqual([])

    const { data: check } = await gs.from('profiles').select('role').eq('id', gsUserId).single()
    expect(check?.role).toBe('gs')
  })

  it('cannot add itself to a project it is not a member of (escalation attempt)', async () => {
    // Targets the denied project's fixed id directly (the GS session
    // cannot read it via RLS to look it up) with its own, genuinely valid
    // user id, so the failure is unambiguously the INSERT policy's WITH
    // CHECK and not a foreign-key or duplicate-key error.
    const { error } = await gs
      .from('project_members')
      .insert({ project_id: RLSD_PROJECT_ID, user_id: gsUserId })
    expect(error).not.toBeNull()
    expect(error!.code).toBe('42501')
  })

  it('cannot change a deck stage weight', async () => {
    // Since 0065 no client role holds a write grant on deck_stages, so the
    // attempt is refused outright rather than filtered to zero rows.
    const { data: stage } = await gs.from('deck_stages').select('id, weight').single()
    const { error } = await gs
      .from('deck_stages')
      .update({ weight: 0 })
      .eq('id', stage!.id)
    expect(error?.code).toBe('42501')

    const { data: check } = await gs.from('deck_stages').select('weight').eq('id', stage!.id).single()
    expect(Number(check?.weight)).toBe(Number(stage!.weight))
  })
})

// ---------------------------------------------------------------------------
// The admin half of the model. Until this suite existed, every policy that
// resolves through is_admin() had been reasoned about and never executed.
//
// Each policy below gets a positive assertion through the admin session AND
// the same operation through a GS session, which must be refused. The pairing
// is the point: a policy rewritten to `using (true)` passes every
// positive-only assertion in this file, and only the GS half notices.
//
// Unlike the GS suite above, this one creates its own rows -- an admin with no
// writes is not an admin -- so it owns a teardown. Anything it cannot reach
// from an authenticated session (auth users, credential_access_log rows) is
// listed in tests/rls-teardown.sql.
// ---------------------------------------------------------------------------
describe.skipIf(!adminConfigured)('RLS as an admin session', () => {
  let admin: SupabaseClient
  let gs: SupabaseClient
  let adminUserId: string
  let gsUserId: string
  let projectId: string
  let stageId: string
  let workId: string
  let deckId: string
  let cellId: string
  let zoneId: string

  beforeAll(async () => {
    admin = createClient(url!, anon!, { auth: { persistSession: false } })
    const adminSignIn = await admin.auth.signInWithPassword({
      email: toAuthEmail(adminUsername!),
      password: adminPassword!,
    })
    expect(adminSignIn.error).toBeNull()
    adminUserId = adminSignIn.data.user!.id

    gs = createClient(url!, anon!, { auth: { persistSession: false } })
    const gsSignIn = await gs.auth.signInWithPassword({
      email: toAuthEmail(username!),
      password: password!,
    })
    expect(gsSignIn.error).toBeNull()
    gsUserId = gsSignIn.data.user!.id

    // Residue from a crashed earlier run would collide with projects.code's
    // unique constraint. Deleting the project cascades to its stages, decks,
    // guides, cells, zones, zone_cells and memberships, so this one statement
    // clears the whole spine.
    const cleared = await admin.from('projects').delete().in('code', [ADMIN_SPINE_CODE, ADMIN_SCRATCH_CODE])
    expect(cleared.error).toBeNull()

    // The spine every per-policy test below hangs its own rows off. These
    // inserts are themselves admin-only writes, so a broken policy fails
    // setup rather than producing a confusing cascade of assertion failures.
    const project = await admin
      .from('projects')
      .insert({ name: 'RLS Admin Spine', code: ADMIN_SPINE_CODE })
      .select('id')
      .single()
    expect(project.error).toBeNull()
    projectId = project.data!.id

    // The deck first: since 0018 a stage hangs off a deck, not a project.
    const deck = await admin
      .from('decks')
      .insert({ project_id: projectId, seq: 1, name: 'Admin Deck', code: 'XD', total_area_m2: 100 })
      .select('id')
      .single()
    expect(deck.error).toBeNull()
    deckId = deck.data!.id

    // Since 0024 a stage belongs to a (work, deck): one bays work at weight 1,
    // the deck in it at weight 1.
    const work = await admin
      .from('works')
      .insert({ project_id: projectId, seq: 1, name: 'Admin Work', kind: 'bays', weight: 1, counts: true })
      .select('id')
      .single()
    expect(work.error).toBeNull()
    workId = work.data!.id
    const workDeck = await admin.from('work_decks').insert({ work_id: workId, deck_id: deckId, weight: 1 })
    expect(workDeck.error).toBeNull()

    stageId = randomUUID()
    const stage = await saveSteps(admin, workId, deckId, [
      { id: stageId, name: 'Admin Coat 1', color: '#1677ff', weight: 1 },
    ])
    expect(stage.error).toBeNull()

    // The left half: the save_layout_cells case draws a second bay beside it.
    cellId = await seedBay(admin, deckId, SPINE_BAY)

    const zone = await admin
      .from('zones')
      .insert({ deck_id: deckId, seq: 1, name: 'Admin Zone', stage_id: stageId })
      .select('id')
      .single()
    expect(zone.error).toBeNull()
    zoneId = zone.data!.id
  })

  afterAll(async () => {
    // Runs even when a test above fails. One delete per scratch project code;
    // everything this suite created hangs off one of the two and goes with it.
    if (!admin) return
    const removed = await admin.from('projects').delete().in('code', [ADMIN_SPINE_CODE, ADMIN_SCRATCH_CODE])
    expect(removed.error).toBeNull()
    const survivors = await admin.from('projects').select('code').in('code', [ADMIN_SPINE_CODE, ADMIN_SCRATCH_CODE])
    expect(survivors.data ?? []).toEqual([])
  })

  it('duplicate_deck (0029): copies the row, guides and cells for an admin, and refuses a GS', async () => {
    // A guide on the source first, so the copy has one to carry.
    const guide = await admin
      .from('deck_guides')
      .insert({ deck_id: deckId, axis: 'x', pos: 0.5, offset_mm: 1200, label: 'B' })
    expect(guide.error).toBeNull()

    const copied = await admin.rpc('duplicate_deck', { src: deckId, new_name: 'Admin Deck (bản sao)', new_code: 'XD-2' })
    expect(copied.error).toBeNull()
    const newId = copied.data as string
    expect(typeof newId).toBe('string')
    expect(newId).not.toBe(deckId)

    const row = await admin
      .from('decks')
      .select('project_id, seq, name, code, total_area_m2, image_path')
      .eq('id', newId)
      .single()
    expect(row.data).toMatchObject({
      project_id: projectId, seq: 2, name: 'Admin Deck (bản sao)', code: 'XD-2', image_path: null,
    })
    expect(Number(row.data?.total_area_m2)).toBe(100)

    const guides = await admin.from('deck_guides').select('axis, pos, label').eq('deck_id', newId)
    expect(guides.data).toEqual([{ axis: 'x', pos: 0.5, label: 'B' }])
    const cells = await admin.from('cells').select('id, code, area_m2').eq('deck_id', newId)
    expect(cells.data?.map((c) => c.code)).toEqual(['R1C1'])
    expect(cells.data?.[0].id).not.toBe(cellId)
    // Nothing recorded on the copy: no stages, no states, no zones.
    expect((await admin.from('deck_stages').select('id').eq('deck_id', newId)).data).toEqual([])
    expect((await admin.from('cell_states').select('cell_id').eq('deck_id', newId)).data).toEqual([])
    expect((await admin.from('zones').select('id').eq('deck_id', newId)).data).toEqual([])

    const refused = await gs.rpc('duplicate_deck', { src: deckId, new_name: 'x', new_code: 'XD-3' })
    expect(refused.error).not.toBeNull()
    expect(refused.error?.message).toMatch(/admin/i)
    expect((await admin.from('decks').select('id').eq('code', 'XD-3')).data).toEqual([])
  })

  it('projects_admin_all: creates, reads, renames and deletes a project no GS can see', async () => {
    const created = await admin
      .from('projects')
      .insert({ name: 'RLS Admin Scratch', code: ADMIN_SCRATCH_CODE })
      .select('id')
      .single()
    expect(created.error).toBeNull()
    const scratchId = created.data!.id

    // Reading RLSD is the discriminating half. The admin holds no
    // project_members row at all, so projects_member_read can never return it
    // -- only projects_admin_all can. The GS suite above asserts the same
    // session sees exactly ['RLSA'].
    const seen = await admin.from('projects').select('code').in('code', [ADMIN_SCRATCH_CODE, 'RLSD'])
    expect(seen.error).toBeNull()
    expect((seen.data ?? []).map((p) => p.code).sort()).toEqual(['RLSD', ADMIN_SCRATCH_CODE])

    const renamed = await admin
      .from('projects')
      .update({ name: 'RLS Admin Scratch Renamed' })
      .eq('id', scratchId)
      .select('name')
      .single()
    expect(renamed.error).toBeNull()
    expect(renamed.data?.name).toBe('RLS Admin Scratch Renamed')

    // Negative control, same row: the GS can neither see it nor rename it.
    const gsRead = await gs.from('projects').select('id').eq('id', scratchId)
    expect(gsRead.error).toBeNull()
    expect(gsRead.data ?? []).toEqual([])

    // No UPDATE policy applies to a GS on projects, so Postgres filters the
    // row out of the statement's view: zero rows, error null. The read-back
    // through the admin session is what proves nothing changed.
    const gsRename = await gs
      .from('projects')
      .update({ name: 'hijacked by a GS' })
      .eq('id', scratchId)
      .select('name')
    expect(gsRename.error).toBeNull()
    expect(gsRename.data ?? []).toEqual([])
    const afterGs = await admin.from('projects').select('name').eq('id', scratchId).single()
    expect(afterGs.data?.name).toBe('RLS Admin Scratch Renamed')

    const deleted = await admin.from('projects').delete().eq('id', scratchId).select('id')
    expect(deleted.error).toBeNull()
    expect((deleted.data ?? []).length).toBe(1)
  })

  it('save_layout_stages (0065): adds, reweights and removes a stage no GS can see, and nobody writes directly', async () => {
    const first = { id: stageId, name: 'Admin Coat 1', color: '#1677ff', weight: 0.5 }
    const second = { id: randomUUID(), name: 'Admin Coat 2', color: '#52c41a', weight: 0.5 }
    const id = second.id
    expect((await saveSteps(admin, workId, deckId, [first, second])).error).toBeNull()

    const read = await admin.from('deck_stages').select('name, weight').eq('id', id).single()
    expect(read.error).toBeNull()
    expect(read.data?.name).toBe('Admin Coat 2')

    const reweighted = await saveSteps(admin, workId, deckId, [
      { ...first, weight: 0.75 }, { ...second, weight: 0.25 },
    ])
    expect(reweighted.error).toBeNull()

    const gsRead = await gs.from('deck_stages').select('id').eq('id', id)
    expect(gsRead.error).toBeNull()
    expect(gsRead.data ?? []).toEqual([])

    // The function refuses the GS before it looks at the drawing; the table
    // refuses everybody, which is what a 5.0.0 tab's save now meets.
    const gsSave = await gs.rpc('save_layout_stages', { p_work: workId, p_layout: randomUUID(), p_stages: [first] })
    expect(gsSave.error?.code).toBe('42501')
    for (const client of [gs, admin]) {
      const update = await client.from('deck_stages').update({ weight: 1 }).eq('id', id)
      expect(update.error?.code).toBe('42501')
      const remove = await client.from('deck_stages').delete().eq('id', id)
      expect(remove.error?.code).toBe('42501')
    }
    const after = await admin.from('deck_stages').select('weight').eq('id', id).single()
    expect(Number(after.data?.weight)).toBe(0.25)

    expect((await saveSteps(admin, workId, deckId, [{ ...first, weight: 1 }])).error).toBeNull()
    const left = await admin.from('deck_stages').select('id').eq('work_id', workId).eq('deck_id', deckId)
    expect(left.data).toEqual([{ id: stageId }])
  })

  it('stage_plans_admin_all: creates, reads, moves and deletes a KPI window no GS can see (0033)', async () => {
    const created = await admin
      .from('stage_plans')
      .insert({
        stage_id: stageId, work_id: workId, deck_id: deckId,
        start_date: '2026-09-01', end_date: '2026-09-12', planned_area_m2: 3300,
      })
      .select('stage_id, start_date, end_date, planned_area_m2')
      .single()
    expect(created.error).toBeNull()
    expect(created.data?.start_date).toBe('2026-09-01')
    expect(Number(created.data?.planned_area_m2)).toBe(3300)

    try {
      const moved = await admin
        .from('stage_plans')
        .update({ end_date: '2026-09-20' })
        .eq('stage_id', stageId)
        .select('end_date')
        .single()
      expect(moved.error).toBeNull()
      expect(moved.data?.end_date).toBe('2026-09-20')

      // Clearing the override back to "let the system compute it" (RV5-23) is
      // a write of NULL, not of 0. If PostgREST or the column ever stopped
      // admitting it, the admin could no longer undo an override.
      const cleared = await admin
        .from('stage_plans')
        .update({ planned_area_m2: null })
        .eq('stage_id', stageId)
        .select('planned_area_m2')
        .single()
      expect(cleared.error).toBeNull()
      expect(cleared.data?.planned_area_m2).toBeNull()

      // The window check refuses an inverted window. Exercised here rather
      // than in the migration's DO block, which has no real coat to hang a
      // probe row off (see 0033's comment).
      const inverted = await admin
        .from('stage_plans')
        .update({ start_date: '2026-09-25' })
        .eq('stage_id', stageId)
      expect(inverted.error).not.toBeNull()

      // The denormalised pair may not lie: stage_plans_assert_consistent
      // refuses a row claiming a work the coat does not belong to.
      const lying = await admin
        .from('stage_plans')
        .update({ work_id: ABSENT_PROJECT_ID })
        .eq('stage_id', stageId)
      expect(lying.error).not.toBeNull()

      // The GS is not a member of this project at all, so the row is invisible
      // and unwritable. Without this half, `using (true)` would pass above.
      const gsRead = await gs.from('stage_plans').select('stage_id').eq('stage_id', stageId)
      expect(gsRead.error).toBeNull()
      expect(gsRead.data ?? []).toEqual([])

      const gsWrite = await gs
        .from('stage_plans')
        .update({ end_date: '2027-01-01' })
        .eq('stage_id', stageId)
        .select('end_date')
      expect(gsWrite.error).toBeNull()
      expect(gsWrite.data ?? []).toEqual([])
      const afterGs = await admin.from('stage_plans').select('end_date').eq('stage_id', stageId).single()
      expect(afterGs.data?.end_date).toBe('2026-09-20')
    } finally {
      const removed = await admin.from('stage_plans').delete().eq('stage_id', stageId).select('stage_id')
      expect(removed.error).toBeNull()
      expect((removed.data ?? []).length).toBe(1)
    }
  })

  it('works_admin_all: deletes a work whose bays carry states, and the log keeps no orphan', async () => {
    // Found on dev: the cascade works -> deck_stages fires
    // log_stage_deletion_on_cells while the work row is already gone, and the
    // "back to not started" event it wrote carried a work_id no longer in
    // works -- the delete failed on the FK, so no work with recorded bays
    // could ever be removed. 0026 logs only while the work still exists.
    const work = await admin
      .from('works')
      .insert({ project_id: projectId, seq: 2, name: 'Admin Side Work', kind: 'bays', weight: 0, counts: false })
      .select('id')
      .single()
    expect(work.error).toBeNull()
    const sideWorkId = work.data!.id
    expect((await admin.from('work_decks').insert({ work_id: sideWorkId, deck_id: deckId, weight: 1 })).error).toBeNull()
    const sideStageId = randomUUID()
    const stage = await saveSteps(admin, sideWorkId, deckId, [
      { id: sideStageId, name: 'Side Coat', color: '#8b5cf6', weight: 1 },
    ])
    expect(stage.error).toBeNull()
    const recorded = await admin
      .from('cell_states')
      .insert({ cell_id: cellId, work_id: sideWorkId, deck_id: deckId, stage_id: sideStageId })
    expect(recorded.error).toBeNull()

    const deleted = await admin.from('works').delete().eq('id', sideWorkId).select('id')
    expect(deleted.error).toBeNull()
    expect((deleted.data ?? []).length).toBe(1)

    // The states went with the work. Its history stays: the one event the
    // recording wrote keeps the work's name with work_id set null by the FK,
    // and the deletion itself wrote nothing -- a "back to not started" for a
    // work that no longer exists is not a move anybody made.
    const states = await admin.from('cell_states').select('cell_id').eq('work_id', sideWorkId)
    expect(states.data ?? []).toEqual([])
    const history = await admin
      .from('cell_events')
      .select('work_name, to_stage_name')
      .eq('cell_id', cellId)
      .eq('work_name', 'Admin Side Work')
    expect(history.error).toBeNull()
    expect(history.data).toEqual([{ work_name: 'Admin Side Work', to_stage_name: 'Side Coat' }])
  })

  it("project_members_admin_all: reads another user's membership and manages its own", async () => {
    // The discriminating read: rlstest-gs's RLSA membership is somebody
    // else's row, so project_members_self_read (user_id = auth.uid()) cannot
    // return it to this session. Only project_members_admin_all can.
    const otherUsersRow = await admin
      .from('project_members')
      .select('project_id, user_id')
      .eq('user_id', gsUserId)
    expect(otherUsersRow.error).toBeNull()
    expect((otherUsersRow.data ?? []).length).toBe(1)

    const created = await admin
      .from('project_members')
      .insert({ project_id: projectId, user_id: adminUserId })
      .select('project_id')
    expect(created.error).toBeNull()
    expect((created.data ?? []).length).toBe(1)

    // Negative control, same row: the GS sees only its own memberships. It
    // must not see the one the admin just made for a different user id.
    const gsRead = await gs.from('project_members').select('project_id, user_id')
    expect(gsRead.error).toBeNull()
    expect((gsRead.data ?? []).every((row) => row.user_id === gsUserId)).toBe(true)
    expect((gsRead.data ?? []).some((row) => row.project_id === projectId)).toBe(false)

    const deleted = await admin
      .from('project_members')
      .delete()
      .eq('project_id', projectId)
      .eq('user_id', adminUserId)
      .select('project_id')
    expect(deleted.error).toBeNull()
    expect((deleted.data ?? []).length).toBe(1)
  })

  it('decks_admin_all: creates, reads, renames and deletes a deck no GS can see', async () => {
    const created = await admin
      .from('decks')
      .insert({ project_id: projectId, seq: 2, name: 'Admin Deck 2', code: 'XD2', total_area_m2: 50 })
      .select('id')
      .single()
    expect(created.error).toBeNull()
    const id = created.data!.id

    const read = await admin.from('decks').select('code').eq('id', id).single()
    expect(read.error).toBeNull()
    expect(read.data?.code).toBe('XD2')

    const renamed = await admin.from('decks').update({ name: 'Admin Deck 2b' }).eq('id', id).select('name').single()
    expect(renamed.error).toBeNull()
    expect(renamed.data?.name).toBe('Admin Deck 2b')

    const gsRead = await gs.from('decks').select('id').eq('id', id)
    expect(gsRead.error).toBeNull()
    expect(gsRead.data ?? []).toEqual([])

    const gsWrite = await gs.from('decks').update({ name: 'hijacked by a GS' }).eq('id', id).select('name')
    expect(gsWrite.error).toBeNull()
    expect(gsWrite.data ?? []).toEqual([])
    const afterGs = await admin.from('decks').select('name').eq('id', id).single()
    expect(afterGs.data?.name).toBe('Admin Deck 2b')

    const deleted = await admin.from('decks').delete().eq('id', id).select('id')
    expect(deleted.error).toBeNull()
    expect((deleted.data ?? []).length).toBe(1)
  })

  it('deck_guides_admin_all: creates, reads, moves and deletes a guide no GS can see', async () => {
    const created = await admin
      .from('deck_guides')
      .insert({ deck_id: deckId, axis: 'x', pos: 0.25, offset_mm: 250, label: 'admin guide' })
      .select('id')
      .single()
    expect(created.error).toBeNull()
    const id = created.data!.id

    const read = await admin.from('deck_guides').select('label').eq('id', id).single()
    expect(read.error).toBeNull()
    expect(read.data?.label).toBe('admin guide')

    const moved = await admin
      .from('deck_guides')
      .update({ offset_mm: 375 })
      .eq('id', id)
      .select('offset_mm')
      .single()
    expect(moved.error).toBeNull()
    expect(Number(moved.data?.offset_mm)).toBe(375)

    const gsRead = await gs.from('deck_guides').select('id').eq('id', id)
    expect(gsRead.error).toBeNull()
    expect(gsRead.data ?? []).toEqual([])

    const gsWrite = await gs.from('deck_guides').update({ offset_mm: 0 }).eq('id', id).select('offset_mm')
    expect(gsWrite.error).toBeNull()
    expect(gsWrite.data ?? []).toEqual([])
    const afterGs = await admin.from('deck_guides').select('offset_mm').eq('id', id).single()
    expect(Number(afterGs.data?.offset_mm)).toBe(375)

    const deleted = await admin.from('deck_guides').delete().eq('id', id).select('id')
    expect(deleted.error).toBeNull()
    expect((deleted.data ?? []).length).toBe(1)
  })

  it('save_layout_cells (0063, 0064): adds, reshapes and removes a bay no GS can see, and nobody writes directly', async () => {
    const second = { code: 'R2C2', x: 0.5, y: 0.5, w: 0.25, h: 0.25, qty: 25 }
    const created = await saveBays(admin, deckId, [SPINE_BAY, second])
    expect(created.error).toBeNull()
    expect(created.data).toEqual({ inserted: 1, updated: 0, deleted: 0 })

    const read = await admin.from('cells').select('id').eq('deck_id', deckId).eq('code', 'R2C2').single()
    expect(read.error).toBeNull()
    const id = read.data!.id

    const reshaped = await saveBays(admin, deckId, [SPINE_BAY, { ...second, w: 0.5, qty: 30 }])
    expect(reshaped.error).toBeNull()
    expect(reshaped.data).toEqual({ inserted: 0, updated: 1, deleted: 0 })

    const gsRead = await gs.from('cells').select('id').eq('id', id)
    expect(gsRead.error).toBeNull()
    expect(gsRead.data ?? []).toEqual([])

    // The function refuses a GS on a drawing the admin did not open to it; the
    // table refuses everybody, the admin's own session included.
    const gsSave = await gs.rpc('save_layout_cells', { p_layout: await layoutOf(admin, deckId), p_cells: [] })
    expect(gsSave.error?.code).toBe('42501')
    for (const client of [gs, admin]) {
      const insert = await client
        .from('cells')
        .insert({ deck_id: deckId, code: 'R3C3', x: 0.5, y: 0, w: 0.1, h: 0.1, area_m2: 1 })
      expect(insert.error?.code).toBe('42501')
      const update = await client.from('cells').update({ area_m2: 1 }).eq('id', id)
      expect(update.error?.code).toBe('42501')
      const remove = await client.from('cells').delete().eq('id', id)
      expect(remove.error?.code).toBe('42501')
    }
    const after = await admin.from('cells').select('w, area_m2').eq('id', id).single()
    expect(Number(after.data?.w)).toBe(0.5)
    expect(Number(after.data?.area_m2)).toBe(30)

    const removed = await saveBays(admin, deckId, [SPINE_BAY])
    expect(removed.error).toBeNull()
    expect(removed.data).toEqual({ inserted: 0, updated: 0, deleted: 1 })
    const left = await admin.from('cells').select('id').eq('deck_id', deckId)
    expect(left.data).toEqual([{ id: cellId }])
  })

  it('zones_admin_all: creates, reads, renames and deletes a zone no GS can see', async () => {
    const created = await admin
      .from('zones')
      .insert({ deck_id: deckId, seq: 2, name: 'Admin Zone 2', stage_id: stageId })
      .select('id')
      .single()
    expect(created.error).toBeNull()
    const id = created.data!.id

    const read = await admin.from('zones').select('name').eq('id', id).single()
    expect(read.error).toBeNull()
    expect(read.data?.name).toBe('Admin Zone 2')

    const renamed = await admin.from('zones').update({ name: 'Admin Zone 2b' }).eq('id', id).select('name').single()
    expect(renamed.error).toBeNull()
    expect(renamed.data?.name).toBe('Admin Zone 2b')

    const gsRead = await gs.from('zones').select('id').eq('id', id)
    expect(gsRead.error).toBeNull()
    expect(gsRead.data ?? []).toEqual([])

    const gsWrite = await gs.from('zones').update({ name: 'hijacked by a GS' }).eq('id', id).select('name')
    expect(gsWrite.error).toBeNull()
    expect(gsWrite.data ?? []).toEqual([])
    const afterGs = await admin.from('zones').select('name').eq('id', id).single()
    expect(afterGs.data?.name).toBe('Admin Zone 2b')

    const deleted = await admin.from('zones').delete().eq('id', id).select('id')
    expect(deleted.error).toBeNull()
    expect((deleted.data ?? []).length).toBe(1)
  })

  it('zone_cells_admin_all: creates, reads and deletes a membership a GS can neither see nor forge', async () => {
    const created = await admin
      .from('zone_cells')
      .insert({ zone_id: zoneId, cell_id: cellId })
      .select('zone_id')
    expect(created.error).toBeNull()
    expect((created.data ?? []).length).toBe(1)

    const read = await admin.from('zone_cells').select('zone_id, cell_id').eq('zone_id', zoneId)
    expect(read.error).toBeNull()
    expect((read.data ?? []).length).toBe(1)

    const gsRead = await gs.from('zone_cells').select('zone_id').eq('zone_id', zoneId)
    expect(gsRead.error).toBeNull()
    expect(gsRead.data ?? []).toEqual([])

    // zone_cells has no column worth updating, so the GS write half is an
    // INSERT. No INSERT policy applies to a non-admin, and unlike an UPDATE
    // an insert cannot be silently filtered to zero rows -- it is refused.
    const gsInsert = await gs.from('zone_cells').insert({ zone_id: zoneId, cell_id: cellId })
    expect(gsInsert.error).not.toBeNull()
    expect(gsInsert.error!.code).toBe('42501')

    const deleted = await admin
      .from('zone_cells')
      .delete()
      .eq('zone_id', zoneId)
      .eq('cell_id', cellId)
      .select('zone_id')
    expect(deleted.error).toBeNull()
    expect((deleted.data ?? []).length).toBe(1)
  })

  it("profiles_admin_all: reads every profile and writes another user's", async () => {
    // profiles_self_read is SELECT-only and scoped to id = auth.uid(), so
    // seeing rlstest-gs's row at all is only possible through
    // profiles_admin_all. The GS suite asserts the same query returns exactly
    // ['rlstest-gs'] for a GS session.
    const all = await admin.from('profiles').select('id, username, full_name')
    expect(all.error).toBeNull()
    const usernames = (all.data ?? []).map((p) => p.username)
    expect(usernames).toContain(username)
    expect(usernames).toContain(adminUsername)

    const target = (all.data ?? []).find((p) => p.username === username)!
    const originalFullName = target.full_name as string
    try {
      const written = await admin
        .from('profiles')
        .update({ full_name: throwawayName('RLS admin write probe') })
        .eq('id', target.id)
        .select('full_name')
        .single()
      expect(written.error).toBeNull()
      expect(written.data?.full_name).toBe(throwawayName('RLS admin write probe'))

      // Negative control, mirrored: the GS cannot write the admin's profile.
      // (The GS suite already proves it cannot escalate its own.)
      const gsWrite = await gs
        .from('profiles')
        .update({ full_name: 'hijacked by a GS' })
        .eq('id', adminUserId)
        .select('full_name')
      expect(gsWrite.error).toBeNull()
      expect(gsWrite.data ?? []).toEqual([])
    } finally {
      // full_name is display-only, but rlstest-gs is a shared fixture: leave
      // it exactly as found even when an assertion above throws.
      const restored = await admin
        .from('profiles')
        .update({ full_name: originalFullName })
        .eq('id', target.id)
        .select('full_name')
        .single()
      expect(restored.error).toBeNull()
      expect(restored.data?.full_name).toBe(originalFullName)
    }
  })

  it('cell_events_admin_read: reads an event from a project it is not a member of, and still cannot forge one', async () => {
    // The fixture event on the denied deck. The GS suite asserts this exact
    // filter returns [] for a GS session, and the admin holds no membership
    // anywhere, so cell_events_member_read cannot supply it either.
    const seen = await admin.from('cell_events').select('id, to_stage_name').eq('to_stage_name', 'RLS Denied Coat')
    expect(seen.error).toBeNull()
    expect((seen.data ?? []).length).toBeGreaterThanOrEqual(1)

    const gsSeen = await gs.from('cell_events').select('id').eq('to_stage_name', 'RLS Denied Coat')
    expect(gsSeen.error).toBeNull()
    expect(gsSeen.data ?? []).toEqual([])

    // Append-only by system: 0008 revoked INSERT/UPDATE/DELETE from both anon
    // and authenticated, so the denial is a grant failure (42501) for the
    // admin exactly as it is for the GS. Being an admin buys a read here, not
    // a write -- an audit trail its own reader can forge is not an audit
    // trail. Note this is one of the two tables where admin and GS agree.
    const adminForge = await admin
      .from('cell_events')
      .insert({ cell_id: cellId, to_stage_name: 'forged by the admin' })
    expect(adminForge.error).not.toBeNull()
    expect(adminForge.error!.code).toBe('42501')

    const gsForge = await gs
      .from('cell_events')
      .insert({ cell_id: cellId, to_stage_name: 'forged by a GS' })
    expect(gsForge.error).not.toBeNull()
    expect(gsForge.error!.code).toBe('42501')
  })

  it('credential_log_admin_read: reads the access log, and still cannot read gs_credentials', async () => {
    // The asymmetry at the centre of the credential design. The admin may see
    // WHO read a password and WHEN (tests/rls-fixtures.sql seeds one such
    // row, so this is not an empty-table pass) ...
    const log = await admin.from('credential_access_log').select('id, admin_id, target_user_id')
    expect(log.error).toBeNull()
    expect((log.data ?? []).length).toBeGreaterThanOrEqual(1)

    const gsLog = await gs.from('credential_access_log').select('id')
    expect(gsLog.error).toBeNull()
    expect(gsLog.data ?? []).toEqual([])

    // ... and may not see the passwords themselves from a browser session,
    // not even as an admin. gs_credentials has zero policies AND no grant for
    // authenticated (0007), so this is refused at the grant check before RLS
    // is consulted -- 42501, not an empty result set. Reading a password
    // requires the Edge Function, which holds the service key and writes the
    // log row above. tests/rls-fixtures.sql seeds a gs_credentials row, so
    // the table is not merely empty.
    const creds = await admin.from('gs_credentials').select('user_id')
    expect(creds.error?.code).toBe('42501')
    expect(creds.data).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// The admin-users Edge Function. Before this suite it had never had a single
// path executed from a test -- only curl by hand.
//
// This is the one surface that can read a GS password, so the paths that
// matter most are the ones that refuse: an inactive admin, a GS session, a
// malformed body. The happy paths matter too, because a create that half
// succeeds leaves a real auth user behind.
//
// Every call here goes through supabase-js `functions.invoke` with a real
// session JWT, so the request shape is the app's. It is NOT a browser: node's
// fetch does not enforce CORS, so nothing in this file exercises the
// function's CORS layer or its OPTIONS preflight. That remains unproven.
// ---------------------------------------------------------------------------
describe.skipIf(!adminConfigured)('admin-users Edge Function', () => {
  let admin: SupabaseClient
  let gs: SupabaseClient
  let adminUserId: string
  let gsUserId: string
  let projectId: string

  // The throwaway GS account the four happy paths walk through, in order.
  let efUserId: string
  let efUsername: string
  let efPassword: string

  beforeAll(async () => {
    admin = createClient(url!, anon!, { auth: { persistSession: false } })
    const adminSignIn = await admin.auth.signInWithPassword({
      email: toAuthEmail(adminUsername!),
      password: adminPassword!,
    })
    expect(adminSignIn.error).toBeNull()
    adminUserId = adminSignIn.data.user!.id

    gs = createClient(url!, anon!, { auth: { persistSession: false } })
    const gsSignIn = await gs.auth.signInWithPassword({
      email: toAuthEmail(username!),
      password: password!,
    })
    expect(gsSignIn.error).toBeNull()
    gsUserId = gsSignIn.data.user!.id

    const cleared = await admin.from('projects').delete().eq('code', EF_PROJECT_CODE)
    expect(cleared.error).toBeNull()

    const project = await admin
      .from('projects')
      .insert({ name: 'RLS EdgeFn Scratch', code: EF_PROJECT_CODE })
      .select('id')
      .single()
    expect(project.error).toBeNull()
    projectId = project.data!.id

    efUsername = throwawayUsername('gs')
    efPassword = throwawayPassword()
  })

  afterAll(async () => {
    // Runs even when a test above fails, and removes everything an
    // authenticated admin session can reach: the scratch project, and with it
    // (by cascade) any project_members row left pointing at it.
    //
    // Two kinds of residue are deliberately NOT removed here, because no
    // authenticated session can:
    //   - the auth.users rows `create` made. Nothing in the API deletes an
    //     auth user; only the service key or `postgres` can.
    //   - the credential_access_log rows `reveal` wrote. 0008 revoked
    //     INSERT/UPDATE/DELETE on that table from `authenticated` precisely so
    //     that its own reader cannot edit it -- which includes this suite.
    // Both are removed by tests/rls-teardown.sql, which must delete the log
    // rows FIRST: credential_access_log.target_user_id is ON DELETE SET NULL
    // (0003), so dropping the profile row first would null the only column
    // that identifies those rows as this suite's. That ordering is also why
    // the rlstest-ef-% profiles are left standing here rather than deleted.
    if (!admin) return
    const removed = await admin.from('projects').delete().eq('code', EF_PROJECT_CODE)
    expect(removed.error).toBeNull()
  })

  it('create: makes a real GS account, its profile and its membership', async () => {
    const result = await invokeAdminUsers(admin, {
      action: 'create',
      username: efUsername,
      fullName: throwawayName('RLS Edge Function Throwaway'),
      password: efPassword,
      projectId,
    })
    expect(result.status).toBe(200)
    expect(typeof result.body.userId).toBe('string')
    efUserId = result.body.userId as string

    const profile = await admin
      .from('profiles')
      .select('username, full_name, role, active')
      .eq('id', efUserId)
      .single()
    expect(profile.error).toBeNull()
    expect(profile.data?.username).toBe(efUsername)
    expect(profile.data?.role).toBe('gs')
    expect(profile.data?.active).toBe(true)

    const membership = await admin.from('project_members').select('project_id').eq('user_id', efUserId)
    expect(membership.error).toBeNull()
    expect((membership.data ?? []).map((m) => m.project_id)).toEqual([projectId])
  })

  it('reveal: returns the stored password and writes the access log row', async () => {
    expect(efUserId).toBeTruthy()

    const result = await invokeAdminUsers(admin, { action: 'reveal', userId: efUserId })
    expect(result.status).toBe(200)
    // The whole point of the feature: the ciphertext round-trips to exactly
    // the password `create` was given. Compared without printing either side.
    expectSecretEquals(result.body.password, efPassword)

    // The log is the only record of who read what, so a reveal that does not
    // write one is a reveal that did not happen. Reading it back here also
    // exercises credential_log_admin_read against a row the function wrote
    // rather than one the fixture seeded.
    const log = await admin
      .from('credential_access_log')
      .select('id, admin_id, target_user_id')
      .eq('target_user_id', efUserId)
    expect(log.error).toBeNull()
    expect((log.data ?? []).length).toBe(1)
    expect(log.data![0].admin_id).toBe(adminUserId)

    const gsLog = await gs.from('credential_access_log').select('id').eq('target_user_id', efUserId)
    expect(gsLog.error).toBeNull()
    expect(gsLog.data ?? []).toEqual([])
  })

  it('set-password: changes the real password and the stored ciphertext together', async () => {
    expect(efUserId).toBeTruthy()
    const nextPassword = throwawayPassword()

    const result = await invokeAdminUsers(admin, {
      action: 'set-password',
      userId: efUserId,
      password: nextPassword,
    })
    expect(result.status).toBe(200)
    expect(result.body.ok).toBe(true)

    // Both halves, because the failure mode this action's ordering exists to
    // prevent is exactly the two disagreeing: a supervisor locked out of an
    // account whose password the admin can no longer look up. So assert the
    // account really signs in with the new value AND that reveal returns it.
    const asUser = createClient(url!, anon!, { auth: { persistSession: false } })
    const signIn = await asUser.auth.signInWithPassword({
      email: toAuthEmail(efUsername),
      password: nextPassword,
    })
    expect(signIn.error).toBeNull()
    expect(signIn.data.session).not.toBeNull()
    await asUser.auth.signOut()

    const revealed = await invokeAdminUsers(admin, { action: 'reveal', userId: efUserId })
    expect(revealed.status).toBe(200)
    expectSecretEquals(revealed.body.password, nextPassword)
    efPassword = nextPassword
  })

  it('rename: moves the login name on both the auth side and the profile', async () => {
    // Feedback Rv2 item 1a. The account signs in under the new name with the
    // password it already had, and the old name is gone.
    expect(efUserId).toBeTruthy()
    const nextUsername = throwawayUsername('renamed')

    const bad = await invokeAdminUsers(admin, { action: 'rename', userId: efUserId, username: 'Bad Name!' })
    expect(bad.status).toBe(400)

    const result = await invokeAdminUsers(admin, { action: 'rename', userId: efUserId, username: nextUsername })
    expect(result.status).toBe(200)

    const profile = await admin.from('profiles').select('username').eq('id', efUserId).single()
    expect(profile.data?.username).toBe(nextUsername)

    const asUser = createClient(url!, anon!, { auth: { persistSession: false } })
    const signIn = await asUser.auth.signInWithPassword({
      email: toAuthEmail(nextUsername),
      password: efPassword,
    })
    expect(signIn.error).toBeNull()
    await asUser.auth.signOut()
    const oldName = createClient(url!, anon!, { auth: { persistSession: false } })
    const refused = await oldName.auth.signInWithPassword({
      email: toAuthEmail(efUsername),
      password: efPassword,
    })
    expect(refused.error).not.toBeNull()
    efUsername = nextUsername

    // Taken by the fixture GS: refused, and the account is untouched.
    const clash = await invokeAdminUsers(admin, { action: 'rename', userId: efUserId, username: username! })
    expect(clash.status).toBe(400)
    expect(String(clash.body.error)).toContain('đã có người dùng')
  })

  it('deactivate: bans the account and marks the profile inactive, keeping its memberships', async () => {
    expect(efUserId).toBeTruthy()

    const result = await invokeAdminUsers(admin, { action: 'deactivate', userId: efUserId })
    expect(result.status).toBe(200)
    expect(result.body.ok).toBe(true)

    const profile = await admin.from('profiles').select('active').eq('id', efUserId).single()
    expect(profile.error).toBeNull()
    expect(profile.data?.active).toBe(false)

    // Feedback Rv2 item 1d: a lock is reversible, so the projects stay.
    const membership = await admin.from('project_members').select('project_id').eq('user_id', efUserId)
    expect(membership.error).toBeNull()
    expect((membership.data ?? []).map((m) => m.project_id)).toEqual([projectId])

    // The ban is what stops a new sign-in. Asserted with the password that
    // demonstrably worked in the previous test, so a failure here is the ban
    // and not a wrong credential.
    const asUser = createClient(url!, anon!, { auth: { persistSession: false } })
    const signIn = await asUser.auth.signInWithPassword({
      email: toAuthEmail(efUsername),
      password: efPassword,
    })
    expect(signIn.error).not.toBeNull()
    expect(signIn.data.session).toBeNull()
  })

  it('reactivate: the locked account signs in again with the same memberships', async () => {
    expect(efUserId).toBeTruthy()
    const result = await invokeAdminUsers(admin, { action: 'reactivate', userId: efUserId })
    expect(result.status).toBe(200)

    const profile = await admin.from('profiles').select('active').eq('id', efUserId).single()
    expect(profile.data?.active).toBe(true)
    const asUser = createClient(url!, anon!, { auth: { persistSession: false } })
    const signIn = await asUser.auth.signInWithPassword({
      email: toAuthEmail(efUsername),
      password: efPassword,
    })
    expect(signIn.error).toBeNull()
    expect(signIn.data.session).not.toBeNull()
    await asUser.auth.signOut()
  })

  it('hide: locks and hides; unhide: shows again but stays locked', async () => {
    // Feedback Rv2 item 1e: never a delete. The profile row survives with its
    // id, so every cell_events.by still resolves to a name.
    expect(efUserId).toBeTruthy()
    const hidden = await invokeAdminUsers(admin, { action: 'hide', userId: efUserId })
    expect(hidden.status).toBe(200)
    let profile = await admin.from('profiles').select('active, hidden').eq('id', efUserId).single()
    expect(profile.data).toEqual({ active: false, hidden: true })

    const shown = await invokeAdminUsers(admin, { action: 'unhide', userId: efUserId })
    expect(shown.status).toBe(200)
    profile = await admin.from('profiles').select('active, hidden').eq('id', efUserId).single()
    expect(profile.data).toEqual({ active: false, hidden: false })
  })

  it('create: a viewer account gets the viewer role and a stored credential', async () => {
    const viewerUsername = throwawayUsername('viewer')
    const result = await invokeAdminUsers(admin, {
      action: 'create', username: viewerUsername, fullName: throwawayName('RLS Viewer Throwaway'),
      password: throwawayPassword(), projectId, role: 'viewer',
    })
    expect(result.status).toBe(200)
    const viewerId = result.body.userId as string
    const profile = await admin.from('profiles').select('role').eq('id', viewerId).single()
    expect(profile.data?.role).toBe('viewer')
    const cred = await invokeAdminUsers(admin, { action: 'reveal', userId: viewerId })
    expect(cred.status).toBe(200)

    const bogus = await invokeAdminUsers(admin, {
      action: 'create', username: throwawayUsername('bogus'), fullName: 'x',
      password: throwawayPassword(), projectId, role: 'admin',
    })
    expect(bogus.status).toBe(400)
  })

  it('refuses every managed action aimed at an admin account', async () => {
    for (const action of ['deactivate', 'reactivate', 'hide', 'unhide', 'set-password', 'rename']) {
      const result = await invokeAdminUsers(admin, {
        action, userId: adminUserId, password: throwawayPassword(), username: throwawayUsername('x'),
      })
      expect([action, result.status]).toEqual([action, 403])
    }
  })

  it('create: rolls the auth user back when a downstream insert fails, leaving no orphan', async () => {
    const orphanUsername = throwawayUsername('orphan')
    const orphanPassword = throwawayPassword()

    // The gs_credentials insert itself cannot be made to fail from a client:
    // its only constraints are a fresh primary key and a NOT NULL the function
    // always supplies. So the rollback is driven through the insert that CAN
    // fail -- project_members, on a project id that does not exist. That is
    // strictly the harder case for cleanup, because by then the auth user, the
    // profile AND the credential row all exist and all three must disappear.
    const result = await invokeAdminUsers(admin, {
      action: 'create',
      username: orphanUsername,
      fullName: throwawayName('RLS Edge Function Rollback Probe'),
      password: orphanPassword,
      projectId: ABSENT_PROJECT_ID,
    })
    expect(result.status).toBe(400)
    // The message names what failed in the admin's terms and NOT the table it
    // failed on. This assertion used to require the string 'project_members',
    // which pinned the schema leak in place: the function returned Postgres's
    // own text -- table and constraint names -- to the client on nine branches.
    // What the test is actually for is below: that the rollback ran.
    expect(String(result.body.error)).toContain('Không gán được dự án')
    expect(String(result.body.error)).not.toContain('project_members')

    // Two independent proofs that nothing survived. The profile is gone --
    // and since nothing in the function deletes a profile, its absence can
    // only be the auth.users cascade, i.e. the rollback's deleteUser ran ...
    const profile = await admin.from('profiles').select('id').eq('username', orphanUsername)
    expect(profile.error).toBeNull()
    expect(profile.data ?? []).toEqual([])

    // ... and the account cannot sign in. `create` sets email_confirm, so an
    // orphaned auth user would be a fully working login with no profile: this
    // assertion is the one that would catch a rollback that deleted the
    // profile but left the account.
    const asUser = createClient(url!, anon!, { auth: { persistSession: false } })
    const signIn = await asUser.auth.signInWithPassword({
      email: toAuthEmail(orphanUsername),
      password: orphanPassword,
    })
    expect(signIn.error).not.toBeNull()
    expect(signIn.data.session).toBeNull()
  })

  it('returns 400 Invalid JSON on a malformed body', async () => {
    // A raw string plus an explicit content-type, so supabase-js sends the
    // bytes verbatim instead of JSON.stringify-ing them into valid JSON.
    const result = await invokeAdminUsers(admin, '{"action": "reveal"', {
      'content-type': 'application/json',
    })
    expect(result.status).toBe(400)
    expect(result.body.error).toBe('Invalid JSON')
  })

  it('refuses a GS session with 403', async () => {
    // The negative control for every 200 above: the same function, the same
    // request shape, a non-admin JWT. 'probe-unknown-action' is deliberate --
    // an accepted caller gets 400 "Unknown action", so 403 here can only be
    // the admin gate and not a rejected payload.
    const result = await invokeAdminUsers(gs, { action: 'probe-unknown-action' })
    expect(result.status).toBe(403)
    expect(result.body.error).toBe('Forbidden')
  })

  // 20s, not the 5s default: this test makes three round trips against the live
  // project (flip the flag, invoke the function, restore through the admin
  // session) and it timed out at 5s once during Phase 3. A timeout here is an
  // environment signal, not a correctness one, and aborting it mid-way risks
  // skipping the restore in the `finally`.
  it('refuses an admin whose profile has been deactivated with 403', async () => {
    // is_admin() and callerAdminId both require profiles.active, so this is
    // the check that makes deactivating an admin actually revoke them. The
    // function returns a bare { error: 'Forbidden' } for both "not an admin"
    // and "admin but inactive", so the status code alone cannot show which
    // rule fired -- only these three rows, together, discriminate it:
    //
    //   rlstest-admin              role=admin, active=true  -> succeeds
    //     (every 200 elsewhere in this describe block)
    //   rlstest-gs                 role=gs,    active=true  -> 403
    //     ('refuses a GS session with 403', above)
    //   rlstest-gs, flipped        role=admin, active=false -> 403
    //     (this test)
    //
    // If profile.active were dropped from callerAdminId, all three rows would
    // still be green -- the role check alone would explain them -- so the
    // third row is the one that actually exercises the active check, and it
    // is written here rather than by deactivating rlstest-admin.
    //
    // Deactivating rlstest-admin itself is a trap: once active is false no
    // policy on profiles grants that session an UPDATE any more
    // (profiles_admin_all needs is_admin(); profiles_self_read is SELECT
    // only), so it cannot restore itself. The only fix is a second,
    // still-active admin session -- and for as long as that second account
    // exists, it can call `reveal` and read every GS password. That window is
    // the trade-off this design avoids entirely: no second account is ever
    // created. rlstest-gs is the subject instead, and the still-active
    // rlstest-admin fixture -- already a real, separate admin -- does the
    // restoring.
    //
    // Both columns move in the same UPDATE, so this row is never
    // simultaneously role='admin' and active=true. That also closes the read
    // side: is_admin() (supabase/migrations/0006_rls.sql) is `role = 'admin'
    // and active`, so for the entire time this row holds role='admin' its
    // active is false, and is_admin() for this session never once evaluates
    // true. There is no moment where rlstest-gs's RLS reads actually widen.
    const flipped = await admin
      .from('profiles')
      .update({ role: 'admin', active: false })
      .eq('id', gsUserId)
      .select('role, active')
      .single()
    expect(flipped.error).toBeNull()
    expect(flipped.data?.role).toBe('admin')
    expect(flipped.data?.active).toBe(false)

    try {
      const refused = await invokeAdminUsers(gs, { action: 'probe-unknown-action' })
      expect(refused.status).toBe(403)
      expect(refused.body.error).toBe('Forbidden')
    } finally {
      // Restored through rlstest-admin, which was never touched above and so
      // needs no precondition probe of its own -- unlike the rejected design,
      // this restore does not depend on the row under test being able to act
      // on itself, so it always works.
      const restored = await admin
        .from('profiles')
        .update({ role: 'gs', active: true })
        .eq('id', gsUserId)
        .select('role, active')
        .single()
      expect(restored.error).toBeNull()
      expect(restored.data?.role).toBe('gs')
      expect(restored.data?.active).toBe(true)
    }
  }, 20_000)
})

describe.skipIf(!adminConfigured)('0028: roles and permission per work', () => {
  let admin: SupabaseClient
  let scoped: SupabaseClient
  let projectId: string
  let deckId: string
  let cellId: string
  let work1: string
  let work2: string
  let stage1: string
  let stage2: string
  let scopedUserId: string

  beforeAll(async () => {
    admin = createClient(url!, anon!, { auth: { persistSession: false } })
    const adminSignIn = await admin.auth.signInWithPassword({
      email: toAuthEmail(adminUsername!),
      password: adminPassword!,
    })
    expect(adminSignIn.error).toBeNull()

    const cleared = await admin.from('projects').delete().eq('code', SCOPE_PROJECT_CODE)
    expect(cleared.error).toBeNull()
    const project = await admin
      .from('projects')
      .insert({ name: 'RLS Work Scope', code: SCOPE_PROJECT_CODE })
      .select('id')
      .single()
    expect(project.error).toBeNull()
    projectId = project.data!.id

    const deck = await admin
      .from('decks')
      .insert({ project_id: projectId, seq: 1, name: 'Scope Deck', code: 'WD', total_area_m2: 100 })
      .select('id')
      .single()
    expect(deck.error).toBeNull()
    deckId = deck.data!.id
    cellId = await seedBay(admin, deckId, { code: 'R1C1', x: 0, y: 0, w: 1, h: 1, qty: 100 })

    // Two works over the same deck, each with one stage, one zone and one tick
    // on the bay -- so every table the member policies narrow has a row on
    // each side of the line.
    const makeWork = async (seq: number, name: string) => {
      const work = await admin
        .from('works')
        .insert({ project_id: projectId, seq, name, kind: 'bays', weight: 0.5, counts: true })
        .select('id')
        .single()
      expect(work.error).toBeNull()
      const workId = work.data!.id as string
      expect((await admin.from('work_decks').insert({ work_id: workId, deck_id: deckId, weight: 1 })).error).toBeNull()
      const stageId = randomUUID()
      const stage = await saveSteps(admin, workId, deckId, [
        { id: stageId, name: `${name} Coat`, color: '#1677ff', weight: 1 },
      ])
      expect(stage.error).toBeNull()
      expect((await admin.from('zones').insert({ deck_id: deckId, seq: 1, name: `${name} Zone`, stage_id: stageId })).error).toBeNull()
      // A KPI plan window per coat (0033), so stage_plans has a row on each
      // side of the work line too and the read narrowing can be observed.
      expect((await admin.from('stage_plans').insert({
        stage_id: stageId, work_id: workId, deck_id: deckId,
        start_date: '2026-09-01', end_date: '2026-09-12',
      })).error).toBeNull()
      expect((await admin.from('cell_states').upsert(
        { cell_id: cellId, work_id: workId, deck_id: deckId, stage_id: stageId },
        { onConflict: 'cell_id,work_id' },
      )).error).toBeNull()
      return { workId, stageId }
    }
    ;({ workId: work1, stageId: stage1 } = await makeWork(1, 'Scope A'))
    ;({ workId: work2, stageId: stage2 } = await makeWork(2, 'Scope B'))

    // A throwaway GS in this project, through the real create action so it is
    // a real auth user that can sign in. rlstest-ef-% is what the teardown
    // purges.
    const scopedUsername = throwawayUsername('scope')
    const scopedPassword = throwawayPassword()
    const created = await invokeAdminUsers(admin, {
      action: 'create', username: scopedUsername, fullName: throwawayName('RLS Scope Throwaway'),
      password: scopedPassword, projectId,
    })
    expect(created.status).toBe(200)
    scopedUserId = created.body.userId as string

    scoped = createClient(url!, anon!, { auth: { persistSession: false } })
    const signIn = await scoped.auth.signInWithPassword({
      email: toAuthEmail(scopedUsername), password: scopedPassword,
    })
    expect(signIn.error).toBeNull()
  })

  afterAll(async () => {
    if (!admin) return
    const removed = await admin.from('projects').delete().eq('code', SCOPE_PROJECT_CODE)
    expect(removed.error).toBeNull()
  })

  const names = async (client: SupabaseClient, table: string, column: string) => {
    const { data, error } = await client.from(table).select(column)
    expect(error).toBeNull()
    return ((data ?? []) as unknown as Record<string, unknown>[]).map((r) => r[column]).sort()
  }

  it('a plain membership sees every work of the project, as before 0028', async () => {
    expect(await names(scoped, 'works', 'name')).toEqual(['Scope A', 'Scope B'])
    expect(await names(scoped, 'deck_stages', 'name')).toEqual(['Scope A Coat', 'Scope B Coat'])
  })

  it('a membership restricted to one work sees only that work\'s rows, everywhere', async () => {
    const restrict = await admin
      .from('project_members')
      .update({ all_works: false })
      .eq('project_id', projectId)
      .eq('user_id', scopedUserId)
    expect(restrict.error).toBeNull()
    const grant = await admin.from('work_members').insert({ work_id: work1, user_id: scopedUserId })
    expect(grant.error).toBeNull()

    expect(await names(scoped, 'works', 'name')).toEqual(['Scope A'])
    expect(await names(scoped, 'work_decks', 'work_id')).toEqual([work1])
    expect(await names(scoped, 'deck_stages', 'name')).toEqual(['Scope A Coat'])
    expect(await names(scoped, 'zones', 'name')).toEqual(['Scope A Zone'])
    expect(await names(scoped, 'cell_states', 'work_id')).toEqual([work1])
    expect(await names(scoped, 'cell_events', 'work_id')).toEqual([work1])
    // stage_plans_member_read (0033) is the same shape, so it narrows the same
    // way: a plan for a work this membership does not carry is invisible.
    expect(await names(scoped, 'stage_plans', 'work_id')).toEqual([work1])
    // The deck itself stays visible: a deck is the project's, not the work's.
    expect(await names(scoped, 'decks', 'code')).toEqual(['WD'])
    // And its own grant row is readable, so the screen can explain itself.
    expect(await names(scoped, 'work_members', 'work_id')).toEqual([work1])
  })

  it('a restricted GS writes to its own work and is refused on the other', async () => {
    const own = await scoped
      .from('cell_states')
      .upsert({ cell_id: cellId, work_id: work1, deck_id: deckId, stage_id: stage1 }, { onConflict: 'cell_id,work_id' })
    expect(own.error).toBeNull()

    // The row exists (the admin ticked it), so this is an UPDATE the policy
    // must refuse; PostgREST reports a refused upsert as an error, not a
    // silent zero-row success, because the insert path is refused too.
    const other = await scoped
      .from('cell_states')
      .upsert({ cell_id: cellId, work_id: work2, deck_id: deckId, stage_id: stage2 }, { onConflict: 'cell_id,work_id' })
    expect(other.error).not.toBeNull()
  })

  it('a viewer reads at least what a GS reads and writes nothing (widened by 0034)', async () => {
    // Until 0034 the viewer read exactly the GS's rows, so this asserted array
    // equality. 0034 (RV6-21) has `my_works()` return every work to a viewer,
    // so the rule that holds now is superset: every row the GS read is still
    // in the viewer's read, keyed by (cell_id, work_id). The viewer's unfiltered
    // read is capped at 1000 rows by PostgREST, so the read is narrowed to this
    // suite's deck; the 0034 describe below covers the rest of the widening.
    const key = (r: { cell_id: string; work_id: string }) => `${r.cell_id}:${r.work_id}`
    const asGs = await scoped.from('cell_states').select('cell_id, work_id')
    expect(asGs.error).toBeNull()
    const gsKeys = (asGs.data ?? []).map(key)
    expect(gsKeys).toEqual([key({ cell_id: cellId, work_id: work1 })])

    const promote = await admin.from('profiles').update({ role: 'viewer' }).eq('id', scopedUserId)
    expect(promote.error).toBeNull()

    const asViewer = await scoped.from('cell_states').select('cell_id, work_id').eq('deck_id', deckId)
    expect(asViewer.error).toBeNull()
    const viewerKeys = new Set((asViewer.data ?? []).map(key))
    for (const k of gsKeys) expect(viewerKeys.has(k)).toBe(true)

    const write = await scoped
      .from('cell_states')
      .update({ stage_id: null })
      .eq('cell_id', cellId)
      .eq('work_id', work1)
      .select('cell_id')
    // RLS hides the row from the UPDATE rather than erroring: zero rows.
    expect(write.error).toBeNull()
    expect(write.data ?? []).toEqual([])
    const insert = await scoped
      .from('cell_states')
      .insert({ cell_id: cellId, work_id: work2, deck_id: deckId, stage_id: stage2 })
    expect(insert.error).not.toBeNull()

    const stillThere = await admin.from('cell_states').select('stage_id').eq('cell_id', cellId).eq('work_id', work1).single()
    expect(stillThere.data?.stage_id).toBe(stage1)
  })

  it('anonymous cannot call my_works() or is_gs()', async () => {
    const anonClient = createClient(url!, anon!, { auth: { persistSession: false } })
    expect((await anonClient.rpc('my_works')).error?.code).toBe('42501')
    expect((await anonClient.rpc('is_gs')).error?.code).toBe('42501')
  })

  /**
   * 0034 (Feedback Rv6 item 7, RV6-21/RV6-22): the viewer reads every project.
   *
   * One more throwaway account, created as a viewer and then stripped of the
   * membership row `create` gave it, so it holds NO project_members row at all.
   * Every read below is filtered to this suite's own project, because on dev
   * the viewer now also sees RLSA, RLSD and whatever else is there -- which is
   * the point, but not what these assertions are about.
   */
  describe('0034: a viewer with no membership reads every project', () => {
    let viewer: SupabaseClient
    let viewerUserId: string

    /** Rows of one column of `table`, restricted to `filter`, sorted. */
    const scopedNames = async (
      client: SupabaseClient, table: string, column: string, filter: [string, string | string[]],
    ) => {
      const [col, value] = filter
      const q = client.from(table).select(column)
      const { data, error } = await (Array.isArray(value) ? q.in(col, value) : q.eq(col, value))
      expect(error).toBeNull()
      return ((data ?? []) as unknown as Record<string, unknown>[]).map((r) => r[column]).sort()
    }

    beforeAll(async () => {
      const viewerUsername = throwawayUsername('allview')
      const viewerPassword = throwawayPassword()
      const created = await invokeAdminUsers(admin, {
        action: 'create', username: viewerUsername, fullName: throwawayName('RLS All-Projects Viewer'),
        password: viewerPassword, projectId, role: 'viewer',
      })
      expect(created.status).toBe(200)
      viewerUserId = created.body.userId as string
      // `create` wrote one membership for a viewer before NL-05 and writes
      // none since; the delete keeps the account assigned to nothing anywhere
      // against either version of the function.
      const stripped = await admin.from('project_members').delete().eq('user_id', viewerUserId)
      expect(stripped.error).toBeNull()

      viewer = createClient(url!, anon!, { auth: { persistSession: false } })
      const signIn = await viewer.auth.signInWithPassword({
        email: toAuthEmail(viewerUsername), password: viewerPassword,
      })
      expect(signIn.error).toBeNull()
    })

    it('holds no membership row, and is_viewer() says what it is', async () => {
      expect(await names(viewer, 'project_members', 'project_id')).toEqual([])
      const isViewer = await viewer.rpc('is_viewer')
      expect(isViewer.error).toBeNull()
      expect(isViewer.data).toBe(true)
    })

    it('reads decks, cell_states, zones, stage_plans and cell_events of a project it was never assigned to', async () => {
      expect(await scopedNames(viewer, 'projects', 'code', ['id', projectId])).toEqual([SCOPE_PROJECT_CODE])
      expect(await scopedNames(viewer, 'decks', 'code', ['project_id', projectId])).toEqual(['WD'])
      expect(await scopedNames(viewer, 'works', 'name', ['project_id', projectId])).toEqual(['Scope A', 'Scope B'])
      expect(await scopedNames(viewer, 'deck_stages', 'name', ['deck_id', deckId])).toEqual(['Scope A Coat', 'Scope B Coat'])
      expect(await scopedNames(viewer, 'cell_states', 'work_id', ['deck_id', deckId])).toEqual([work1, work2].sort())
      expect(await scopedNames(viewer, 'zones', 'name', ['deck_id', deckId])).toEqual(['Scope A Zone', 'Scope B Zone'])
      expect(await scopedNames(viewer, 'stage_plans', 'work_id', ['deck_id', deckId])).toEqual([work1, work2].sort())
      // The admin's ticks in beforeAll logged one event per work.
      expect(await scopedNames(viewer, 'cell_events', 'work_id', ['work_id', [work1, work2]])).toEqual([work1, work2].sort())
    })

    it('still writes none of them', async () => {
      // RLS hides the rows from UPDATE rather than erroring: zero rows back.
      const deck = await viewer.from('decks').update({ name: 'Nope' }).eq('id', deckId).select('id')
      expect(deck.error).toBeNull()
      expect(deck.data ?? []).toEqual([])
      const state = await viewer
        .from('cell_states').update({ stage_id: null }).eq('cell_id', cellId).eq('work_id', work2).select('cell_id')
      expect(state.error).toBeNull()
      expect(state.data ?? []).toEqual([])
      const zone = await viewer.from('zones').update({ name: 'Nope' }).eq('deck_id', deckId).select('id')
      expect(zone.error).toBeNull()
      expect(zone.data ?? []).toEqual([])
      const plan = await viewer.from('stage_plans').update({ end_date: '2026-12-31' }).eq('deck_id', deckId).select('stage_id')
      expect(plan.error).toBeNull()
      expect(plan.data ?? []).toEqual([])
      // Inserts are refused outright (no insert policy admits a viewer).
      const insertZone = await viewer.from('zones').insert({ deck_id: deckId, seq: 9, name: 'Forged', stage_id: stage1 })
      expect(insertZone.error).not.toBeNull()
      const insertEvent = await viewer.from('cell_events').insert({ cell_id: cellId, work_id: work1, by: viewerUserId })
      expect(insertEvent.error).not.toBeNull()

      const untouched = await admin.from('cell_states').select('stage_id').eq('cell_id', cellId).eq('work_id', work2).single()
      expect(untouched.data?.stage_id).toBe(stage2)
    })

    it('a GS with no assignment still reads nothing (the union\'s first half is the viewer\'s alone)', async () => {
      const demote = await admin.from('profiles').update({ role: 'gs' }).eq('id', viewerUserId)
      expect(demote.error).toBeNull()

      expect(await scopedNames(viewer, 'projects', 'code', ['id', projectId])).toEqual([])
      expect(await scopedNames(viewer, 'decks', 'code', ['project_id', projectId])).toEqual([])
      expect(await scopedNames(viewer, 'cell_states', 'work_id', ['deck_id', deckId])).toEqual([])
      expect(await scopedNames(viewer, 'zones', 'name', ['deck_id', deckId])).toEqual([])
      expect(await scopedNames(viewer, 'stage_plans', 'work_id', ['deck_id', deckId])).toEqual([])
      expect(await scopedNames(viewer, 'cell_events', 'work_id', ['work_id', [work1, work2]])).toEqual([])
      const isViewer = await viewer.rpc('is_viewer')
      expect(isViewer.data).toBe(false)
    })

    it('anonymous cannot call is_viewer()', async () => {
      const anonClient = createClient(url!, anon!, { auth: { persistSession: false } })
      expect((await anonClient.rpc('is_viewer')).error?.code).toBe('42501')
    })
  })
})

describe.skipIf(!adminConfigured)('0030: effort on bay updates', () => {
  let admin: SupabaseClient
  let gs: SupabaseClient
  let adminId: string
  let projectId: string
  let deckId: string
  let cellId: string
  let workId: string
  let stage1: string
  let stage2: string
  let gsUserId: string
  let eventId: number

  const EFFORT = {
    lead_name: 'Tổ 1', painter_name: 'Nam', work_hours: 3.5, waste_hours: 0.5, waste_reason: 'Chờ vật tư',
  }

  beforeAll(async () => {
    admin = createClient(url!, anon!, { auth: { persistSession: false } })
    const adminSignIn = await admin.auth.signInWithPassword({
      email: toAuthEmail(adminUsername!),
      password: adminPassword!,
    })
    expect(adminSignIn.error).toBeNull()
    adminId = adminSignIn.data.user!.id

    expect((await admin.from('projects').delete().eq('code', EFFORT_PROJECT_CODE)).error).toBeNull()
    const project = await admin
      .from('projects')
      .insert({ name: 'RLS Effort', code: EFFORT_PROJECT_CODE })
      .select('id')
      .single()
    expect(project.error).toBeNull()
    projectId = project.data!.id

    const deck = await admin
      .from('decks')
      .insert({ project_id: projectId, seq: 1, name: 'Effort Deck', code: 'HD', total_area_m2: 100 })
      .select('id')
      .single()
    expect(deck.error).toBeNull()
    deckId = deck.data!.id
    cellId = await seedBay(admin, deckId, { code: 'R1C1', x: 0, y: 0, w: 1, h: 1, qty: 100 })

    const work = await admin
      .from('works')
      .insert({ project_id: projectId, seq: 1, name: 'Sơn', kind: 'bays', weight: 1, counts: true })
      .select('id')
      .single()
    expect(work.error).toBeNull()
    workId = work.data!.id
    expect((await admin.from('work_decks').insert({ work_id: workId, deck_id: deckId, weight: 1 })).error).toBeNull()
    stage1 = randomUUID()
    stage2 = randomUUID()
    const stages = await saveSteps(admin, workId, deckId, [
      { id: stage1, name: 'Lớp 1', color: '#fadb14', weight: 0.5 },
      { id: stage2, name: 'Lớp 2', color: '#bfbfbf', weight: 0.5 },
    ])
    expect(stages.error).toBeNull()

    const gsUsername = throwawayUsername('effort')
    const gsPassword = throwawayPassword()
    const created = await invokeAdminUsers(admin, {
      action: 'create', username: gsUsername, fullName: throwawayName('RLS Effort Throwaway'),
      password: gsPassword, projectId,
    })
    expect(created.status).toBe(200)
    gsUserId = created.body.userId as string

    gs = createClient(url!, anon!, { auth: { persistSession: false } })
    const signIn = await gs.auth.signInWithPassword({ email: toAuthEmail(gsUsername), password: gsPassword })
    expect(signIn.error).toBeNull()
  })

  afterAll(async () => {
    if (!admin) return
    expect((await admin.from('projects').delete().eq('code', EFFORT_PROJECT_CODE)).error).toBeNull()
  })

  const newestEvent = async () => {
    const { data, error } = await admin
      .from('cell_events')
      .select('id, to_stage_id, lead_name, painter_name, work_hours, waste_hours, waste_reason, waste_order, effort_edited_by, effort_edited_at')
      .eq('cell_id', cellId)
      .order('at', { ascending: false })
      .limit(1)
      .single()
    expect(error).toBeNull()
    return data as unknown as Record<string, unknown>
  }

  it('a GS records effort in the same statement as the stage, and the event carries it', async () => {
    const write = await gs
      .from('cell_states')
      .upsert({ cell_id: cellId, work_id: workId, deck_id: deckId, stage_id: stage1, note: '', ...EFFORT },
              { onConflict: 'cell_id,work_id' })
      .select('cell_id')
    expect(write.error).toBeNull()
    expect(write.data).toHaveLength(1)

    const ev = await newestEvent()
    eventId = Number(ev.id)
    expect(ev.to_stage_id).toBe(stage1)
    expect(ev.lead_name).toBe('Tổ 1')
    expect(ev.painter_name).toBe('Nam')
    expect(Number(ev.work_hours)).toBe(3.5)
    expect(Number(ev.waste_hours)).toBe(0.5)
    expect(ev.waste_reason).toBe('Chờ vật tư')
    expect(ev.effort_edited_by).toBeNull()
  })

  it('a GS cannot change effort without moving the stage', async () => {
    const write = await gs
      .from('cell_states')
      .upsert({ cell_id: cellId, work_id: workId, deck_id: deckId, stage_id: stage1, note: '', ...EFFORT, work_hours: 9 },
              { onConflict: 'cell_id,work_id' })
      .select('cell_id')
    expect(write.error).not.toBeNull()
    expect(write.error!.message).toContain('effort may only be changed together with the stage')
  })

  it('a GS cannot backfill effort on an event', async () => {
    const { error } = await gs.rpc('set_cell_event_effort', {
      p_event_id: eventId, p_lead_name: 'x', p_painter_name: 'y',
      p_work_hours: 1, p_waste_hours: null, p_waste_reason: '', p_waste_order: '',
    })
    expect(error?.code).toBe('42501')
  })

  it('an admin backfills effort on an event, stamped, without touching the stage', async () => {
    const { error } = await admin.rpc('set_cell_event_effort', {
      p_event_id: eventId, p_lead_name: '  Tổ 2 ', p_painter_name: null,
      p_work_hours: 4, p_waste_hours: null, p_waste_reason: '   ', p_waste_order: ' LSX-9 ',
    })
    expect(error).toBeNull()

    const ev = await newestEvent()
    expect(Number(ev.id)).toBe(eventId)
    expect(ev.to_stage_id).toBe(stage1)
    expect(ev.lead_name).toBe('Tổ 2')
    expect(ev.painter_name).toBe('')
    expect(Number(ev.work_hours)).toBe(4)
    expect(ev.waste_hours).toBeNull()
    expect(ev.waste_reason).toBe('')
    expect(ev.waste_order).toBe('LSX-9')
    expect(ev.effort_edited_by).toBe(adminId)
    expect(ev.effort_edited_at).not.toBeNull()
  })

  it('an admin sets a deadline on the (work, deck) and a GS reads it (0031)', async () => {
    const set = await admin
      .from('work_decks')
      .update({ deadline: '2026-10-08' })
      .eq('work_id', workId)
      .eq('deck_id', deckId)
      .select('deadline')
    expect(set.error).toBeNull()
    expect(set.data?.[0]?.deadline).toBe('2026-10-08')

    const read = await gs.from('work_decks').select('deadline').eq('work_id', workId).eq('deck_id', deckId)
    expect(read.error).toBeNull()
    expect(read.data?.[0]?.deadline).toBe('2026-10-08')
  })

  it('a GS cannot move the deadline (0031)', async () => {
    // work_decks carries no member write policy, so RLS hides the row from the
    // UPDATE rather than erroring: zero rows back, and the date is untouched.
    const write = await gs
      .from('work_decks')
      .update({ deadline: '2027-01-01' })
      .eq('work_id', workId)
      .eq('deck_id', deckId)
      .select('deadline')
    expect(write.error).toBeNull()
    expect(write.data ?? []).toEqual([])

    const still = await admin.from('work_decks').select('deadline').eq('work_id', workId).eq('deck_id', deckId)
    expect(still.data?.[0]?.deadline).toBe('2026-10-08')
  })

  it('re-saving the work-deck weight leaves the deadline alone (0031)', async () => {
    // saveWorkDecks upserts {work_id, deck_id, weight}. If PostgREST wrote the
    // absent columns back to their defaults, an admin re-balancing weights
    // would silently drop every deadline on the work.
    const again = await admin
      .from('work_decks')
      .upsert({ work_id: workId, deck_id: deckId, weight: 1 }, { onConflict: 'work_id,deck_id' })
    expect(again.error).toBeNull()

    const still = await admin.from('work_decks').select('deadline').eq('work_id', workId).eq('deck_id', deckId)
    expect(still.data?.[0]?.deadline).toBe('2026-10-08')
  })

  it('records the production order with the rest of the effort (0032)', async () => {
    const write = await gs
      .from('cell_states')
      .upsert({
        cell_id: cellId, work_id: workId, deck_id: deckId, stage_id: stage2, note: '',
        ...EFFORT, waste_order: 'LSX-2026-77',
      }, { onConflict: 'cell_id,work_id' })
      .select('cell_id')
    expect(write.error).toBeNull()

    const ev = await newestEvent()
    expect(ev.to_stage_id).toBe(stage2)
    expect(ev.waste_order).toBe('LSX-2026-77')
  })

  it('a GS cannot change the production order without moving the stage (0032)', async () => {
    const write = await gs
      .from('cell_states')
      .upsert({
        cell_id: cellId, work_id: workId, deck_id: deckId, stage_id: stage2, note: '',
        ...EFFORT, waste_order: 'LSX-CHANGED',
      }, { onConflict: 'cell_id,work_id' })
      .select('cell_id')
    expect(write.error).not.toBeNull()
    expect(write.error!.message).toContain('effort may only be changed together with the stage')
  })

  it('every signed-in session reads the staff roster, and only an admin writes it (0032)', async () => {
    const name = `RLS Nhân viên ${Date.now().toString(36)}`
    const made = await admin.from('employees').insert({ full_name: name }).select('id').single()
    expect(made.error).toBeNull()
    const employeeId = made.data!.id as string

    try {
      // The foreman has to find his own crew in here, so the read is open to
      // every session; the table holds names and nothing else.
      const read = await gs.from('employees').select('full_name').eq('id', employeeId)
      expect(read.error).toBeNull()
      expect(read.data?.[0]?.full_name).toBe(name)

      // No member write policy: RLS hides the row from the UPDATE.
      const renamed = await gs
        .from('employees')
        .update({ full_name: 'GS đổi tên' })
        .eq('id', employeeId)
        .select('id')
      expect(renamed.error).toBeNull()
      expect(renamed.data ?? []).toEqual([])

      const added = await gs.from('employees').insert({ full_name: `${name} (GS)` })
      expect(added.error).not.toBeNull()

      // And one name is one row, whatever the case and spacing.
      const twice = await admin.from('employees').insert({ full_name: `  ${name.toUpperCase()} ` })
      expect(twice.error?.code).toBe('23505')
    } finally {
      expect((await admin.from('employees').delete().eq('id', employeeId)).error).toBeNull()
    }
  })

  it('an admin sets a KPI window on a coat and a GS on the work reads it (0033)', async () => {
    const set = await admin
      .from('stage_plans')
      .insert({
        stage_id: stage1, work_id: workId, deck_id: deckId,
        start_date: '2026-09-01', end_date: '2026-09-12', planned_area_m2: 3300,
      })
      .select('stage_id, start_date, end_date')
      .single()
    expect(set.error).toBeNull()
    expect(set.data?.end_date).toBe('2026-09-12')

    // stage_plans_member_read goes through my_works(), which a `gs` passes:
    // the field reads the plan it is being measured against (RV5-28).
    const read = await gs
      .from('stage_plans')
      .select('start_date, end_date, planned_area_m2')
      .eq('stage_id', stage1)
    expect(read.error).toBeNull()
    expect(read.data?.[0]?.start_date).toBe('2026-09-01')
    expect(Number(read.data?.[0]?.planned_area_m2)).toBe(3300)
  })

  it('a GS cannot write a KPI window (0033)', async () => {
    // stage_plans carries no member write policy, so an UPDATE sees zero rows
    // rather than erroring -- the same shape as the deadline case above -- and
    // an INSERT, which has no row to be hidden, is refused outright.
    const update = await gs
      .from('stage_plans')
      .update({ end_date: '2027-01-01' })
      .eq('stage_id', stage1)
      .select('end_date')
    expect(update.error).toBeNull()
    expect(update.data ?? []).toEqual([])

    const insert = await gs.from('stage_plans').insert({
      stage_id: stage2, work_id: workId, deck_id: deckId,
      start_date: '2026-09-13', end_date: '2026-09-20',
    })
    expect(insert.error).not.toBeNull()

    const deleted = await gs.from('stage_plans').delete().eq('stage_id', stage1).select('stage_id')
    expect(deleted.error).toBeNull()
    expect(deleted.data ?? []).toEqual([])

    const still = await admin.from('stage_plans').select('end_date').eq('stage_id', stage1).single()
    expect(still.data?.end_date).toBe('2026-09-12')
  })

  it('a viewer cannot record effort either, and no event is written', async () => {
    const promote = await admin.from('profiles').update({ role: 'viewer' }).eq('id', gsUserId)
    expect(promote.error).toBeNull()

    const write = await gs
      .from('cell_states')
      .upsert({ cell_id: cellId, work_id: workId, deck_id: deckId, stage_id: stage2, note: '', ...EFFORT },
              { onConflict: 'cell_id,work_id' })
    expect(write.error).not.toBeNull()

    const count = await admin.from('cell_events').select('id', { count: 'exact', head: true }).eq('cell_id', cellId)
    expect(count.error).toBeNull()
    // One from the first test, one from the production-order test above.
    expect(count.count).toBe(2)
  })

  it('a viewer reads the KPI window and cannot write it (0033, RV5-29)', async () => {
    // RV5-29: the owner relayed Linh's "được" -- the viewer reads the KPI
    // charts, so it must read the plan the charts are drawn against. That is
    // the whole reason stage_plans_member_read resolves through my_works()
    // rather than is_gs(): 0028 established that a viewer passes the former
    // and fails the latter.
    //
    // The role is set here rather than inherited from the test above, so this
    // case does not depend on the order the file happens to run in.
    const promote = await admin.from('profiles').update({ role: 'viewer' }).eq('id', gsUserId)
    expect(promote.error).toBeNull()

    const read = await gs
      .from('stage_plans')
      .select('start_date, end_date, planned_area_m2')
      .eq('stage_id', stage1)
    expect(read.error).toBeNull()
    expect(read.data?.[0]?.end_date).toBe('2026-09-12')

    const update = await gs
      .from('stage_plans')
      .update({ end_date: '2027-01-01' })
      .eq('stage_id', stage1)
      .select('end_date')
    expect(update.error).toBeNull()
    expect(update.data ?? []).toEqual([])

    const insert = await gs.from('stage_plans').insert({
      stage_id: stage2, work_id: workId, deck_id: deckId,
      start_date: '2026-09-13', end_date: '2026-09-20',
    })
    expect(insert.error).not.toBeNull()

    const still = await admin.from('stage_plans').select('end_date').eq('stage_id', stage1).single()
    expect(still.data?.end_date).toBe('2026-09-12')
  })
})

/**
 * 0038 (Piping, spec 2026-10-07-piping §1, §2, §4-§9).
 *
 * Two scratch projects, RLSP and RLSQ, both with Piping enabled; one
 * throwaway GS assigned to RLSP only, and one throwaway viewer assigned to
 * nothing (0034: it reads every project). Every write a GS makes goes through
 * the three field functions; the cases below prove there is no other way in,
 * that the field rules hold inside them, and that notes and the import log
 * stay the admin's alone.
 *
 * The cases build on each other in file order (the cap case relies on the
 * total being unset until it sets it; the re-import case relies on the
 * actuals the spool case wrote), as the 0030 suite above does.
 */
describe.skipIf(!adminConfigured)('0038: piping', () => {
  let admin: SupabaseClient
  let gs: SupabaseClient
  let viewer: SupabaseClient
  let adminId: string
  let gsUserId: string
  let projectId: string
  let otherProjectId: string
  let otherSpoolId: string
  let otherGroupId: string
  const groupId: Record<string, string> = {}

  // The eight tables a member reads (0038 *_member_read). Notes and the
  // import log are the admin's and are asserted separately.
  const MEMBER_TABLES = [
    'piping_settings', 'piping_reinstatement_plan', 'piping_reinstatement_actual',
    'piping_manpower_groups', 'piping_manpower_plan', 'piping_manpower_actual',
    'piping_spools', 'piping_spool_columns',
  ]

  /** Today's calendar date in Vietnam, YYYY-MM-DD -- the day 0038 calls "today". */
  const vnToday = () =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date())
  const addDays = (day: string, n: number) => {
    const d = new Date(`${day}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() + n)
    return d.toISOString().slice(0, 10)
  }

  type SpoolResult = { spool_id: string; spool_no: string | null; status: string }
  const statuses = (data: unknown) => (data as SpoolResult[]).map((r) => r.status)

  const spoolIdsBySeq = async () => {
    const { data, error } = await admin
      .from('piping_spools').select('id, seq').eq('project_id', projectId).order('seq')
    expect(error).toBeNull()
    return (data as { id: string; seq: number }[]).map((r) => r.id)
  }

  beforeAll(async () => {
    admin = createClient(url!, anon!, { auth: { persistSession: false } })
    const adminSignIn = await admin.auth.signInWithPassword({
      email: toAuthEmail(adminUsername!),
      password: adminPassword!,
    })
    expect(adminSignIn.error).toBeNull()
    adminId = adminSignIn.data.user!.id

    expect((await admin.from('projects').delete().in('code', [PIPING_PROJECT_CODE, PIPING_OTHER_PROJECT_CODE])).error).toBeNull()
    const made = await admin
      .from('projects')
      .insert([
        { name: 'RLS Piping', code: PIPING_PROJECT_CODE },
        { name: 'RLS Piping Other', code: PIPING_OTHER_PROJECT_CODE },
      ])
      .select('id, code')
    expect(made.error).toBeNull()
    const byCode = (code: string) => (made.data as { id: string; code: string }[]).find((p) => p.code === code)!.id
    projectId = byCode(PIPING_PROJECT_CODE)
    otherProjectId = byCode(PIPING_OTHER_PROJECT_CODE)

    // RLSP starts with no total Test Pack on purpose (R-4 case below).
    expect((await admin.rpc('piping_enable', {
      p_project: projectId, p_week_start: '2026-09-07', p_total_test_packs: null, p_late_threshold_days: 7,
    })).error).toBeNull()
    expect((await admin.rpc('piping_enable', {
      p_project: otherProjectId, p_week_start: '2026-09-07', p_total_test_packs: 100, p_late_threshold_days: 7,
    })).error).toBeNull()

    const groups = await admin.from('piping_manpower_groups').select('id, name').eq('project_id', projectId)
    expect(groups.error).toBeNull()
    for (const g of groups.data as { id: string; name: string }[]) groupId[g.name] = g.id

    // A row in every member-readable table of the other project, for the GS
    // to fail to read.
    expect((await admin.rpc('piping_add_reinstatement', {
      p_project: otherProjectId, p_day: '2026-09-01', p_qty: 5,
    })).error).toBeNull()
    expect((await admin.rpc('piping_replace_reinstatement_plan', {
      p_project: otherProjectId, p_rows: [{ day: '2026-09-01', plan_qty: 5 }], p_file_name: 'other-r.xlsx',
    })).error).toBeNull()
    const otherGroup = await admin
      .from('piping_manpower_groups').select('id').eq('project_id', otherProjectId).eq('name', 'Marking').single()
    expect(otherGroup.error).toBeNull()
    otherGroupId = otherGroup.data!.id as string
    expect((await admin.rpc('piping_replace_manpower_plan', {
      p_project: otherProjectId, p_rows: [{ group_id: otherGroupId, day: '2026-09-01', value: 2 }], p_file_name: 'other-m.xlsx',
    })).error).toBeNull()
    expect((await admin.rpc('piping_set_manpower_actual', {
      p_project: otherProjectId, p_day: '2026-09-01', p_values: [{ group_id: otherGroupId, value: 2 }],
    })).error).toBeNull()
    expect((await admin.from('piping_spool_columns').insert({ project_id: otherProjectId, label: 'Other col' })).error).toBeNull()
    expect((await admin.rpc('piping_replace_spools', {
      p_project: otherProjectId, p_rows: [{ spool_no: 'Q-1' }], p_file_name: 'other.xlsx',
    })).error).toBeNull()
    const otherSpool = await admin.from('piping_spools').select('id').eq('project_id', otherProjectId).single()
    expect(otherSpool.error).toBeNull()
    otherSpoolId = otherSpool.data!.id as string

    const gsUsername = throwawayUsername('piping')
    const gsPassword = throwawayPassword()
    const created = await invokeAdminUsers(admin, {
      action: 'create', username: gsUsername, fullName: throwawayName('RLS Piping GS'),
      password: gsPassword, projectId,
    })
    expect(created.status).toBe(200)
    gsUserId = created.body.userId as string
    gs = createClient(url!, anon!, { auth: { persistSession: false } })
    expect((await gs.auth.signInWithPassword({ email: toAuthEmail(gsUsername), password: gsPassword })).error).toBeNull()

    const viewerUsername = throwawayUsername('pipingview')
    const viewerPassword = throwawayPassword()
    const createdViewer = await invokeAdminUsers(admin, {
      action: 'create', username: viewerUsername, fullName: throwawayName('RLS Piping Viewer'),
      password: viewerPassword, projectId, role: 'viewer',
    })
    expect(createdViewer.status).toBe(200)
    const viewerUserId = createdViewer.body.userId as string
    expect((await admin.from('project_members').delete().eq('user_id', viewerUserId)).error).toBeNull()
    viewer = createClient(url!, anon!, { auth: { persistSession: false } })
    expect((await viewer.auth.signInWithPassword({
      email: toAuthEmail(viewerUsername), password: viewerPassword,
    })).error).toBeNull()
  })

  afterAll(async () => {
    if (!admin) return
    // Every piping row hangs off the project and cascades with it.
    expect((await admin.from('projects').delete().in('code', [PIPING_PROJECT_CODE, PIPING_OTHER_PROJECT_CODE])).error).toBeNull()
  })

  it('enabling writes the settings row and the three default groups, once', async () => {
    const settings = await admin
      .from('piping_settings')
      .select('enabled, week_start_date, total_test_packs, late_threshold_days, created_by')
      .eq('project_id', projectId)
      .single()
    expect(settings.error).toBeNull()
    expect(settings.data).toEqual({
      enabled: true, week_start_date: '2026-09-07', total_test_packs: null, late_threshold_days: 7, created_by: adminId,
    })

    // Re-enabling never re-adds groups.
    expect((await admin.rpc('piping_enable', {
      p_project: projectId, p_week_start: '2026-09-07', p_total_test_packs: null, p_late_threshold_days: null,
    })).error).toBeNull()
    const groups = await admin
      .from('piping_manpower_groups').select('name, sort, hidden').eq('project_id', projectId).order('sort')
    expect(groups.error).toBeNull()
    expect(groups.data).toEqual([
      { name: 'Reinstatement', sort: 1, hidden: false },
      { name: 'Insulation', sort: 2, hidden: false },
      { name: 'Marking', sort: 3, hidden: false },
    ])
  })

  it('a GS reads its own project\'s piping data and none of a project it is not assigned to', async () => {
    const own = await gs.from('piping_settings').select('project_id').eq('project_id', projectId)
    expect(own.error).toBeNull()
    expect(own.data).toHaveLength(1)
    const ownGroups = await gs.from('piping_manpower_groups').select('id').eq('project_id', projectId)
    expect(ownGroups.data).toHaveLength(3)

    // The admin sees a row in each of the eight on the other project; the GS none.
    for (const table of MEMBER_TABLES) {
      const seeded = await admin.from(table).select('project_id').eq('project_id', otherProjectId)
      expect(seeded.error, table).toBeNull()
      expect((seeded.data ?? []).length, table).toBeGreaterThan(0)
      const other = await gs.from(table).select('project_id').eq('project_id', otherProjectId)
      expect(other.error, table).toBeNull()
      expect(other.data ?? [], table).toEqual([])
    }
  })

  it('a deactivated GS reads nothing and calls nothing (my_projects() and is_gs() both check active)', async () => {
    expect((await admin.from('profiles').update({ active: false }).eq('id', gsUserId)).error).toBeNull()
    try {
      for (const table of MEMBER_TABLES) {
        const own = await gs.from(table).select('project_id').eq('project_id', projectId)
        expect(own.error, table).toBeNull()
        expect(own.data ?? [], table).toEqual([])
      }
      const call = await gs.rpc('piping_add_reinstatement', { p_project: projectId, p_day: '2026-09-10', p_qty: 1 })
      expect(call.error?.code).toBe('42501')
    } finally {
      expect((await admin.from('profiles').update({ active: true }).eq('id', gsUserId)).error).toBeNull()
    }
    const back = await gs.from('piping_settings').select('project_id').eq('project_id', projectId)
    expect(back.data).toHaveLength(1)
  })

  it('notes and the import log are the admin\'s alone, even on the GS\'s own project', async () => {
    const note = await admin
      .from('piping_notes')
      .insert({ project_id: projectId, target: 'reinstatement_day', day: '2026-09-10', body: 'Ghi chú admin' })
      .select('id, author')
      .single()
    expect(note.error).toBeNull()
    expect(note.data?.author).toBe(adminId)

    const adminLog = await admin.from('piping_import_log').select('kind').eq('project_id', otherProjectId)
    expect(adminLog.error).toBeNull()
    expect((adminLog.data ?? []).map((r) => r.kind).sort()).toEqual(['manpower_plan', 'reinstatement_plan', 'spool_plan'])

    for (const client of [gs, viewer]) {
      const notes = await client.from('piping_notes').select('id').eq('project_id', projectId)
      expect(notes.error).toBeNull()
      expect(notes.data ?? []).toEqual([])
      const log = await client.from('piping_import_log').select('id')
      expect(log.error).toBeNull()
      expect(log.data ?? []).toEqual([])
    }

    const forged = await gs
      .from('piping_notes')
      .insert({ project_id: projectId, target: 'reinstatement_day', day: '2026-09-10', body: 'GS' })
    expect(forged.error).not.toBeNull()
  })

  it('the import log is append-only: not even the admin writes it directly (as credential_access_log, 0008)', async () => {
    const insert = await admin
      .from('piping_import_log').insert({ project_id: otherProjectId, kind: 'spool_plan', row_count: 0 })
    expect(insert.error?.code).toBe('42501')
    const update = await admin.from('piping_import_log').update({ file_name: 'forged.xlsx' }).eq('project_id', otherProjectId)
    expect(update.error?.code).toBe('42501')
    const remove = await admin.from('piping_import_log').delete().eq('project_id', otherProjectId)
    expect(remove.error?.code).toBe('42501')
    const still = await admin.from('piping_import_log').select('file_name').eq('project_id', otherProjectId)
    expect((still.data ?? []).map((r) => r.file_name).sort()).toEqual(['other-m.xlsx', 'other-r.xlsx', 'other.xlsx'])
  })

  it('a GS writes no piping table directly', async () => {
    const inserts: [string, Record<string, unknown>][] = [
      ['piping_reinstatement_actual', { project_id: projectId, day: '2026-09-10', qty: 1 }],
      ['piping_reinstatement_plan', { project_id: projectId, day: '2026-09-10', plan_qty: 1 }],
      ['piping_manpower_actual', { project_id: projectId, group_id: groupId.Reinstatement, day: '2026-09-10', value: 1 }],
      ['piping_manpower_plan', { project_id: projectId, group_id: groupId.Reinstatement, day: '2026-09-10', value: 1 }],
      ['piping_manpower_groups', { project_id: projectId, name: 'GS group' }],
      ['piping_spools', { project_id: projectId, seq: 1, spool_no: 'GS-1' }],
      ['piping_spool_columns', { project_id: projectId, label: 'GS col' }],
      ['piping_import_log', { project_id: projectId, kind: 'spool_plan', row_count: 0 }],
    ]
    for (const [table, row] of inserts) {
      const { error } = await gs.from(table).insert(row)
      expect(error, table).not.toBeNull()
    }

    // No member write policy: RLS hides the rows from UPDATE/DELETE.
    const update = await gs.from('piping_settings').update({ total_test_packs: 999 }).eq('project_id', projectId).select('project_id')
    expect(update.error).toBeNull()
    expect(update.data ?? []).toEqual([])
    const hide = await gs.from('piping_manpower_groups').update({ hidden: true }).eq('project_id', projectId).select('id')
    expect(hide.error).toBeNull()
    expect(hide.data ?? []).toEqual([])
    const drop = await gs.from('piping_settings').delete().eq('project_id', projectId).select('project_id')
    expect(drop.error).toBeNull()
    expect(drop.data ?? []).toEqual([])

    const still = await admin.from('piping_settings').select('total_test_packs').eq('project_id', projectId).single()
    expect(still.data?.total_test_packs).toBeNull()
  })

  it('a GS cannot add Reinstatement before the admin enters the total Test Pack (R-4)', async () => {
    const { error } = await gs.rpc('piping_add_reinstatement', { p_project: projectId, p_day: '2026-09-10', p_qty: 1 })
    expect(error?.message).toBe('Admin chưa nhập tổng Test Pack')
  })

  it('Reinstatement: day <= today, qty > 0, and the cap holds for the GS and for admin edits (Q9A, Q10A)', async () => {
    expect((await admin.from('piping_settings').update({ total_test_packs: 10 }).eq('project_id', projectId)).error).toBeNull()

    const future = await gs.rpc('piping_add_reinstatement', { p_project: projectId, p_day: addDays(vnToday(), 1), p_qty: 1 })
    expect(future.error?.message).toContain('Không nhập được ngày trong tương lai')
    const zero = await gs.rpc('piping_add_reinstatement', { p_project: projectId, p_day: '2026-09-10', p_qty: 0 })
    expect(zero.error?.message).toBe('Số lượng phải lớn hơn 0')

    const six = await gs.rpc('piping_add_reinstatement', { p_project: projectId, p_day: '2026-09-10', p_qty: 6 })
    expect(six.error).toBeNull()
    const sixId = six.data as string
    const over = await gs.rpc('piping_add_reinstatement', { p_project: projectId, p_day: '2026-09-11', p_qty: 5 })
    expect(over.error?.message).toBe('Vượt tổng Test Pack (đã có 6 / 10)')
    const today = await gs.rpc('piping_add_reinstatement', { p_project: projectId, p_day: vnToday(), p_qty: 4 })
    expect(today.error).toBeNull()

    const row = await admin.from('piping_reinstatement_actual').select('created_by, edited_by').eq('id', sixId).single()
    expect(row.data).toEqual({ created_by: gsUserId, edited_by: null })

    // The cap applies to the admin's edits too (§4); lowering is always allowed.
    const raise = await admin.from('piping_reinstatement_actual').update({ qty: 7 }).eq('id', sixId)
    expect(raise.error?.message).toBe('Vượt tổng Test Pack (đã có 4 / 10)')
    const lower = await admin.from('piping_reinstatement_actual').update({ qty: 5 }).eq('id', sixId).select('qty, edited_by, created_by').single()
    expect(lower.error).toBeNull()
    expect(Number(lower.data?.qty)).toBe(5)
    expect(lower.data?.edited_by).toBe(adminId)
    expect(lower.data?.created_by).toBe(gsUserId)

    // The future-day rule is the table's, so the admin's direct edit is held to it.
    const moved = await admin.from('piping_reinstatement_actual').update({ day: addDays(vnToday(), 1) }).eq('id', sixId)
    expect(moved.error?.message).toContain('Không nhập được ngày trong tương lai')

    // A project the GS is not assigned to: refused before any rule is read.
    const foreign = await gs.rpc('piping_add_reinstatement', { p_project: otherProjectId, p_day: '2026-09-10', p_qty: 1 })
    expect(foreign.error?.code).toBe('42501')
  })

  it('Manpower: a GS fills empty cells only, never a hidden group; the admin overwrites and clears (R-7, R-8)', async () => {
    const fill = await gs.rpc('piping_set_manpower_actual', {
      p_project: projectId, p_day: '2026-09-10',
      p_values: [{ group_id: groupId.Reinstatement, value: 5 }, { group_id: groupId.Insulation, value: null }],
    })
    expect(fill.error).toBeNull()
    expect(fill.data).toBe(1)

    const same = await gs.rpc('piping_set_manpower_actual', {
      p_project: projectId, p_day: '2026-09-10', p_values: [{ group_id: groupId.Reinstatement, value: 5 }],
    })
    expect(same.error).toBeNull()
    expect(same.data).toBe(0)

    const change = await gs.rpc('piping_set_manpower_actual', {
      p_project: projectId, p_day: '2026-09-10', p_values: [{ group_id: groupId.Reinstatement, value: 6 }],
    })
    expect(change.error?.message).toBe('Nhóm "Reinstatement" ngày 10/09/2026 đã có giá trị (5); chỉ admin được sửa')

    const future = await gs.rpc('piping_set_manpower_actual', {
      p_project: projectId, p_day: addDays(vnToday(), 1), p_values: [{ group_id: groupId.Insulation, value: 1 }],
    })
    expect(future.error?.message).toContain('Không nhập được ngày trong tương lai')

    expect((await admin.from('piping_manpower_groups').update({ hidden: true }).eq('id', groupId.Marking)).error).toBeNull()
    const hidden = await gs.rpc('piping_set_manpower_actual', {
      p_project: projectId, p_day: '2026-09-10', p_values: [{ group_id: groupId.Marking, value: 1 }],
    })
    expect(hidden.error?.message).toBe('Nhóm "Marking" đã ẩn, không nhập được')

    const foreign = await gs.rpc('piping_set_manpower_actual', { p_project: otherProjectId, p_day: '2026-09-10', p_values: [] })
    expect(foreign.error?.code).toBe('42501')
    // The other project's group smuggled in through the GS's own project.
    const smuggled = await gs.rpc('piping_set_manpower_actual', {
      p_project: projectId, p_day: '2026-09-10', p_values: [{ group_id: otherGroupId, value: 1 }],
    })
    expect(smuggled.error?.message).toBe('Nhóm nhân lực không thuộc dự án này')
    const otherActual = await admin.from('piping_manpower_actual').select('value').eq('group_id', otherGroupId)
    expect((otherActual.data ?? []).map((r) => Number(r.value))).toEqual([2])

    const overwrite = await admin.rpc('piping_set_manpower_actual', {
      p_project: projectId, p_day: '2026-09-10', p_values: [{ group_id: groupId.Reinstatement, value: 6 }],
    })
    expect(overwrite.error).toBeNull()
    const row = await admin
      .from('piping_manpower_actual').select('value, created_by, edited_by')
      .eq('group_id', groupId.Reinstatement).eq('day', '2026-09-10').single()
    expect(Number(row.data?.value)).toBe(6)
    expect(row.data?.created_by).toBe(gsUserId)
    expect(row.data?.edited_by).toBe(adminId)

    const clear = await admin.rpc('piping_set_manpower_actual', {
      p_project: projectId, p_day: '2026-09-10', p_values: [{ group_id: groupId.Reinstatement, value: null }],
    })
    expect(clear.error).toBeNull()
    expect(clear.data).toBe(1)
  })

  it('Insulation actuals: order, future day, overwrite confirmation and admin-only clear (Q18A, R-12)', async () => {
    // Extra values must be keyed by a configured column (Q21A).
    const unconfigured = await admin.rpc('piping_replace_spools', {
      p_project: projectId, p_file_name: 'insulation.xlsx', p_rows: [{ spool_no: 'SP-1', extra: { Zone: 'A' } }],
    })
    expect(unconfigured.error?.message).toBe('Cột "Zone" ở dòng 1 chưa được cấu hình (Cấu hình → Cột thêm)')
    expect((await admin.from('piping_spool_columns').insert({ project_id: projectId, label: 'Zone' })).error).toBeNull()
    const impossible = await admin.rpc('piping_replace_spools', {
      p_project: projectId, p_file_name: 'insulation.xlsx', p_rows: [{ spool_no: 'SP-1', ih_plan: '2026-02-30' }],
    })
    expect(impossible.error?.message).toBe('Ngày không hợp lệ "2026-02-30" (dòng 1)')

    const plan = await admin.rpc('piping_replace_spools', {
      p_project: projectId, p_file_name: 'insulation.xlsx',
      p_rows: [
        { spool_no: 'SP-1', line_no: 'L1', test_package_no: 'TP1', ph_plan: '2026-09-01', ih_plan: '2026-09-05', iw_plan: '2026-09-10' },
        { spool_no: 'SP-1', line_no: 'L1' },
        { spool_no: 'SP-2', line_no: 'L2', extra: { Zone: 'A' } },
      ],
    })
    expect(plan.error).toBeNull()
    expect(plan.data).toMatchObject({ rows: 3, added: 3, matched: 0, removed: 0 })
    const [s0, s1, s2] = await spoolIdsBySeq()
    const extra = await gs.from('piping_spools').select('extra').eq('id', s2).single()
    expect(extra.data?.extra).toEqual({ Zone: 'A' })

    // Another project's spools: refused outright when named as the project.
    const foreign = await gs.rpc('piping_set_spool_actuals', {
      p_project: otherProjectId, p_changes: [{ spool_id: otherSpoolId, milestone: 'ph', date: '2026-09-02' }],
    })
    expect(foreign.error?.code).toBe('42501')

    // A dry run classifies with the same rules and writes nothing.
    const dry = await gs.rpc('piping_set_spool_actuals', {
      p_project: projectId, p_changes: [{ spool_id: s0, milestone: 'ph', date: '2026-09-02' }], p_dry_run: true,
    })
    expect(dry.error).toBeNull()
    expect(statuses(dry.data)).toEqual(['saved'])
    const notYet = await admin.from('piping_spools').select('ph_actual').eq('id', s0).single()
    expect(notYet.data?.ph_actual).toBeNull()

    const badDate = await gs.rpc('piping_set_spool_actuals', {
      p_project: projectId, p_changes: [{ spool_id: s0, milestone: 'ph', date: '2026-02-30' }],
    })
    expect(badDate.error?.message).toBe('Ngày không hợp lệ "2026-02-30" (spool SP-1)')

    const ph = await gs.rpc('piping_set_spool_actuals', {
      p_project: projectId, p_changes: [{ spool_id: s0, milestone: 'ph', date: '2026-09-02' }], p_overwrite: false,
    })
    expect(ph.error).toBeNull()
    expect(statuses(ph.data)).toEqual(['saved'])
    const stamped = await admin.from('piping_spools').select('ph_actual, ph_actual_by').eq('id', s0).single()
    expect(stamped.data).toEqual({ ph_actual: '2026-09-02', ph_actual_by: gsUserId })

    const order = await gs.rpc('piping_set_spool_actuals', {
      p_project: projectId, p_changes: [{ spool_id: s0, milestone: 'ih', date: '2026-09-01' }],
    })
    expect(statuses(order.data)).toEqual(['order'])

    const future = await gs.rpc('piping_set_spool_actuals', {
      p_project: projectId, p_changes: [{ spool_id: s0, milestone: 'iw', date: addDays(vnToday(), 1) }],
    })
    expect(future.error?.message).toContain('Không nhập được ngày trong tương lai')

    const unconfirmed = await gs.rpc('piping_set_spool_actuals', {
      p_project: projectId, p_changes: [{ spool_id: s0, milestone: 'ph', date: '2026-09-03' }], p_overwrite: false,
    })
    expect(statuses(unconfirmed.data)).toEqual(['overwrite_needed'])
    const confirmed = await gs.rpc('piping_set_spool_actuals', {
      p_project: projectId, p_changes: [{ spool_id: s0, milestone: 'ph', date: '2026-09-03' }], p_overwrite: true,
    })
    expect(statuses(confirmed.data)).toEqual(['saved'])

    // A spool of another project is "not found" from here, never written.
    const bulk = await gs.rpc('piping_set_spool_actuals', {
      p_project: projectId,
      p_changes: [
        { spool_id: s0, milestone: 'ih', date: '2026-09-04' },
        { spool_id: s1, milestone: 'ih', date: '2026-09-04' },
        { spool_id: otherSpoolId, milestone: 'ih', date: '2026-09-04' },
      ],
    })
    expect(bulk.error).toBeNull()
    const byId = new Map((bulk.data as SpoolResult[]).map((r) => [r.spool_id, r.status]))
    expect(byId.get(s0)).toBe('saved')
    expect(byId.get(s1)).toBe('saved')
    expect(byId.get(otherSpoolId)).toBe('not_found')
    const untouched = await admin.from('piping_spools').select('ih_actual').eq('id', otherSpoolId).single()
    expect(untouched.data?.ih_actual).toBeNull()

    const gsClear = await gs.rpc('piping_set_spool_actuals', {
      p_project: projectId, p_changes: [{ spool_id: s0, milestone: 'ph', date: null }],
    })
    expect(gsClear.error?.code).toBe('42501')

    // Import mode is all or nothing: one order violation, nothing written.
    const badImport = await gs.rpc('piping_set_spool_actuals', {
      p_project: projectId, p_import_file: 'actual.xlsx',
      p_changes: [
        { spool_id: s1, milestone: 'iw', date: '2026-09-05' },
        { spool_id: s0, milestone: 'iw', date: '2026-09-01' },
      ],
    })
    expect(badImport.error?.message).toContain('Không có dữ liệu nào được ghi')
    const notWritten = await admin.from('piping_spools').select('iw_actual').eq('id', s1).single()
    expect(notWritten.data?.iw_actual).toBeNull()
    const goodImport = await gs.rpc('piping_set_spool_actuals', {
      p_project: projectId, p_import_file: 'actual.xlsx', p_file_rows: 7,
      p_changes: [{ spool_id: s1, milestone: 'iw', date: '2026-09-05' }],
    })
    expect(goodImport.error).toBeNull()
    // row_count is the server's own count (one spool); the client's figure is
    // only kept in the summary.
    const actualLog = await admin
      .from('piping_import_log').select('kind, file_name, row_count, summary, imported_by')
      .eq('project_id', projectId).eq('kind', 'spool_actual').single()
    expect(actualLog.error).toBeNull()
    expect(actualLog.data).toMatchObject({ kind: 'spool_actual', file_name: 'actual.xlsx', row_count: 1, imported_by: gsUserId })
    expect(actualLog.data?.summary).toMatchObject({ file_rows: 7, spools: 1, changes: 1, saved: 1 })

    const adminClear = await admin.rpc('piping_set_spool_actuals', {
      p_project: projectId, p_changes: [{ spool_id: s0, milestone: 'ih', date: null }],
    })
    expect(statuses(adminClear.data)).toEqual(['saved'])

    // The order rule is the table's, so a direct admin write is held to it too.
    const direct = await admin.from('piping_spools').update({ ih_actual: '2026-08-01' }).eq('id', s0)
    expect(direct.error?.code).toBe('23514')
    // And so is the future-day rule.
    const futureInsert = await admin
      .from('piping_spools').insert({ project_id: projectId, seq: 99, spool_no: 'FUTURE', ph_actual: addDays(vnToday(), 1) })
    expect(futureInsert.error?.message).toContain('Không nhập được ngày trong tương lai')
  })

  it('plan imports are admin-only, atomic, logged, and a re-import keeps matched spools\' actuals (§8, Q19A, R-10)', async () => {
    for (const client of [gs, viewer]) {
      const { error } = await client.rpc('piping_replace_reinstatement_plan', {
        p_project: projectId, p_rows: [], p_file_name: 'x.xlsx',
      })
      expect(error?.code).toBe('42501')
    }

    const first = await admin.rpc('piping_replace_reinstatement_plan', {
      p_project: projectId, p_file_name: 'r1.xlsx',
      p_rows: [{ day: '2026-09-07', plan_qty: 3 }, { day: '2026-09-08', plan_qty: 4 }],
    })
    expect(first.error).toBeNull()
    expect(first.data).toMatchObject({ rows: 2, added: 2, changed: 0, removed: 0 })
    const second = await admin.rpc('piping_replace_reinstatement_plan', {
      p_project: projectId, p_file_name: 'r2.xlsx', p_summary: { source: 'test' },
      p_rows: [{ day: '2026-09-07', plan_qty: 5 }, { day: '2026-09-09', plan_qty: 1 }],
    })
    expect(second.data).toMatchObject({ source: 'test', rows: 2, added: 1, changed: 1, removed: 1 })
    const duplicate = await admin.rpc('piping_replace_reinstatement_plan', {
      p_project: projectId, p_file_name: 'r3.xlsx',
      p_rows: [{ day: '2026-09-07', plan_qty: 5 }, { day: '2026-09-07', plan_qty: 1 }],
    })
    expect(duplicate.error?.message).toBe('Ngày 07/09/2026 lặp lại trong file')
    const plan = await gs.from('piping_reinstatement_plan').select('day, plan_qty').eq('project_id', projectId).order('day')
    expect((plan.data ?? []).map((r) => `${r.day}=${Number(r.plan_qty)}`)).toEqual(['2026-09-07=5', '2026-09-09=1'])

    const manpower = await admin.rpc('piping_replace_manpower_plan', {
      p_project: projectId, p_file_name: 'm.xlsx',
      p_rows: [{ group_id: groupId.Insulation, day: '2026-09-07', value: 3 }],
    })
    expect(manpower.error).toBeNull()
    const foreignGroup = await admin.from('piping_manpower_groups').select('id').eq('project_id', otherProjectId).limit(1).single()
    const wrongGroup = await admin.rpc('piping_replace_manpower_plan', {
      p_project: projectId, p_file_name: 'm2.xlsx',
      p_rows: [{ group_id: foreignGroup.data!.id, day: '2026-09-07', value: 3 }],
    })
    expect(wrongGroup.error?.message).toBe('Nhóm nhân lực không thuộc dự án này')
    const kept = await admin.from('piping_manpower_plan').select('group_id').eq('project_id', projectId)
    expect(kept.data).toEqual([{ group_id: groupId.Insulation }])

    // R-6: a group with data is hidden, never deleted.
    const del = await admin.from('piping_manpower_groups').delete().eq('id', groupId.Insulation)
    expect(del.error?.message).toContain('không xoá được')

    // Re-import with one SP-1: the first SP-1 (seq 1) matches and keeps its
    // PH actual; the second SP-1 (with IH/IW actuals) and SP-2 are removed,
    // the second SP-1's note with it.
    const [s0, s1] = await spoolIdsBySeq()
    const note = await admin
      .from('piping_notes').insert({ project_id: projectId, target: 'spool', spool_id: s1, body: 'Spool sẽ bị xoá' })
    expect(note.error).toBeNull()
    const reimport = await admin.rpc('piping_replace_spools', {
      p_project: projectId, p_file_name: 'insulation-2.xlsx', p_rows: [{ spool_no: 'SP-1', line_no: 'L1-new' }],
    })
    expect(reimport.error).toBeNull()
    expect(reimport.data).toMatchObject({ rows: 1, added: 0, matched: 1, changed: 1, removed: 2, removed_with_actuals: 1 })
    const left = await admin.from('piping_spools').select('id, line_no, ph_actual').eq('project_id', projectId)
    expect(left.data).toEqual([{ id: s0, line_no: 'L1-new', ph_actual: '2026-09-03' }])
    const notes = await admin.from('piping_notes').select('id').eq('spool_id', s1)
    expect(notes.error).toBeNull()
    expect(notes.data ?? []).toEqual([])

    const kinds = await admin.from('piping_import_log').select('kind').eq('project_id', projectId)
    expect((kinds.data ?? []).map((r) => r.kind).sort()).toEqual([
      'manpower_plan', 'reinstatement_plan', 'reinstatement_plan', 'spool_actual', 'spool_plan', 'spool_plan',
    ])
  })

  it('a viewer reads every project\'s piping data and writes none of it', async () => {
    const settings = await viewer
      .from('piping_settings').select('project_id').in('project_id', [projectId, otherProjectId])
    expect(settings.error).toBeNull()
    expect(settings.data).toHaveLength(2)

    const insert = await viewer.from('piping_reinstatement_actual').insert({ project_id: projectId, day: '2026-09-10', qty: 1 })
    expect(insert.error).not.toBeNull()
    const update = await viewer.from('piping_spools').update({ line_no: 'Nope' }).eq('project_id', projectId).select('id')
    expect(update.error).toBeNull()
    expect(update.data ?? []).toEqual([])

    const calls: [string, Record<string, unknown>][] = [
      ['piping_enable', { p_project: projectId, p_week_start: '2026-09-07', p_total_test_packs: 1, p_late_threshold_days: 7 }],
      ['piping_add_reinstatement', { p_project: projectId, p_day: '2026-09-10', p_qty: 1 }],
      ['piping_set_manpower_actual', { p_project: projectId, p_day: '2026-09-10', p_values: [] }],
      ['piping_set_spool_actuals', { p_project: projectId, p_changes: [] }],
      ['piping_replace_reinstatement_plan', { p_project: projectId, p_rows: [], p_file_name: 'x.xlsx' }],
      ['piping_replace_manpower_plan', { p_project: projectId, p_rows: [], p_file_name: 'x.xlsx' }],
      ['piping_replace_spools', { p_project: projectId, p_rows: [], p_file_name: 'x.xlsx' }],
    ]
    for (const [fn, args] of calls) {
      const { error } = await viewer.rpc(fn, args)
      expect(error?.code, fn).toBe('42501')
    }
    const plan = await admin.from('piping_reinstatement_plan').select('day').eq('project_id', projectId)
    expect(plan.data).toHaveLength(2)
  })

  it('anonymous reads no piping table and calls no piping function', async () => {
    const anonClient = createClient(url!, anon!, { auth: { persistSession: false } })
    expect((await anonClient.from('piping_settings').select('project_id')).error?.code).toBe('42501')
    expect((await anonClient.from('piping_notes').select('id')).error?.code).toBe('42501')
    expect((await anonClient.from('piping_import_log').select('id')).error?.code).toBe('42501')
    expect((await anonClient.rpc('piping_add_reinstatement', {
      p_project: projectId, p_day: '2026-09-10', p_qty: 1,
    })).error?.code).toBe('42501')
  })

  // 0039: the two admin functions for Cấu hình. Run on RLSQ, whose spools no
  // earlier case depends on any more.
  it('0039: renaming / deleting an extra column moves / strips its values in every spool, and reordering is atomic -- admin only', async () => {
    const cols = await admin.from('piping_spool_columns').select('id, label').eq('project_id', otherProjectId)
    expect(cols.error).toBeNull()
    const otherCol = (cols.data as { id: string; label: string }[]).find((c) => c.label === 'Other col')!.id
    const ownGroups = await admin.from('piping_manpower_groups').select('id').eq('project_id', projectId).order('sort')
    const ownGroupIds = (ownGroups.data as { id: string }[]).map((g) => g.id)

    // A GS (even on its own project) and a viewer are refused before anything changes.
    for (const client of [gs, viewer]) {
      const rename = await client.rpc('piping_rename_spool_column', {
        p_project: otherProjectId, p_column: otherCol, p_label: 'Nope',
      })
      expect(rename.error?.code).toBe('42501')
      const reorder = await client.rpc('piping_reorder', { p_project: otherProjectId, p_kind: 'column', p_ids: [otherCol] })
      expect(reorder.error?.code).toBe('42501')
      const remove = await client.rpc('piping_delete_spool_column', { p_project: otherProjectId, p_column: otherCol })
      expect(remove.error?.code).toBe('42501')
    }
    const gsOwn = await gs.rpc('piping_reorder', { p_project: projectId, p_kind: 'group', p_ids: [...ownGroupIds].reverse() })
    expect(gsOwn.error?.code).toBe('42501')
    const still = await admin.from('piping_spool_columns').select('label').eq('id', otherCol).single()
    expect(still.data?.label).toBe('Other col')

    const second = await admin
      .from('piping_spool_columns').insert({ project_id: otherProjectId, label: 'Second col', sort: 2 }).select('id').single()
    expect(second.error).toBeNull()
    const secondCol = second.data!.id as string
    const imported = await admin.rpc('piping_replace_spools', {
      p_project: otherProjectId, p_file_name: 'other-2.xlsx',
      p_rows: [
        { spool_no: 'Q-1', extra: { 'Other col': 'v1', 'Second col': 's1' } },
        { spool_no: 'Q-2', extra: { 'Second col': 's2' } },
      ],
    })
    expect(imported.error).toBeNull()

    const renamed = await admin.rpc('piping_rename_spool_column', {
      p_project: otherProjectId, p_column: otherCol, p_label: '  Renamed col ',
    })
    expect(renamed.error).toBeNull()
    expect(renamed.data).toBe(1)
    const spools = await admin.from('piping_spools').select('spool_no, extra').eq('project_id', otherProjectId).order('seq')
    expect(spools.data).toEqual([
      { spool_no: 'Q-1', extra: { 'Renamed col': 'v1', 'Second col': 's1' } },
      { spool_no: 'Q-2', extra: { 'Second col': 's2' } },
    ])
    const label = await admin.from('piping_spool_columns').select('label').eq('id', otherCol).single()
    expect(label.data?.label).toBe('Renamed col')
    const duplicate = await admin.rpc('piping_rename_spool_column', {
      p_project: otherProjectId, p_column: otherCol, p_label: 'second COL',
    })
    expect(duplicate.error?.message).toBe('Cột "second COL" đã có trong dự án')

    const reorder = await admin.rpc('piping_reorder', {
      p_project: otherProjectId, p_kind: 'column', p_ids: [secondCol, otherCol],
    })
    expect(reorder.error).toBeNull()
    expect(reorder.data).toBe(2)
    const order = await admin.from('piping_spool_columns').select('id, sort').eq('project_id', otherProjectId).order('sort')
    expect(order.data).toEqual([{ id: secondCol, sort: 1 }, { id: otherCol, sort: 2 }])
    const stale = await admin.rpc('piping_reorder', { p_project: otherProjectId, p_kind: 'column', p_ids: [otherCol] })
    expect(stale.error?.message).toBe('Danh sách đã thay đổi, tải lại trang rồi sắp xếp lại')

    const repeated = await admin.rpc('piping_reorder', { p_project: otherProjectId, p_kind: 'column', p_ids: [secondCol, secondCol] })
    expect(repeated.error?.message).toBe('Danh sách đã thay đổi, tải lại trang rồi sắp xếp lại')
    const foreign = await admin.rpc('piping_reorder', {
      p_project: otherProjectId, p_kind: 'column', p_ids: [secondCol, ownGroupIds[0]],
    })
    expect(foreign.error?.message).toBe('Danh sách đã thay đổi, tải lại trang rồi sắp xếp lại')

    const groups = await admin.rpc('piping_reorder', { p_project: projectId, p_kind: 'group', p_ids: [...ownGroupIds].reverse() })
    expect(groups.error).toBeNull()
    const groupOrder = await admin.from('piping_manpower_groups').select('id').eq('project_id', projectId).order('sort')
    expect((groupOrder.data as { id: string }[]).map((g) => g.id)).toEqual([...ownGroupIds].reverse())

    // A stale value under the new label (planted directly, in another letter
    // case) never surfaces under the renamed column: the rename drops it from
    // every spool, also from one without the old value. Case-only rename.
    expect((await admin.from('piping_spools').update({ extra: { 'Second col': 's2', 'renamed COL': 'stale' } })
      .eq('project_id', otherProjectId).eq('spool_no', 'Q-2')).error).toBeNull()
    const caseOnly = await admin.rpc('piping_rename_spool_column', {
      p_project: otherProjectId, p_column: otherCol, p_label: 'RENAMED col',
    })
    expect(caseOnly.error).toBeNull()
    expect(caseOnly.data).toBe(2)
    const afterCase = await admin.from('piping_spools').select('spool_no, extra').eq('project_id', otherProjectId).order('seq')
    expect(afterCase.data).toEqual([
      { spool_no: 'Q-1', extra: { 'RENAMED col': 'v1', 'Second col': 's1' } },
      { spool_no: 'Q-2', extra: { 'Second col': 's2' } },
    ])

    // Deleting a column strips its values from every spool, in one transaction.
    const removed = await admin.rpc('piping_delete_spool_column', { p_project: otherProjectId, p_column: secondCol })
    expect(removed.error).toBeNull()
    expect(removed.data).toBe(2)
    const afterDelete = await admin.from('piping_spools').select('spool_no, extra').eq('project_id', otherProjectId).order('seq')
    expect(afterDelete.data).toEqual([
      { spool_no: 'Q-1', extra: { 'RENAMED col': 'v1' } },
      { spool_no: 'Q-2', extra: {} },
    ])
    const gone = await admin.from('piping_spool_columns').select('id').eq('id', secondCol)
    expect(gone.data ?? []).toEqual([])
    const missing = await admin.rpc('piping_delete_spool_column', { p_project: otherProjectId, p_column: secondCol })
    expect(missing.error?.message).toBe('Không tìm thấy cột này trong dự án')

    // A disabled project refuses all three; re-enabled afterwards.
    expect((await admin.from('piping_settings').update({ enabled: false }).eq('project_id', otherProjectId)).error).toBeNull()
    try {
      const disabled: [string, Record<string, unknown>][] = [
        ['piping_rename_spool_column', { p_project: otherProjectId, p_column: otherCol, p_label: 'X' }],
        ['piping_delete_spool_column', { p_project: otherProjectId, p_column: otherCol }],
        ['piping_reorder', { p_project: otherProjectId, p_kind: 'column', p_ids: [otherCol] }],
      ]
      for (const [fn, args] of disabled) {
        expect((await admin.rpc(fn, args)).error?.message, fn).toBe('Piping chưa được bật cho dự án này')
      }
    } finally {
      expect((await admin.from('piping_settings').update({ enabled: true }).eq('project_id', otherProjectId)).error).toBeNull()
    }
  })

  // 0041 (Rv8): run on RLSP after every case above, on the state they leave:
  // total Test Pack 10 with entries 2026-09-10 = 5 and today = 4; plan
  // 2026-09-07 = 5, 2026-09-09 = 1; Manpower plan Insulation 2026-09-07 = 3,
  // no Manpower actual; one spool SP-1 (seq 1, line L1-new, PH actual
  // 2026-09-03); Marking hidden.
  it('0041: chart colours -- the admin writes the map, members read it, a non-object is refused (RV8-2)', async () => {
    const initial = await gs.from('piping_settings').select('chart_colors').eq('project_id', projectId).single()
    expect(initial.error).toBeNull()
    expect(initial.data?.chart_colors).toEqual({})

    const set = await admin
      .from('piping_settings').update({ chart_colors: { 'rein.planBar': '#1677ff' } }).eq('project_id', projectId)
    expect(set.error).toBeNull()
    for (const client of [gs, viewer]) {
      const read = await client.from('piping_settings').select('chart_colors').eq('project_id', projectId).single()
      expect(read.data?.chart_colors).toEqual({ 'rein.planBar': '#1677ff' })
    }
    const gsWrite = await gs
      .from('piping_settings').update({ chart_colors: { 'rein.planBar': '#000000' } }).eq('project_id', projectId)
      .select('project_id')
    expect(gsWrite.error).toBeNull()
    expect(gsWrite.data ?? []).toEqual([])
    const notObject = await admin.from('piping_settings').update({ chart_colors: ['#1677ff'] }).eq('project_id', projectId)
    expect(notObject.error?.code).toBe('23514')

    expect((await admin.from('piping_settings').update({ chart_colors: {} }).eq('project_id', projectId)).error).toBeNull()
  })

  it('0041: Update Plan keeps what the file does not carry, admin only, logged with mode update (RV8-5)', async () => {
    for (const client of [gs, viewer]) {
      for (const fn of ['piping_merge_reinstatement_plan', 'piping_merge_manpower_plan', 'piping_merge_spools']) {
        const { error } = await client.rpc(fn, { p_project: projectId, p_rows: [], p_file_name: 'x.xlsx' })
        expect(error?.code, fn).toBe('42501')
      }
    }

    // Reinstatement: 09-07 changes, 09-08 is new, 09-09 is not in the file and stays.
    const rein = await admin.rpc('piping_merge_reinstatement_plan', {
      p_project: projectId, p_file_name: 'r-update.xlsx', p_summary: { mode: 'replace', source: 'test' },
      p_rows: [{ day: '2026-09-07', plan_qty: 6 }, { day: '2026-09-08', plan_qty: 2 }],
    })
    expect(rein.error).toBeNull()
    expect(rein.data).toMatchObject({ source: 'test', mode: 'update', rows: 2, added: 1, changed: 1 })
    const duplicate = await admin.rpc('piping_merge_reinstatement_plan', {
      p_project: projectId, p_file_name: 'r-dup.xlsx',
      p_rows: [{ day: '2026-09-07', plan_qty: 1 }, { day: '2026-09-07', plan_qty: 2 }],
    })
    expect(duplicate.error?.message).toBe('Ngày 07/09/2026 lặp lại trong file')
    const plan = await gs.from('piping_reinstatement_plan').select('day, plan_qty').eq('project_id', projectId).order('day')
    expect((plan.data ?? []).map((r) => `${r.day}=${Number(r.plan_qty)}`))
      .toEqual(['2026-09-07=6', '2026-09-08=2', '2026-09-09=1'])

    // Manpower: a cell of a hidden group is set; the existing cell stays.
    const mp = await admin.rpc('piping_merge_manpower_plan', {
      p_project: projectId, p_file_name: 'm-update.xlsx',
      p_rows: [{ group_id: groupId.Marking, day: '2026-09-08', value: 2 }],
    })
    expect(mp.error).toBeNull()
    expect(mp.data).toMatchObject({ mode: 'update', rows: 1, cells: 1, added: 1, changed: 0 })
    const wrongGroup = await admin.rpc('piping_merge_manpower_plan', {
      p_project: projectId, p_file_name: 'm-wrong.xlsx',
      p_rows: [{ group_id: otherGroupId, day: '2026-09-08', value: 1 }],
    })
    expect(wrongGroup.error?.message).toBe('Nhóm nhân lực không thuộc dự án này')
    const mpPlan = await admin
      .from('piping_manpower_plan').select('group_id, day, value').eq('project_id', projectId).order('day')
    expect((mpPlan.data ?? []).map((r) => `${r.group_id}/${r.day}=${Number(r.value)}`)).toEqual([
      `${groupId.Insulation}/2026-09-07=3`, `${groupId.Marking}/2026-09-08=2`,
    ])

    // Spools: SP-1 is matched -- the filled cells overwrite, the rest and the
    // actual stay, extra merges under the configured spelling; a second SP-1
    // and SP-3 are added after it.
    const [s0] = await spoolIdsBySeq()
    const sp = await admin.rpc('piping_merge_spools', {
      p_project: projectId, p_file_name: 'insulation-update.xlsx',
      p_rows: [
        { spool_no: 'SP-1', test_package_no: 'TP9', ph_plan: '2026-09-02', extra: { zone: 'B' } },
        { spool_no: 'SP-1' },
        { spool_no: 'SP-3', line_no: 'L3' },
      ],
    })
    expect(sp.error).toBeNull()
    expect(sp.data).toMatchObject({ mode: 'update', rows: 3, added: 2, matched: 1, changed: 1 })
    const after = await admin
      .from('piping_spools').select('id, seq, spool_no, line_no, test_package_no, ph_plan, ph_actual, extra')
      .eq('project_id', projectId).order('seq')
    expect(after.data).toEqual([
      {
        id: s0, seq: 1, spool_no: 'SP-1', line_no: 'L1-new', test_package_no: 'TP9', ph_plan: '2026-09-02',
        ph_actual: '2026-09-03', extra: { Zone: 'B' },
      },
      expect.objectContaining({ seq: 2, spool_no: 'SP-1', line_no: null, ph_actual: null }),
      expect.objectContaining({ seq: 3, spool_no: 'SP-3', line_no: 'L3' }),
    ])
    // Blank and null cells keep: nothing changes.
    const same = await admin.rpc('piping_merge_spools', {
      p_project: projectId, p_file_name: 'insulation-same.xlsx',
      p_rows: [{ spool_no: 'SP-1', line_no: '', test_package_no: null, ph_plan: '', extra: { Zone: ' ' } }],
    })
    expect(same.error).toBeNull()
    expect(same.data).toMatchObject({ rows: 1, added: 0, matched: 1, changed: 0 })
    const unconfigured = await admin.rpc('piping_merge_spools', {
      p_project: projectId, p_file_name: 'insulation-bad.xlsx', p_rows: [{ spool_no: 'SP-9', extra: { Nope: 'x' } }],
    })
    expect(unconfigured.error?.message).toBe('Cột "Nope" ở dòng 1 chưa được cấu hình (Cấu hình → Cột thêm)')
    const count = await admin.from('piping_spools').select('id').eq('project_id', projectId)
    expect(count.data).toHaveLength(3)

    const logs = await admin.from('piping_import_log').select('kind, summary').eq('project_id', projectId)
    expect(logs.error).toBeNull()
    expect((logs.data ?? []).filter((r) => r.summary?.mode === 'update').map((r) => r.kind).sort())
      .toEqual(['manpower_plan', 'reinstatement_plan', 'spool_plan', 'spool_plan'])
  })

  it('0041: Actual imports set a day total / a cell, hold the cap and the day rules, admin only (RV8-6)', async () => {
    for (const client of [gs, viewer]) {
      for (const fn of ['piping_import_reinstatement_actual', 'piping_import_manpower_actual']) {
        const { error } = await client.rpc(fn, { p_project: projectId, p_rows: [], p_file_name: 'x.xlsx' })
        expect(error?.code, fn).toBe('42501')
      }
    }
    const entries = async () => {
      const { data, error } = await admin
        .from('piping_reinstatement_actual').select('day, qty, created_by').eq('project_id', projectId).order('day')
      expect(error).toBeNull()
      return (data ?? []).map((r) => `${r.day}=${Number(r.qty)}:${r.created_by === adminId ? 'admin' : 'gs'}`)
    }
    const before = await entries()
    expect(before).toEqual(['2026-09-10=5:gs', `${vnToday()}=4:gs`])

    // The cap holds on the result: 7 on 09-10 plus today's 4 is 11 of 10.
    const over = await admin.rpc('piping_import_reinstatement_actual', {
      p_project: projectId, p_file_name: 'ra.xlsx', p_rows: [{ day: '2026-09-10', qty: 7 }],
    })
    expect(over.error?.message).toBe('Vượt tổng Test Pack (đã có 11 / 10)')
    const future = await admin.rpc('piping_import_reinstatement_actual', {
      p_project: projectId, p_file_name: 'ra.xlsx', p_rows: [{ day: addDays(vnToday(), 1), qty: 1 }],
    })
    expect(future.error?.message).toContain('Không nhập được ngày trong tương lai')
    const repeated = await admin.rpc('piping_import_reinstatement_actual', {
      p_project: projectId, p_file_name: 'ra.xlsx',
      p_rows: [{ day: '2026-09-10', qty: 1 }, { day: '2026-09-10', qty: 2 }],
    })
    expect(repeated.error?.message).toBe('Ngày 10/09/2026 lặp lại trong file')
    const negative = await admin.rpc('piping_import_reinstatement_actual', {
      p_project: projectId, p_file_name: 'ra.xlsx', p_rows: [{ day: '2026-09-10', qty: -1 }],
    })
    expect(negative.error?.message).toBe('Dữ liệu thực tế không hợp lệ (phần tử 1)')
    expect(await entries()).toEqual(before)

    // 09-10 is overwritten (5 -> 3), 09-11 is added, today's total is
    // unchanged and keeps the GS's entry, 09-12 = 0 on an empty day is nothing.
    const imported = await admin.rpc('piping_import_reinstatement_actual', {
      p_project: projectId, p_file_name: 'ra.xlsx', p_summary: { source: 'test' },
      p_rows: [
        { day: '2026-09-10', qty: 3 }, { day: '2026-09-11', qty: 2 },
        { day: vnToday(), qty: 4 }, { day: '2026-09-12', qty: 0 },
      ],
    })
    expect(imported.error).toBeNull()
    expect(imported.data).toMatchObject({ source: 'test', days: 4, added: 1, overwritten: 1 })
    expect(await entries()).toEqual(['2026-09-10=3:admin', '2026-09-11=2:admin', `${vnToday()}=4:gs`])
    // 0 empties a day.
    const emptied = await admin.rpc('piping_import_reinstatement_actual', {
      p_project: projectId, p_file_name: 'ra-0.xlsx', p_rows: [{ day: '2026-09-11', qty: 0 }],
    })
    expect(emptied.data).toMatchObject({ days: 1, added: 0, overwritten: 1 })
    expect(await entries()).toEqual(['2026-09-10=3:admin', `${vnToday()}=4:gs`])
    // No total Test Pack, no import (R-4).
    expect((await admin.from('piping_settings').update({ total_test_packs: null }).eq('project_id', projectId)).error).toBeNull()
    try {
      const noTotal = await admin.rpc('piping_import_reinstatement_actual', {
        p_project: projectId, p_file_name: 'ra.xlsx', p_rows: [{ day: '2026-09-10', qty: 1 }],
      })
      expect(noTotal.error?.message).toBe('Admin chưa nhập tổng Test Pack')
    } finally {
      expect((await admin.from('piping_settings').update({ total_test_packs: 10 }).eq('project_id', projectId)).error).toBeNull()
    }

    // Manpower: a hidden group is allowed, 0 is stored, a second import overwrites.
    const mp = await admin.rpc('piping_import_manpower_actual', {
      p_project: projectId, p_file_name: 'ma.xlsx',
      p_rows: [{ day: '2026-09-10', values: { [groupId.Reinstatement]: 4, [groupId.Marking]: 0 } }],
    })
    expect(mp.error).toBeNull()
    expect(mp.data).toMatchObject({ days: 1, cells: 2, added: 2, overwritten: 0 })
    const mpAgain = await admin.rpc('piping_import_manpower_actual', {
      p_project: projectId, p_file_name: 'ma-2.xlsx',
      p_rows: [{ day: '2026-09-10', values: { [groupId.Reinstatement]: 5 } }],
    })
    expect(mpAgain.data).toMatchObject({ days: 1, cells: 1, added: 0, overwritten: 1 })
    const cells = await admin
      .from('piping_manpower_actual').select('group_id, value, edited_by').eq('project_id', projectId).eq('day', '2026-09-10')
    expect(cells.error).toBeNull()
    const byGroup = new Map((cells.data ?? []).map((r) => [r.group_id, r]))
    expect(Number(byGroup.get(groupId.Reinstatement)?.value)).toBe(5)
    expect(byGroup.get(groupId.Reinstatement)?.edited_by).toBe(adminId)
    expect(Number(byGroup.get(groupId.Marking)?.value)).toBe(0)
    const foreignGroup = await admin.rpc('piping_import_manpower_actual', {
      p_project: projectId, p_file_name: 'ma.xlsx', p_rows: [{ day: '2026-09-10', values: { [otherGroupId]: 1 } }],
    })
    expect(foreignGroup.error?.message).toBe('Nhóm nhân lực không thuộc dự án này')
    const mpFuture = await admin.rpc('piping_import_manpower_actual', {
      p_project: projectId, p_file_name: 'ma.xlsx',
      p_rows: [{ day: addDays(vnToday(), 1), values: { [groupId.Reinstatement]: 1 } }],
    })
    expect(mpFuture.error?.message).toContain('Không nhập được ngày trong tương lai')
    const mpNegative = await admin.rpc('piping_import_manpower_actual', {
      p_project: projectId, p_file_name: 'ma.xlsx', p_rows: [{ day: '2026-09-10', values: { [groupId.Reinstatement]: -1 } }],
    })
    expect(mpNegative.error?.message).toBe('Dữ liệu thực tế không hợp lệ (phần tử 1)')

    const logs = await admin
      .from('piping_import_log').select('kind, file_name, imported_by').eq('project_id', projectId)
      .in('kind', ['reinstatement_actual', 'manpower_actual'])
    expect(logs.error).toBeNull()
    expect((logs.data ?? []).map((r) => `${r.kind}:${r.file_name}`).sort()).toEqual([
      'manpower_actual:ma-2.xlsx', 'manpower_actual:ma.xlsx', 'reinstatement_actual:ra-0.xlsx', 'reinstatement_actual:ra.xlsx',
    ])
    expect((logs.data ?? []).every((r) => r.imported_by === adminId)).toBe(true)
  })

  it('0041: an Actual import refused for order names the milestones Pip ≤ Paint ≤ Insu (RV8-4)', async () => {
    const [s0] = await spoolIdsBySeq()
    const order = await admin.rpc('piping_set_spool_actuals', {
      p_project: projectId, p_import_file: 'actual-order.xlsx',
      p_changes: [{ spool_id: s0, milestone: 'ih', date: '2026-09-01' }],
    })
    expect(order.error?.message)
      .toBe('Spool SP-1: ngày thực tế phải theo thứ tự Pip ≤ Paint ≤ Insu. Không có dữ liệu nào được ghi.')
  })
})
