import { createClient, FunctionsHttpError, type SupabaseClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { toAuthEmail } from '../src/config'

/*
  Vật tư 3.0.0 (0043-0051, spec 2026-12-05-vattu §1 VT-ROLE-2/3, §21 B4/B43),
  observed through real sessions of the four roles against the linked dev
  project: every active account reads every vt_ table, view and file; only the
  admin reads the three admin tables; the Thủ kho (storekeeper) runs every
  writer function and is refused every admin one; a GS or a Visitor is refused
  every write; storage `vattu` takes writes per folder.

  OWNER-RUN ONLY: it writes to the live database. Skipped unless
  .env.test.local names the admin AND the storekeeper fixture accounts (see
  .env.test.local.example and supabase/README.md). The GS and the Visitor are
  throwaway accounts made through admin-users, not the shared rlstest-gs: the
  other suites flip and rename that one mid-run, and Vitest runs files in
  parallel.

  Nothing it writes can be removed by a session: 0045 grants no DELETE on any
  vt_ table, by design. Every row hangs off the run-stamped keys below and is
  purged by tests/rls-teardown.sql, which the Vitest global teardown runs.
  The two storage objects keep fixed names and are overwritten by every run
  (no storage policy deletes, and storage rows are not deleted by SQL).
*/

const url = process.env.VITE_SUPABASE_URL
const anon = process.env.VITE_SUPABASE_ANON_KEY
const adminUsername = process.env.RLS_TEST_ADMIN_USERNAME
const adminPassword = process.env.RLS_TEST_ADMIN_PASSWORD
const skUsername = process.env.RLS_TEST_STOREKEEPER_USERNAME
const skPassword = process.env.RLS_TEST_STOREKEEPER_PASSWORD

const configured = Boolean(url && anon && adminUsername && adminPassword && skUsername && skPassword)

/**
 * One stamp per run. tests/rls-teardown.sql purges by the prefixes: project
 * and material codes and Mã quản lý `RLSV-…`, warehouse and usage place names
 * `RLSV …`, import file names `rlsv-…`.
 */
const RUN = Date.now().toString(36)
const PROJECT_CODE = `RLSV-${RUN}`
const CODE = {
  vt: `RLSV-${RUN}-VT`,
  vt2: `RLSV-${RUN}-VT2`,
  cc: `RLSV-${RUN}-CC`,
  son: `RLSV-${RUN}-SON`,
}

/** Fixed names, overwritten by every run (see the header). */
const MATERIAL_OBJECT = 'materials/rlsv-test.jpg'
const REPAIR_OBJECT = 'repairs/rlsv-test.pdf'

/** tests/rls-teardown.sql deletes accounts by this prefix. */
const EF_USERNAME_PREFIX = 'rlstest-ef-'

/** A well-formed uuid that is no row's id: the caller check refuses before any lookup. */
const NO_ID = '00000000-0000-4000-8000-0000000000fe'

const throwawayPassword = () => `${randomUUID()}${randomUUID()}`.replace(/-/g, '')

/** Today's calendar date in Vietnam, YYYY-MM-DD -- the day vt_today() calls today. */
const vnToday = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

async function signIn(username: string, password: string): Promise<{ client: SupabaseClient; userId: string }> {
  const client = createClient(url!, anon!, { auth: { persistSession: false } })
  const { data, error } = await client.auth.signInWithPassword({ email: toAuthEmail(username), password })
  expect(error).toBeNull()
  return { client, userId: data.user!.id }
}

/** Calls a function that must succeed and returns its result. */
async function ok<T>(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await client.rpc(fn, args)
  expect(error, `${fn}: ${error?.message}`).toBeNull()
  return data as T
}

/**
 * Every write function by its argument names (PostgREST matches by name, so a
 * renamed argument fails here as PGRST202 instead of passing quietly). The
 * values are placeholders: the caller check comes first in every one of them.
 */
const WRITER_RPCS: [string, Record<string, unknown>][] = [
  ['vt_save_request', { p: {} }],
  ['vt_update_request', { p_request: NO_ID, p: {} }],
  ['vt_update_request_lines', { p_line_ids: [NO_ID], p: {} }],
  ['vt_cancel_request_line', { p_line: NO_ID }],
  ['vt_add_delivery', { p: {} }],
  ['vt_put_away', { p: {} }],
  ['vt_other_in', { p: {} }],
  ['vt_transfer', { p: {} }],
  ['vt_transfer_asset', { p_asset: NO_ID, p_warehouse: NO_ID, p_location: null, p_on: '2026-01-01' }],
  ['vt_create_issue', { p: {} }],
  ['vt_create_return', { p: {} }],
  ['vt_set_return_file', { p_return: NO_ID, p_path: `repairs/${NO_ID}.pdf` }],
  ['vt_repair_done', { p_asset: NO_ID, p_warehouse: NO_ID, p_location: null, p_on: '2026-01-01' }],
  ['vt_dispose_asset', { p_asset: NO_ID, p_on: '2026-01-01', p_note: null }],
  ['vt_save_asset', { p: {} }],
  ['vt_import_assets', { p: { projects: [], rows: [] }, p_file_name: 'rlsv-refused.xlsx', p_summary: {} }],
]

const ADMIN_RPCS: [string, Record<string, unknown>][] = [
  // 0046
  ['vt_save_settings', { p: {} }],
  ['vt_set_alert_recipients', { p_emails: [] }],
  ['vt_save_warehouse', { p_id: null, p_name: 'RLSV refused', p_active: true }],
  ['vt_save_location', { p_id: null, p_warehouse: NO_ID, p_name: 'RLSV refused', p_active: true }],
  ['vt_save_usage_location', { p_id: null, p_name: 'RLSV refused', p_active: true }],
  ['vt_reorder', { p_kind: 'warehouse', p_ids: [] }],
  ['vt_save_material', { p: {} }],
  ['vt_set_material_images', { p_items: [] }],
  ['vt_import_materials', { p_rows: [], p_file_name: 'rlsv-refused.xlsx', p_summary: {} }],
  ['vt_create_project', { p: {} }],
  ['vt_update_project', { p_project: NO_ID, p: {} }],
  ['vt_import_projects', { p_rows: [], p_file_name: 'rlsv-refused.xlsx', p_summary: {} }],
  ['vt_import_budget', { p_rows: [], p_mode: 'update', p_file_name: 'rlsv-refused.xlsx', p_summary: {} }],
  ['vt_update_budget_line', { p_project: NO_ID, p_material: NO_ID, p_qty: 1, p_note: null }],
  ['vt_save_opening', { p_id: null, p: {} }],
  ['vt_import_opening', { p_rows: [], p_file_name: 'rlsv-refused.xlsx', p_summary: {} }],
  ['vt_adjust_stock', { p: {} }],
  ['vt_save_batch_dates', { p_batch: NO_ID, p_mfg: null, p_expiry: '2026-01-01' }],
  ['vt_cancel_movement', { p_movement: NO_ID }],
  // 0047
  ['vt_edit_delivery', { p_delivery: NO_ID, p: {} }],
  ['vt_cancel_delivery', { p_delivery: NO_ID }],
  ['vt_edit_issue', { p_issue: NO_ID, p: {} }],
  ['vt_cancel_issue', { p_issue: NO_ID, p_reason: 'RLSV refused' }],
  ['vt_cancel_return', { p_return: NO_ID }],
  ['vt_deactivate_asset', { p_asset: NO_ID }],
  // 0048
  ['vt_import_request_history', { p: {}, p_file_name: 'rlsv-refused.xlsx', p_summary: {} }],
  ['vt_import_issue_history', { p: {}, p_file_name: 'rlsv-refused.xlsx', p_summary: {} }],
]

/** The three tables only the admin reads (B4). */
const ADMIN_TABLES = ['vt_alert_recipients', 'vt_import_log', 'vt_audit_log']

async function expectRefused(client: SupabaseClient, rpcs: [string, Record<string, unknown>][]) {
  const codes: Record<string, string | undefined> = {}
  for (const [fn, args] of rpcs) {
    const { error } = await client.rpc(fn, args)
    codes[fn] = error?.code
  }
  // One assertion over the whole map, so a failure names every function that
  // let the caller through (or no longer matches its argument names).
  expect(codes).toEqual(Object.fromEntries(rpcs.map(([fn]) => [fn, '42501'])))
}

it.skipIf(configured || process.env.RLS_TESTS_REQUIRED !== '1')(
  'fails loudly instead of silently skipping when RLS_TESTS_REQUIRED=1',
  () => {
    throw new Error(
      'RLS_TESTS_REQUIRED=1 but the Vật tư integration suite is not configured: set ' +
        'VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, RLS_TEST_ADMIN_USERNAME, RLS_TEST_ADMIN_PASSWORD, ' +
        'RLS_TEST_STOREKEEPER_USERNAME and RLS_TEST_STOREKEEPER_PASSWORD in .env.test.local.',
    )
  },
)

// Round trips against the live project, many per test: 30 s, not the 5 s
// default (60 s for the set-up, which also calls admin-users twice).
describe.skipIf(!configured)('Vật tư 0043-0051: roles, RLS and storage', { timeout: 30_000 }, () => {
  let admin: SupabaseClient
  let gs: SupabaseClient
  let sk: SupabaseClient
  let viewer: SupabaseClient
  let skUserId: string
  const today = vnToday()

  // Scratch rows, filled as the writer flow runs.
  let projectId: string
  let warehouseId: string
  let locA: string
  let locB: string
  let usageId: string
  const mat: Record<keyof typeof CODE, string> = { vt: '', vt2: '', cc: '', son: '' }
  let requestId: string
  const lineOf: Record<string, string> = {}
  let deliveryVt: string
  let deliveryCc: string
  let assetIds: string[] = []
  let issueId: string
  let returnId: string

  const asStorekeeper = () => ({ employee_id: null, profile_id: skUserId })

  /** A signed-in throwaway account made by admin-users; 0037 wants a unique name. */
  const throwawayAccount = async (role: 'gs' | 'viewer', memberOf: string | null) => {
    const username = `${EF_USERNAME_PREFIX}vt-${role}-${RUN}`
    const password = throwawayPassword()
    const created = await admin.functions.invoke('admin-users', {
      body: {
        action: 'create', username, fullName: `RLS Vật tư ${role} ${RUN}`, password, role,
        ...(memberOf ? { projectId: memberOf } : {}),
      },
    })
    if (created.error instanceof FunctionsHttpError) {
      throw new Error(`admin-users create ${role}: ${created.error.context.status}`)
    }
    expect(created.error).toBeNull()
    return (await signIn(username, password)).client
  }

  beforeAll(async () => {
    admin = (await signIn(adminUsername!, adminPassword!)).client
    const storekeeper = await signIn(skUsername!, skPassword!)
    sk = storekeeper.client
    skUserId = storekeeper.userId

    // Every movement below is dated today; a Ngày tồn đầu after today (B29,
    // R-FUTUREOPEN) would refuse them all for a reason that is not RLS.
    const settings = await admin.from('vt_settings').select('opening_date').eq('id', 1).single()
    expect(settings.error).toBeNull()
    const opening = settings.data?.opening_date as string | null
    expect(opening === null || opening <= today, `vt_settings.opening_date ${opening} is after today`).toBe(true)

    // The admin's master data: a project, a warehouse with two locations, a
    // usage place, four materials (VTTH ×2, CCDC, VTTH Sơn: batch by default)
    // through the catalogue import, and one budget line.
    projectId = await ok<string>(admin, 'vt_create_project', {
      p: { name: `RLS Vật tư ${RUN}`, code: PROJECT_CODE, manager: null, start_date: null, end_date: null },
    })
    warehouseId = await ok<string>(admin, 'vt_save_warehouse', {
      p_id: null, p_name: `RLSV Kho ${RUN}`, p_active: true,
    })
    locA = await ok<string>(admin, 'vt_save_location', {
      p_id: null, p_warehouse: warehouseId, p_name: 'RLSV A', p_active: true,
    })
    locB = await ok<string>(admin, 'vt_save_location', {
      p_id: null, p_warehouse: warehouseId, p_name: 'RLSV B', p_active: true,
    })
    // A GS (member of this run's project only) and a Visitor (no project since
    // NL-05) of their own, deleted by tests/rls-teardown.sql with every
    // rlstest-ef- account.
    gs = await throwawayAccount('gs', projectId)
    viewer = await throwawayAccount('viewer', null)

    usageId = await ok<string>(admin, 'vt_save_usage_location', {
      p_id: null, p_name: `RLSV Nơi dùng ${RUN}`, p_active: true,
    })
    const row = (n: number, code: string, grp: string) => ({
      row: n, code, name: `RLS ${grp} ${RUN}`, grp, unit: 'Cái', unit_price: null, warn_threshold: null,
      spec: null, active: null, batch_tracked: null,
    })
    const imported = await ok<{ ids: Record<string, string> }>(admin, 'vt_import_materials', {
      p_rows: [row(2, CODE.vt, 'VTTH'), row(3, CODE.vt2, 'VTTH'), row(4, CODE.cc, 'CCDC'), row(5, CODE.son, 'VTTH_SON')],
      p_file_name: `rlsv-materials-${RUN}.xlsx`,
      p_summary: {},
    })
    for (const key of Object.keys(CODE) as (keyof typeof CODE)[]) {
      mat[key] = imported.ids[CODE[key].toLowerCase()]
      expect(mat[key], CODE[key]).toBeTruthy()
    }
    await ok(admin, 'vt_update_budget_line', { p_project: projectId, p_material: mat.vt, p_qty: 8, p_note: null })
  }, 60_000)

  it('the predicates tell the four roles apart', async () => {
    const read = async (client: SupabaseClient) => {
      const out: Record<string, unknown> = {}
      for (const fn of ['vt_can_read', 'vt_is_writer', 'vt_is_admin', 'is_storekeeper']) {
        const { data, error } = await client.rpc(fn)
        expect(error, fn).toBeNull()
        out[fn] = data
      }
      return out
    }
    expect(await read(admin)).toEqual({ vt_can_read: true, vt_is_writer: true, vt_is_admin: true, is_storekeeper: false })
    expect(await read(sk)).toEqual({ vt_can_read: true, vt_is_writer: true, vt_is_admin: false, is_storekeeper: true })
    expect(await read(gs)).toEqual({ vt_can_read: true, vt_is_writer: false, vt_is_admin: false, is_storekeeper: false })
    expect(await read(viewer)).toEqual({ vt_can_read: true, vt_is_writer: false, vt_is_admin: false, is_storekeeper: false })
  })

  it('storekeeper: uploads a request, edits its header, sets a line status and cancels a line', async () => {
    const saved = await ok<{ request_id: string; added: number }>(sk, 'vt_save_request', {
      p: {
        number: `RLSV-${RUN}-YCDX`, project_id: projectId, request_date: today, approver_name: 'RLS Duyệt',
        note: null, source_file: `rlsv-${RUN}.docx`,
        lines: [
          { seq: 1, material_id: mat.vt, unit: 'Cái', qty: 10, qty_on_hand: null, need_by: null },
          { seq: 2, material_id: mat.vt2, unit: 'Cái', qty: 1, qty_on_hand: null, need_by: null },
          { seq: 3, material_id: mat.cc, unit: 'Cái', qty: 2, qty_on_hand: null, need_by: null },
        ],
      },
    })
    expect(saved.added).toBe(3)
    requestId = saved.request_id
    const lines = await sk.from('vt_request_lines').select('id, material_id').eq('request_id', requestId)
    expect(lines.error).toBeNull()
    for (const l of lines.data as { id: string; material_id: string }[]) lineOf[l.material_id] = l.id

    await ok(sk, 'vt_update_request', { p_request: requestId, p: { approver_name: 'RLS Duyệt 2', note: 'RLS' } })
    expect(await ok<number>(sk, 'vt_update_request_lines', {
      p_line_ids: [lineOf[mat.vt]], p: { purchase_status: 'shipping', ycxk_no: `RLSV-${RUN}-YCXK` },
    })).toBe(1)
    await ok(sk, 'vt_cancel_request_line', { p_line: lineOf[mat.vt2] })
  })

  it('storekeeper: receives, puts away by quantity and as assets, and takes in a batch with Nhập khác', async () => {
    deliveryVt = await ok<string>(sk, 'vt_add_delivery', {
      p: { line_id: lineOf[mat.vt], delivered_on: today, qty: 10, warehouse_id: warehouseId, note: null },
    })
    deliveryCc = await ok<string>(sk, 'vt_add_delivery', {
      p: { line_id: lineOf[mat.cc], delivered_on: today, qty: 2, warehouse_id: warehouseId, note: null },
    })
    // 8 of 10: the other 2 stay in vt_pending_putaway for the read checks.
    const byQty = await ok<{ movement_ids: string[] }>(sk, 'vt_put_away', {
      p: {
        delivery_id: deliveryVt, warehouse_id: warehouseId, location_id: locA, occurred_on: today,
        parts: [{ qty: 8, batch: null }], assets: [],
      },
    })
    expect(byQty.movement_ids).toHaveLength(1)
    const asAssets = await ok<{ asset_ids: string[] }>(sk, 'vt_put_away', {
      p: {
        delivery_id: deliveryCc, warehouse_id: warehouseId, location_id: locA, occurred_on: today,
        parts: [], assets: [{ mgmt_code: `RLSV-${RUN}-A1` }, { mgmt_code: `RLSV-${RUN}-A2` }],
      },
    })
    expect(asAssets.asset_ids).toHaveLength(2)
    assetIds = asAssets.asset_ids

    const otherIn = await ok<{ movement_ids: string[] }>(sk, 'vt_other_in', {
      p: {
        material_id: mat.son, warehouse_id: warehouseId, location_id: locA, occurred_on: today,
        reason: 'RLS nhập khác',
        parts: [{ qty: 5, batch: { batch_no: `RLSV-${RUN}-LO`, mfg_date: null, expiry_date: addDays(today, 365) } }],
        assets: [],
      },
    })
    expect(otherIn.movement_ids).toHaveLength(1)
  })

  it('storekeeper: moves a stock row and an asset to another location', async () => {
    await ok<string>(sk, 'vt_transfer', {
      p: {
        material_id: mat.vt, from_warehouse_id: warehouseId, from_location_id: locA, batch_id: null,
        to_warehouse_id: warehouseId, to_location_id: locB, qty: 3, occurred_on: today,
      },
    })
    await ok(sk, 'vt_transfer_asset', { p_asset: assetIds[0], p_warehouse: warehouseId, p_location: locB, p_on: today })
  })

  it('storekeeper: issues a quantity line and an asset to the project', async () => {
    const issued = await ok<{ issue_id: string; lines: unknown[] }>(sk, 'vt_create_issue', {
      p: {
        project_id: projectId, issued_on: today,
        requester: asStorekeeper(), issuer: asStorekeeper(), receiver: asStorekeeper(),
        usage_location_id: usageId, note: null,
        lines: [
          // locA holds 8 - 3 = 5.
          { material_id: mat.vt, qty: 4, warehouse_id: warehouseId, location_id: locA, batch_id: null,
            asset_id: null, expired_confirmed: false },
          { material_id: null, qty: 1, warehouse_id: null, location_id: null, batch_id: null,
            asset_id: assetIds[0], expired_confirmed: false },
        ],
      },
    })
    expect(issued.lines).toHaveLength(2)
    issueId = issued.issue_id
  })

  it('storekeeper: takes a damaged asset back, files the repair slip, repairs it; the admin disposes of another (R-DISPOSE)', async () => {
    const returned = await ok<string[]>(sk, 'vt_create_return', {
      p: {
        asset_ids: [assetIds[0]], returned_on: today, project_id: null,
        returner: asStorekeeper(), receiver: asStorekeeper(), condition: 'damaged',
        warehouse_id: warehouseId, location_id: locA, damage_note: 'RLS hỏng', repair_slip_no: `RLSV-${RUN}-SC`,
      },
    })
    expect(returned).toHaveLength(1)
    returnId = returned[0]
    await ok(sk, 'vt_set_return_file', { p_return: returnId, p_path: `repairs/${returnId}.pdf` })
    await ok(sk, 'vt_repair_done', { p_asset: assetIds[0], p_warehouse: warehouseId, p_location: locA, p_on: today })
    // 0052 (R-DISPOSE): an asset in stock is the admin's to dispose of.
    const { error } = await sk.rpc('vt_dispose_asset', { p_asset: assetIds[1], p_on: today, p_note: 'RLS thanh lý' })
    expect(error?.message).toBe('Chỉ admin được thanh lý tài sản trong kho')
    await ok(admin, 'vt_dispose_asset', { p_asset: assetIds[1], p_on: today, p_note: 'RLS thanh lý' })
  })

  it('storekeeper: registers an asset and imports new assets (C11, CR-8)', async () => {
    const assetFields = { full_name: null, model: null, maker: null, unit: 'Cái', team: null, dept: null, remark: null }
    await ok<string>(sk, 'vt_save_asset', {
      p: {
        mgmt_code: `RLSV-${RUN}-A3`, material_id: mat.cc, name: `RLS tài sản ${RUN}`, ...assetFields,
        warehouse_id: warehouseId, location_id: locB,
      },
    })
    const imported = await ok<{ added: number }>(sk, 'vt_import_assets', {
      p: {
        projects: [],
        rows: [{
          row: 2, mgmt_code: `RLSV-${RUN}-A4`, material_id: mat.cc, name: `RLS nhập ${RUN}`, ...assetFields,
          project_code: null, kx_warehouse_id: warehouseId, received_on: null, returned_on: null,
          return_due_on: null, holder_code: null, holder_name: null, place_warehouse_id: null,
        }],
      },
      p_file_name: `rlsv-assets-${RUN}.xlsx`,
      p_summary: {},
    })
    expect(imported.added).toBe(1)
  })

  it('storekeeper: every admin-only function is refused with 42501', async () => {
    await expectRefused(sk, ADMIN_RPCS)
  })

  it('gs and viewer: every write function, writer or admin, is refused with 42501', async () => {
    await expectRefused(gs, [...WRITER_RPCS, ...ADMIN_RPCS])
    await expectRefused(viewer, [...WRITER_RPCS, ...ADMIN_RPCS])
  })

  it('nobody signed in calls vt_digest_call, the admin included (0049: pg_cron only)', async () => {
    for (const client of [admin, sk, gs]) {
      const { error } = await client.rpc('vt_digest_call')
      expect(error?.code).toBe('42501')
    }
  })

  it('gs, viewer and storekeeper read every vt_ table and view (vt_can_read, 0045)', async () => {
    // The 17 vt_can_read tables and the 5 views, each filtered to a row this
    // run wrote, so an empty answer is a refusal and not an empty table.
    const reads: [string, string, string | string[]][] = [
      ['vt_settings', 'id', '1'],
      ['vt_warehouses', 'id', warehouseId],
      ['vt_locations', 'warehouse_id', warehouseId],
      ['vt_usage_locations', 'id', usageId],
      ['vt_materials', 'id', Object.values(mat)],
      ['vt_budget_lines', 'project_id', projectId],
      ['vt_budget_history', 'project_id', projectId],
      ['vt_requests', 'project_id', projectId],
      ['vt_request_lines', 'request_id', requestId],
      ['vt_deliveries', 'line_id', [lineOf[mat.vt], lineOf[mat.cc]]],
      ['vt_batches', 'material_id', mat.son],
      ['vt_assets', 'material_id', mat.cc],
      ['vt_movements', 'material_id', [mat.vt, mat.son]],
      ['vt_issues', 'project_id', projectId],
      ['vt_issue_lines', 'issue_id', issueId],
      ['vt_returns', 'asset_id', assetIds[0]],
      ['vt_asset_events', 'asset_id', assetIds[0]],
      ['vt_stock', 'material_id', mat.vt],
      ['vt_material_list', 'id', mat.vt],
      ['vt_line_progress', 'line_id', lineOf[mat.vt]],
      ['vt_pending_putaway', 'delivery_id', deliveryVt],
      ['vt_project_material', 'project_id', projectId],
    ]
    for (const [role, client] of [['gs', gs], ['viewer', viewer], ['storekeeper', sk]] as const) {
      const counts: Record<string, number | string> = {}
      for (const [table, column, value] of reads) {
        const q = client.from(table).select(column)
        const { data, error } = await (Array.isArray(value) ? q.in(column, value) : q.eq(column, value))
        counts[table] = error ? `error ${error.code}` : (data ?? []).length
      }
      const empty = Object.entries(counts).filter(([, n]) => typeof n !== 'number' || n === 0)
      expect(empty, `${role} could not read`).toEqual([])
    }
  })

  it('gs, viewer and storekeeper call the read functions and see this run', async () => {
    for (const client of [gs, viewer, sk]) {
      const projects = await client.rpc('vt_projects').eq('id', projectId)
      expect(projects.error).toBeNull()
      expect(projects.data).toHaveLength(1)
      const people = await client.rpc('vt_people').eq('id', skUserId)
      expect(people.error).toBeNull()
      expect(people.data).toHaveLength(1)
      const between = await client.rpc('vt_project_material_between', { p_from: null, p_to: null })
        .eq('project_id', projectId)
      expect(between.error).toBeNull()
      expect((between.data ?? []).length).toBeGreaterThan(0)
      const monthly = await client.rpc('vt_monthly_figures', { p_from: null, p_to: null }).eq('project_id', projectId)
      expect(monthly.error).toBeNull()
      expect((monthly.data ?? []).length).toBeGreaterThan(0)
    }
  })

  it('only the admin reads vt_alert_recipients, vt_import_log and vt_audit_log (B4)', async () => {
    // Positive controls: this run's catalogue import and the audit row of its
    // warehouse. vt_alert_recipients has none of its own (the suite does not
    // touch the live recipient list), so its refusal is asserted only when the
    // admin reads at least one row; an empty table would make it vacuous.
    const log = await admin.from('vt_import_log').select('id').eq('file_name', `rlsv-materials-${RUN}.xlsx`)
    expect(log.error).toBeNull()
    expect(log.data).toHaveLength(1)
    const audit = await admin.from('vt_audit_log').select('id').eq('table_name', 'vt_warehouses').eq('row_id', warehouseId)
    expect(audit.error).toBeNull()
    expect((audit.data ?? []).length).toBeGreaterThan(0)
    const recipients = await admin.from('vt_alert_recipients').select('id').limit(1)
    expect(recipients.error).toBeNull()
    const tables = (recipients.data ?? []).length > 0
      ? ADMIN_TABLES
      : ADMIN_TABLES.filter((t) => t !== 'vt_alert_recipients')
    if (tables.length < ADMIN_TABLES.length) {
      console.info('vt_alert_recipients: skipped, the admin reads no row (no positive control)')
    }

    for (const client of [sk, gs, viewer]) {
      for (const table of tables) {
        const { data, error } = await client.from(table).select('id').limit(1)
        expect(error, table).toBeNull()
        expect(data, table).toEqual([])
      }
    }
  })

  it('no client writes a vt_ table directly, the admin included (writes go through the functions)', async () => {
    for (const client of [admin, sk]) {
      const inserted = await client.from('vt_warehouses').insert({ name: `RLSV direct ${RUN}` })
      expect(inserted.error?.code).toBe('42501')
      const updated = await client.from('vt_materials').update({ name: 'RLSV direct' }).eq('id', mat.vt)
      expect(updated.error?.code).toBe('42501')
      const deleted = await client.from('vt_movements').delete().eq('material_id', mat.vt)
      expect(deleted.error?.code).toBe('42501')
    }
  })

  describe('storage bucket vattu (B43)', () => {
    const body = (text: string) => Buffer.from(text, 'utf8')
    const upload = (client: SupabaseClient, path: string, contentType: string, upsert: boolean) =>
      client.storage.from('vattu').upload(path, body(`rls vattu ${RUN}`), { contentType, upsert })

    it('the admin writes under materials/ and nowhere outside the two folders', async () => {
      expect((await upload(admin, MATERIAL_OBJECT, 'image/jpeg', true)).error).toBeNull()
      const elsewhere = await upload(admin, `other/rlsv-${RUN}.jpg`, 'image/jpeg', false)
      expect(elsewhere.error?.message).toMatch(/row-level security/i)
    })

    it('the storekeeper writes under repairs/ and is refused under materials/', async () => {
      expect((await upload(sk, REPAIR_OBJECT, 'application/pdf', true)).error).toBeNull()
      const refused = await upload(sk, `materials/rlsv-sk-${RUN}.jpg`, 'image/jpeg', false)
      expect(refused.error?.message).toMatch(/row-level security/i)
    })

    it('gs and viewer write nowhere', async () => {
      for (const client of [gs, viewer]) {
        for (const [path, type] of [
          [`materials/rlsv-ro-${RUN}.jpg`, 'image/jpeg'],
          [`repairs/rlsv-ro-${RUN}.pdf`, 'application/pdf'],
        ]) {
          const refused = await upload(client, path, type, false)
          expect(refused.error?.message, path).toMatch(/row-level security/i)
        }
      }
    })

    it('every role reads both files', async () => {
      for (const client of [admin, sk, gs, viewer]) {
        for (const path of [MATERIAL_OBJECT, REPAIR_OBJECT]) {
          const { data, error } = await client.storage.from('vattu').download(path)
          expect(error, path).toBeNull()
          expect(data, path).not.toBeNull()
        }
      }
    })
  })
})
