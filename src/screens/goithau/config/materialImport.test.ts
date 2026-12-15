import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RP_MATERIALS } from '../../../domain/goithau/__fixtures__/dailyRp'
import type { GtMaterialImportContext } from '../../../domain/goithau/imports/materials'
import type { VtWorkbook } from '../../../domain/vattu/imports/types'
import { gtMaterialImportSpec } from './materialImport'

const api = vi.hoisted(() => ({ importMaterials: vi.fn(), buildTemplate: vi.fn() }))
vi.mock('../../../lib/goithauApi/materials', () => ({
  importMaterials: (p: string, rows: unknown) => api.importMaterials(p, rows),
}))
vi.mock('../../../lib/goithau/materialTemplate', () => ({ buildGtMaterialTemplate: () => api.buildTemplate() }))

const CTX: GtMaterialImportContext = { isAdmin: true, projects: [], materials: RP_MATERIALS }
const HEADER = ['Mã VT', 'Tên', 'ĐVT', 'Nhóm', 'Thinner dùng', 'Kế hoạch']
const WB: VtWorkbook = {
  sheets: [{
    name: 'VatTu',
    rows: [
      HEADER,
      [null, 'GTA999', 'Lít', 'Thinner', null, null],
      ['VT-1', 'Interzinc 52E, Grey', 'Lít', 'Sơn', 'GTA999', '1.540,5'],
    ],
  }],
  images: [],
}

beforeEach(() => {
  api.importMaterials.mockReset()
  api.importMaterials.mockResolvedValue({ inserted: 1, updated: 1 })
  api.buildTemplate.mockReset()
})

describe('gtMaterialImportSpec (GT-MAT-1)', () => {
  it('is the «Vật tư» import of its own kind, read by «Nhập Excel»', () => {
    const spec = gtMaterialImportSpec('pk-rp')
    expect(spec).toMatchObject({ kind: 'gt_materials', title: 'Vật tư', importText: 'Nhập Excel' })
    expect(spec.modes).toBeUndefined()
    expect(spec.options).toBeUndefined()
  })

  it('keeps no import log, so its preview claims none', () => {
    expect(gtMaterialImportSpec('pk-rp').logged).toBe(false)
  })

  it('brings its own template, never a Vật tư one', async () => {
    const own = { blob: new Blob(['t']), fileName: 'Mau_VatTu_GoiThau.xlsx' }
    api.buildTemplate.mockResolvedValue(own)
    const spec = gtMaterialImportSpec('pk-rp')
    expect(spec.template).toBeTypeOf('function')
    await expect(spec.template?.()).resolves.toBe(own)
    expect(api.buildTemplate).toHaveBeenCalledTimes(1)
  })

  it('parses the file, previews it against the stored list and commits the parsed rows to the package', async () => {
    const spec = gtMaterialImportSpec('pk-rp')
    const parsed = spec.parse(WB, CTX, null)
    expect(parsed.errors).toEqual([])
    expect(parsed.rows).toEqual([
      { row: 2, code: null, name: 'GTA999', unit: 'Lít', grp: 'thinner', thinner: null, planQty: null },
      { row: 3, code: 'VT-1', name: 'Interzinc 52E, Grey', unit: 'Lít', grp: 'paint', thinner: 'GTA999', planQty: 1540.5 },
    ])
    const preview = await spec.preview(parsed.rows, CTX, null, {})
    expect(preview.counts).toEqual([
      { label: 'thêm', value: 1 }, { label: 'sửa', value: 1 }, { label: 'không đổi', value: 0 },
    ])
    const result = await spec.commit({
      rows: parsed.rows, mode: null, mapping: {}, options: {}, fileName: 'vt.xlsx', summary: {}, workbook: WB,
    })
    expect(api.importMaterials).toHaveBeenCalledWith('pk-rp', parsed.rows)
    expect(result).toEqual({ inserted: 1, updated: 1 })
  })

  it('refuses a file with a row error, which names the row through the flow', () => {
    const bad: VtWorkbook = { sheets: [{ name: 'VatTu', rows: [HEADER, [null, 'X', null, 'Sơn', null, null]] }], images: [] }
    const parsed = gtMaterialImportSpec('pk-rp').parse(bad, CTX, null)
    expect(parsed.rows).toEqual([])
    expect(parsed.errors).toEqual([{ row: 2, message: 'Thiếu đơn vị tính' }])
  })
})
