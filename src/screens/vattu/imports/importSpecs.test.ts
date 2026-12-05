import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeContext, material, person, project, warehouse } from '../../../domain/vattu/__fixtures__/context'
import type {
  AssetImportRow, BudgetImportRow, CatalogueRow, IssueHistoryIssue, OpeningImportRow, ProjectImportRow,
  RequestHistoryRequest, SheetImage, VtWorkbook,
} from '../../../domain/vattu/imports/types'
import type { Batch, BudgetLine, Movement } from '../../../domain/vattu/types'
import { assetsSpec } from './assetsImport'
import { budgetSpec } from './budgetImport'
import { catalogueSpec, imageUploadProgress } from './catalogueImport'
import { importContext } from './importContext'
import { issueHistorySpec } from './issueHistoryImport'
import { openingSpec } from './openingImport'
import { projectsSpec } from './projectsImport'
import { requestHistorySpec } from './requestHistoryImport'

const api = vi.hoisted(() => ({
  importMaterials: vi.fn(),
  setMaterialImages: vi.fn(),
  uploadVattuFile: vi.fn(),
  importProjects: vi.fn(),
  importBudget: vi.fn(),
  listBudgetLines: vi.fn(),
  importOpening: vi.fn(),
  listMovements: vi.fn(),
  listBatches: vi.fn(),
  listVtProjects: vi.fn(),
  importRequestHistory: vi.fn(),
  importIssueHistory: vi.fn(),
  importAssets: vi.fn(),
  listAssets: vi.fn(),
  listRequests: vi.fn(),
}))
vi.mock('../../../lib/vattuApi', () => ({
  ...api,
  materialImagePath: (id: string) => `materials/${id}.jpg`,
}))
const listEmployees = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/employeesApi', () => ({ listEmployees: (all: boolean) => listEmployees(all) }))
const resize = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/image', () => ({ resizeToJpeg: (b: Blob) => resize(b) }))

const WB: VtWorkbook = { sheets: [], images: [] }
const RESULT = { logId: 'log-1', summary: {} }

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset()
  resize.mockReset()
})

function image(row: number): SheetImage {
  return { sheetName: 'DIM_Vattu', row, col: 8, extension: 'png', data: new Uint8Array([1, 2, 3]) }
}

function catalogueRow(code: string, over: Partial<CatalogueRow> = {}): CatalogueRow {
  return {
    row: 2, code, name: `Tên ${code}`, grp: 'VTTH', unit: 'Cái', unitPrice: null, warnThreshold: null, spec: null,
    active: null, batchTracked: null, image: null, ...over,
  }
}

const commitArgs = <P>(rows: P[], over: Record<string, unknown> = {}) => ({
  rows, mode: null, mapping: {}, options: {}, fileName: 'f.xlsx', summary: { rows: rows.length }, workbook: WB, ...over,
})

describe('catalogueSpec (CAT-3)', () => {
  it('previews added, changed (field by field) and unchanged codes, and the images it will upload', async () => {
    const ctx = makeContext({ materials: [material('A', 'Cái'), material('B', 'Cái')] })
    const rows = [
      catalogueRow('A'),
      catalogueRow('B', { unitPrice: 12000, active: false, image: image(3) }),
      catalogueRow('C', { image: image(4) }),
    ]
    const p = await catalogueSpec.preview(rows, ctx, null, {})
    expect(p.counts).toEqual([
      { label: 'thêm', value: 1 }, { label: 'sửa', value: 1 }, { label: 'không đổi', value: 1 },
    ])
    expect(p.lines).toEqual([
      { key: 'add:C', change: 'added', label: 'C · Tên C', from: null, to: null },
      { key: 'chg:B:Đơn giá', change: 'changed', label: 'B · Đơn giá', from: '-', to: '12.000' },
      { key: 'chg:B:Trạng thái', change: 'changed', label: 'B · Trạng thái', from: 'Đang sử dụng', to: 'Ngừng sử dụng' },
    ])
    expect(p.consequences).toEqual(['2 ảnh được nén và tải lên'])
  })

  it('commits the rows without images, then resizes and uploads each image to materials/<id>.jpg', async () => {
    api.importMaterials.mockResolvedValue({ ...RESULT, ids: { a: 'id-a', b: 'id-b' } })
    resize.mockImplementation(async () => new Blob(['jpg']))
    api.uploadVattuFile.mockResolvedValue(undefined)
    api.setMaterialImages.mockResolvedValue(2)
    const rows = [catalogueRow('A', { image: image(2) }), catalogueRow(' b ', { row: 3, image: image(3) }), catalogueRow('C', { row: 4 })]
    const r = await catalogueSpec.commit(commitArgs(rows))
    expect(api.importMaterials).toHaveBeenCalledWith({
      rows: rows.map(({ image: _i, ...rest }) => rest),
      fileName: 'f.xlsx',
      summary: { rows: 3 },
    })
    expect(api.uploadVattuFile.mock.calls.map((c) => [c[0], c[2]])).toEqual([
      ['materials/id-a.jpg', 'image/jpeg'], ['materials/id-b.jpg', 'image/jpeg'],
    ])
    expect(api.setMaterialImages).toHaveBeenCalledWith([
      { materialId: 'id-a', path: 'materials/id-a.jpg' }, { materialId: 'id-b', path: 'materials/id-b.jpg' },
    ])
    expect(r).toMatchObject({ logId: 'log-1', images: 2, imageFailures: [] })
  })

  it('reports the image uploads as they go, and nothing once done', async () => {
    api.importMaterials.mockResolvedValue({ ...RESULT, ids: { a: 'id-a', b: 'id-b' } })
    resize.mockResolvedValue(new Blob(['jpg']))
    api.uploadVattuFile.mockResolvedValue(undefined)
    api.setMaterialImages.mockResolvedValue(2)
    const seen: unknown[] = []
    const stop = imageUploadProgress.subscribe(() => seen.push(imageUploadProgress.get()))
    await catalogueSpec.commit(commitArgs([catalogueRow('A', { image: image(2) }), catalogueRow('B', { image: image(3) })]))
    stop()
    expect(seen).toEqual([{ done: 0, total: 2 }, { done: 1, total: 2 }, { done: 2, total: 2 }, null])
  })

  it('reports an image that fails without failing the import', async () => {
    api.importMaterials.mockResolvedValue({ ...RESULT, ids: { a: 'id-a', b: 'id-b' } })
    resize.mockImplementationOnce(async () => {
      throw new Error('Ảnh lớn hơn 2 MB sau khi nén')
    }).mockImplementation(async () => new Blob(['jpg']))
    api.uploadVattuFile.mockResolvedValue(undefined)
    api.setMaterialImages.mockResolvedValue(1)
    const r = await catalogueSpec.commit(commitArgs([catalogueRow('A', { image: image(2) }), catalogueRow('B', { image: image(3) })]))
    expect(api.setMaterialImages).toHaveBeenCalledWith([{ materialId: 'id-b', path: 'materials/id-b.jpg' }])
    expect(r).toMatchObject({ images: 1, imageFailures: ['A: Ảnh lớn hơn 2 MB sau khi nén'] })
  })

  it('reports every image as failed when the image paths cannot be saved', async () => {
    api.importMaterials.mockResolvedValue({ ...RESULT, ids: { a: 'id-a' } })
    resize.mockResolvedValue(new Blob(['jpg']))
    api.uploadVattuFile.mockResolvedValue(undefined)
    api.setMaterialImages.mockRejectedValue(new Error('Đường dẫn ảnh không hợp lệ'))
    const r = await catalogueSpec.commit(commitArgs([catalogueRow('A', { image: image(2) })]))
    expect(r).toMatchObject({ images: 0, imageFailures: ['A: Đường dẫn ảnh không hợp lệ'] })
  })
})

describe('projectsSpec (PRJ-4)', () => {
  const row = (code: string, over: Partial<ProjectImportRow> = {}): ProjectImportRow => ({
    row: 2, code, name: code, manager: null, startDate: null, endDate: null, ...over,
  })

  it('previews new codes, changed fields and keeps names with a warning', async () => {
    const ctx = makeContext({ projects: [project('BB1', { name: 'Block B1' })] })
    const p = await projectsSpec.preview([row('BB1', { endDate: '2026-12-31' }), row('FM1', { name: 'Formosa 1' })], ctx, null, {})
    expect(p.counts).toEqual([{ label: 'thêm', value: 1 }, { label: 'sửa', value: 1 }, { label: 'không đổi', value: 0 }])
    expect(p.lines).toEqual([
      { key: 'add:FM1', change: 'added', label: 'Formosa 1 (FM1)', from: null, to: null },
      { key: 'chg:BB1:Ngày kết thúc', change: 'changed', label: 'Block B1 (BB1) · Ngày kết thúc', from: '-', to: '31/12/2026' },
    ])
    expect(p.warnings).toEqual([{ row: 2, message: 'Tên dự án giữ nguyên với mã đã có' }])
  })

  it('commits the rows', async () => {
    api.importProjects.mockResolvedValue(RESULT)
    const rows = [row('FM1')]
    await projectsSpec.commit(commitArgs(rows))
    expect(api.importProjects).toHaveBeenCalledWith({ rows, fileName: 'f.xlsx', summary: { rows: 1 } })
  })
})

describe('budgetSpec (BUD-3)', () => {
  const ctxBase = makeContext({ projects: [project('BB1')], materials: [material('A', 'Cái'), material('B', 'Cái')] })
  const line = (materialId: string, qty: number): BudgetLine => ({
    id: `l:${materialId}`, projectId: 'p:BB1', materialId, qty, note: null, removedAt: null,
    createdAt: '', createdByName: null, updatedAt: '', updatedByName: null,
  })
  const rows: BudgetImportRow[] = [{ row: 2, projectId: 'p:BB1', materialId: 'm:A', unit: 'Cái', qty: 5, note: null }]

  it('offers Plan and Update Plan', () => {
    expect(budgetSpec.modes).toEqual([{ value: 'replace', label: 'Plan' }, { value: 'update', label: 'Update Plan' }])
  })

  it('in Plan, lists the lines the file drops as removals that need XOÁ', async () => {
    const ctx = { ...ctxBase, budgetLines: [line('m:A', 3), line('m:B', 7)] }
    const p = await budgetSpec.preview(rows, ctx, 'replace', {})
    expect(p.counts).toEqual([
      { label: 'thêm', value: 0 }, { label: 'sửa', value: 1 }, { label: 'không đổi', value: 0 },
      { label: 'xoá', value: 1, tone: 'warn' },
    ])
    expect(p.lines).toEqual([
      { key: 'chg:p:BB1|m:A', change: 'changed', label: 'BB1 (BB1) · A', from: '3', to: '5' },
      { key: 'del:p:BB1|m:B', change: 'removed', label: 'BB1 (BB1) · B', from: '7', to: null },
    ])
    expect(p.dangers).toEqual(['Xoá 1 dòng budget không có trong file'])
    const update = await budgetSpec.preview(rows, ctx, 'update', {})
    expect(update.dangers).toEqual([])
  })

  it('reads the stored lines itself when the screen has not, and commits in the chosen mode', async () => {
    api.listBudgetLines.mockResolvedValue([line('m:A', 5)])
    const p = await budgetSpec.preview(rows, ctxBase, 'update', {})
    expect(p.counts[2]).toEqual({ label: 'không đổi', value: 1 })
    api.importBudget.mockResolvedValue(RESULT)
    await budgetSpec.commit(commitArgs(rows, { mode: 'update' }))
    expect(api.importBudget).toHaveBeenCalledWith({ rows, mode: 'update', fileName: 'f.xlsx', summary: { rows: 1 } })
  })
})

describe('openingSpec (STK-3)', () => {
  const batch: Batch = { id: 'b1', materialId: 'm:S', batchNo: 'L01', mfgDate: null, expiryDate: '2027-01-01' }
  const opening = (over: Partial<Movement>): Movement => ({
    id: 'mv', kind: 'opening', materialId: 'm:A', warehouseId: 'w:Kho CAM 1', locationId: null, batchId: null, qty: 4,
    occurredOn: '2026-12-01', projectId: null, deliveryId: null, issueLineId: null, pairId: null, reason: null, cancelled: false,
    createdAt: '', createdByName: null, updatedAt: '', updatedByName: null, ...over,
  })
  const ctx = makeContext({
    materials: [material('A', 'Cái'), material('S', 'Lít', 'VTTH_SON')], warehouses: [warehouse('Kho CAM 1')], batches: [batch],
  })
  const rows: OpeningImportRow[] = [
    { row: 2, materialId: 'm:A', warehouseId: 'w:Kho CAM 1', locationId: null, batch: null, qty: 6 },
    { row: 3, materialId: 'm:S', warehouseId: 'w:Kho CAM 1', locationId: null, batch: { batchNo: 'l01', mfgDate: null, expiryDate: '2027-01-01' }, qty: 2 },
  ]

  it('previews against the opening rows of Ngày tồn đầu, cancelled ones aside', async () => {
    api.listMovements.mockResolvedValue([
      opening({}), opening({ id: 'x', materialId: 'm:S', batchId: 'b1', qty: 2 }), opening({ id: 'c', materialId: 'm:S', cancelled: true }),
      opening({ id: 'p', kind: 'putaway', qty: 9 }),
    ])
    const p = await openingSpec.preview(rows, ctx, null, {})
    expect(api.listMovements).toHaveBeenCalledWith({ from: '2026-12-01', to: '2026-12-01' })
    expect(p.counts).toEqual([{ label: 'thêm', value: 0 }, { label: 'sửa', value: 1 }, { label: 'không đổi', value: 1 }])
    expect(p.lines).toEqual([{ key: 'chg:2', change: 'changed', label: 'A · Kho CAM 1', from: '4', to: '6' }])
    expect(p.consequences).toEqual(['Tồn đầu ghi vào ngày 01/12/2026'])
  })

  it('commits the rows', async () => {
    api.importOpening.mockResolvedValue(RESULT)
    await openingSpec.commit(commitArgs(rows))
    expect(api.importOpening).toHaveBeenCalledWith({ rows, fileName: 'f.xlsx', summary: { rows: 1 + 1 } })
  })
})

describe('requestHistorySpec (RCV-2, B31)', () => {
  const rows: RequestHistoryRequest[] = [{
    number: '1210-2024-YCDX-FEM1', projectCode: 'FEM1', requestDate: '2024-08-01',
    lines: [{ row: 2, materialId: 'm:A', unit: 'Cái', qty: 3, needBy: null, ycxkNo: null, note: null, deliveries: [{ row: 2, deliveredOn: '2024-09-01', qty: 3, warehouseId: null }] }],
  }]

  it('offers "Đóng các dòng lịch sử", on by default', () => {
    expect(requestHistorySpec.options).toEqual([{ key: 'closeLines', label: 'Đóng các dòng lịch sử', defaultValue: true }])
  })

  it('previews requests, lines, deliveries and the old projects it creates', async () => {
    const p = await requestHistorySpec.preview(rows, makeContext(), null, { fem1: { create: true } })
    expect(p.counts).toEqual([{ label: 'phiếu', value: 1 }, { label: 'dòng', value: 1 }, { label: 'lần giao', value: 1 }])
    expect(p.lines).toEqual([{ key: '1210-2024-YCDX-FEM1', change: 'added', label: '1210-2024-YCDX-FEM1', from: null, to: 'FEM1 · 1 dòng' }])
    expect(p.consequences).toEqual(['Tạo dự án cũ (Ngưng): FEM1'])
  })

  it('sends the switch as close_lines and every unknown code with its answer', async () => {
    api.listVtProjects.mockResolvedValue([project('FM1')])
    api.importRequestHistory.mockResolvedValue(RESULT)
    const two = [...rows, { ...rows[0], number: 'N2', projectCode: 'XYZ' }]
    await requestHistorySpec.commit(commitArgs(two, {
      mapping: { fem1: { create: true }, xyz: { projectId: 'p:FM1' } }, options: { closeLines: false },
    }))
    expect(api.importRequestHistory).toHaveBeenCalledWith({
      payload: {
        projects: [{ code: 'FEM1', projectId: null }, { code: 'XYZ', projectId: 'p:FM1' }],
        closeLines: false,
        requests: two,
      },
      fileName: 'f.xlsx',
      summary: { rows: 2 },
    })
  })
})

describe('issueHistorySpec (ISS-5)', () => {
  const rows: IssueHistoryIssue[] = [{
    projectCode: 'BB1', issuedOn: '2025-04-08', requesterName: 'Phạm Văn Phi', issuerName: 'Nguyễn Nhật Tân', receiverName: 'Trần Thanh Sơn',
    lines: [{ row: 2, materialId: 'm:A', unit: 'Cái', qty: 15 }, { row: 3, materialId: 'm:B', unit: 'Cái', qty: 1 }],
  }]

  it('previews issues, lines and the people it adds to Nhân lực', async () => {
    const ctx = makeContext({ projects: [project('BB1')], people: [person('employee', 'Trần Thanh Sơn'), person('account', 'Nguyễn Nhật Tân')] })
    const p = await issueHistorySpec.preview(rows, ctx, null, {})
    expect(p.counts).toEqual([{ label: 'phiếu', value: 1 }, { label: 'dòng', value: 2 }, { label: 'người mới', value: 1 }])
    expect(p.lines).toEqual([{ key: '0', change: 'added', label: 'BB1 · 08/04/2025 · Trần Thanh Sơn', from: null, to: '2 dòng' }])
    expect(p.consequences).toEqual(['Thêm vào Nhân lực: Phạm Văn Phi'])
    expect(p.notes).toEqual(['Khớp tài khoản: Nguyễn Nhật Tân'])
  })

  it('commits the issues with the project map', async () => {
    api.listVtProjects.mockResolvedValue([project('BB1')])
    api.importIssueHistory.mockResolvedValue(RESULT)
    await issueHistorySpec.commit(commitArgs(rows))
    expect(api.importIssueHistory).toHaveBeenCalledWith({ payload: { projects: [], issues: rows }, fileName: 'f.xlsx', summary: { rows: 1 } })
  })
})

describe('assetsSpec (AST-2, CR-8)', () => {
  const row = (mgmtCode: string, over: Partial<AssetImportRow> = {}): AssetImportRow => ({
    row: 2, mgmtCode, materialId: null, name: 'Tời', fullName: null, model: null, maker: null, unit: null, team: null, dept: null,
    remark: null, projectCode: null, kxWarehouseId: null, receivedOn: null, returnedOn: null, returnDueOn: null, holderCode: null,
    holderName: null, placeWarehouseId: null, ...over,
  })
  const rows = [
    row('MC-1', { kxWarehouseId: 'w:KXDVTH' }),
    row('MC-2', { holderCode: 'MC004541', holderName: 'Phạm Ngọc Trường', projectCode: 'BAL2' }),
    row('MC-3', { holderName: 'Trần Thanh Sơn' }),
  ]

  it('previews where each asset ends and the holders it adds as "<code> - <name>"', async () => {
    const ctx = makeContext({ people: [person('employee', 'MC999 - Phạm Ngọc Trường'), person('employee', 'Trần Thanh Sơn')] })
    const p = await assetsSpec.preview(rows, ctx, null, {})
    expect(p.counts).toEqual([{ label: 'thêm', value: 3 }, { label: 'trong kho', value: 1 }, { label: 'đang cấp', value: 2 }])
    expect(p.lines.map((l) => [l.label, l.to])).toEqual([
      ['MC-1 · Tời', 'Trong kho'],
      ['MC-2 · Tời', 'Đang cấp · MC004541 - Phạm Ngọc Trường'],
      ['MC-3 · Tời', 'Đang cấp · Trần Thanh Sơn'],
    ])
    expect(p.consequences).toEqual(['Thêm vào Nhân lực: MC004541 - Phạm Ngọc Trường'])
  })

  it('creates "<code> - <name>" rather than taking an account when the employee namesake carries another code', async () => {
    const ctx = makeContext({ people: [person('employee', 'MC1 - Nguyễn A'), person('account', 'Nguyễn A')] })
    const p = await assetsSpec.preview([row('MC-9', { holderCode: 'MC2', holderName: 'Nguyễn A' })], ctx, null, {})
    expect(p.lines[0].to).toBe('Đang cấp · MC2 - Nguyễn A')
    expect(p.consequences).toEqual(['Thêm vào Nhân lực: MC2 - Nguyễn A'])
  })

  it('commits the rows with the project map', async () => {
    api.listVtProjects.mockResolvedValue([project('BAL2')])
    api.importAssets.mockResolvedValue(RESULT)
    await assetsSpec.commit(commitArgs(rows))
    expect(api.importAssets).toHaveBeenCalledWith({ payload: { projects: [], rows }, fileName: 'f.xlsx', summary: { rows: 3 } })
  })
})

describe('importContext', () => {
  it('adds what the import of each kind parses against, read once', async () => {
    api.listAssets.mockResolvedValue(['asset'])
    api.listRequests.mockResolvedValue(['request'])
    api.listBatches.mockResolvedValue(['batch'])
    const masters = {
      settings: makeContext().settings, materials: [], projects: [], warehouses: [], locations: [], usageLocations: [], people: [],
    }
    const ctx = await importContext(masters, false, ['assets', 'request_history', 'opening', 'catalogue'], '2026-12-05')
    expect(ctx).toMatchObject({ today: '2026-12-05', isAdmin: false, assets: ['asset'], requests: ['request'], batches: ['batch'] })
    expect(ctx.budgetLines).toBeUndefined()
    expect(api.listAssets).toHaveBeenCalledTimes(1)
  })

  it('matches the people of the asset and issue imports against every employee, retired ones included', async () => {
    listEmployees.mockReset().mockResolvedValue([
      { id: 'e1', fullName: 'Thợ A', active: true }, { id: 'e2', fullName: 'MC9 - Thợ Nghỉ', active: false },
    ])
    const masters = {
      settings: makeContext().settings, materials: [], projects: [], warehouses: [], locations: [], usageLocations: [],
      people: [person('employee', 'Thợ A'), person('account', 'Đoàn Linh')],
    }
    const ctx = await importContext(masters, true, ['issue_history'], '2026-12-05')
    expect(listEmployees).toHaveBeenCalledWith(true)
    expect(ctx.people).toEqual([
      { kind: 'employee', id: 'e1', name: 'Thợ A', role: null },
      { kind: 'employee', id: 'e2', name: 'MC9 - Thợ Nghỉ', role: null },
      masters.people[1],
    ])
    listEmployees.mockClear()
    expect((await importContext(masters, true, ['catalogue'], '2026-12-05')).people).toBe(masters.people)
    expect(listEmployees).not.toHaveBeenCalled()
  })
})
