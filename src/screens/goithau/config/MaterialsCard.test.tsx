import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { DAILY_RP, RP_MATERIALS, RP_PAINT_SYSTEMS } from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtMaterialsSlice } from '../../../domain/goithau/types'
import { expectNoSpecIds } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { setViewport } from '../../../test/viewport'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { MaterialsCard } from './MaterialsCard'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({
  saveMaterial: vi.fn(), reorderMaterials: vi.fn(), deleteMaterial: vi.fn(), importMaterials: vi.fn(),
  readWorkbook: vi.fn(), buildGtTemplate: vi.fn(), buildVtTemplate: vi.fn(), download: vi.fn(),
}))
vi.mock('../../../lib/goithauApi/materials', () => ({
  saveMaterial: (input: unknown) => api.saveMaterial(input),
  reorderMaterials: (p: string, ids: string[]) => api.reorderMaterials(p, ids),
  deleteMaterial: (id: string) => api.deleteMaterial(id),
  importMaterials: (p: string, rows: unknown) => api.importMaterials(p, rows),
}))
vi.mock('../../../lib/vattu/xlsx', () => ({ readVtWorkbook: (file: unknown) => api.readWorkbook(file) }))
vi.mock('../../../lib/goithau/materialTemplate', () => ({ buildGtMaterialTemplate: () => api.buildGtTemplate() }))
vi.mock('../../../lib/vattu/templates', () => ({
  buildVtTemplate: (kind: string) => api.buildVtTemplate(kind),
  vtTemplateFileName: (kind: string) => `Mau_${kind}.xlsx`,
}))
vi.mock('../../../lib/projectReport', () => ({ downloadWorkbook: (...a: unknown[]) => api.download(...a) }))

const PKG_ID = DAILY_RP.pkg.id
const SLICE: GtMaterialsSlice = { materials: RP_MATERIALS, systems: RP_PAINT_SYSTEMS }
const onChanged = vi.fn()
const reload = vi.fn()

function renderCard(opts: { slice?: GtMaterialsSlice | null; error?: string | null; pkg?: typeof DAILY_RP.pkg } = {}) {
  const data = { ...DAILY_RP, pkg: opts.pkg ?? DAILY_RP.pkg }
  return renderApp(
    <GtPackageContext.Provider value={{ data, urls: {}, ...derivePackage(data), reload: vi.fn() }}>
      <MaterialsCard
        slice={{ data: opts.slice === undefined ? SLICE : opts.slice, error: opts.error ?? null, reload }}
        onChanged={onChanged}
      />
    </GtPackageContext.Provider>,
  )
}

const bodyRows = () => [...document.querySelectorAll<HTMLElement>('.ant-table-tbody tr.ant-table-row')]
const headers = () => [...document.querySelectorAll('.ant-table-thead th')].map((th) => th.textContent)
/** The row's cells by header. */
function rowOf(name: string): Record<string, string> {
  const h = headers()
  const all = bodyRows().map((r) => Object.fromEntries([...r.querySelectorAll('td')].map((td, i) => [h[i], td.textContent ?? ''])))
  return all.find((r) => r['Tên vật tư'] === name) as Record<string, string>
}
const rowEl = (name: string) => bodyRows().find((r) => r.querySelectorAll('td')[2].textContent === name) as HTMLElement
const lastDialog = () => screen.getAllByRole('dialog').at(-1) as HTMLElement
const card = () => screen.getByRole('heading', { name: 'Vật tư' }).closest('.pp-card') as HTMLElement ?? document.body

function drag(from: number, to: number) {
  const rows = bodyRows()
  fireEvent.dragStart(rows[from])
  fireEvent.dragOver(rows[to])
  fireEvent.drop(rows[to])
}

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  role.value = 'admin'
  for (const fn of Object.values(api)) fn.mockReset()
  onChanged.mockReset()
  reload.mockReset()
  reload.mockResolvedValue(undefined)
  api.saveMaterial.mockResolvedValue('m-new')
  api.reorderMaterials.mockResolvedValue(undefined)
  api.deleteMaterial.mockResolvedValue(undefined)
  api.importMaterials.mockResolvedValue({ inserted: 1, updated: 1 })
})
afterEach(() => restore())

const ADMIN_HEADERS = [
  'Kéo để sắp xếp', 'Mã VT', 'Tên vật tư', 'ĐVT', 'Nhóm', 'Thinner đi kèm', 'Tính theo định mức', 'PMC chốt',
  'PMC dự kiến cấp', 'Trạng thái', 'Thao tác',
]

describe('MaterialsCard (GT-MAT-1, GT-MAT-5)', () => {
  it('shows the admin every material in order with the computed / override split and the effective plan', () => {
    renderCard()
    expect(headers()).toEqual(ADMIN_HEADERS)
    expect(bodyRows()).toHaveLength(18)
    expect(document.querySelector('.ant-pagination')).toBeNull()
    expect(within(card()).getByText('18')).toBeInTheDocument()
    expect(within(card()).getByText('vật tư')).toBeInTheDocument()
    // A system paint: computed with the package's leaf areas (⌈32,692 + 26,154⌉), no override.
    expect(rowOf('Interzinc 52E, Grey')).toMatchObject({
      'Mã VT': '-', ĐVT: 'Lít', Nhóm: 'Sơn', 'Thinner đi kèm': 'GTA220', 'Tính theo định mức': '59', 'PMC chốt': '-',
      'PMC dự kiến cấp': '59', 'Trạng thái': 'Đang dùng',
    })
    // A computed thinner: Σ Req × 10 % of its systems + the plans of its non-system paints × 10 %.
    expect(rowOf('GTA220')).toMatchObject({ Nhóm: 'Thinner', 'Thinner đi kèm': '-', 'Tính theo định mức': '126', 'PMC dự kiến cấp': '126' })
    // Typed plans: a non-system paint and a solvent.
    expect(rowOf('Interbond 2340UPC, Pink')).toMatchObject({
      'Mã VT': '003.009.002.625', 'Tính theo định mức': '-', 'PMC chốt': '-', 'PMC dự kiến cấp': '60',
    })
    expect(rowOf('Acetone')).toMatchObject({ Nhóm: 'Dung môi', 'PMC dự kiến cấp': '3.000' })
    expect(rowOf('Garnet 20/40')).toMatchObject({ ĐVT: 'Tấn', Nhóm: 'Khác', 'PMC dự kiến cấp': '120' })
    expectNoSpecIds()
  })

  it('shows an override as «PMC chốt» and as the effective plan', () => {
    const materials = RP_MATERIALS.map((m) => (m.id === 'm-01' ? { ...m, planQty: 400 } : m))
    renderCard({ slice: { ...SLICE, materials } })
    expect(rowOf('Interzinc 52E, Grey')).toMatchObject({ 'Tính theo định mức': '59', 'PMC chốt': '400', 'PMC dự kiến cấp': '400' })
  })

  it.each(['gs', 'viewer', 'storekeeper', 'contractor'] as Role[])(
    '%s sees only «PMC dự kiến cấp» and no write control (AC-9)',
    (r) => {
      role.value = r
      const materials = RP_MATERIALS.map((m) => (m.id === 'm-01' ? { ...m, planQty: 400 } : m))
      renderCard({ slice: { ...SLICE, materials } })
      expect(headers()).toEqual(['Mã VT', 'Tên vật tư', 'ĐVT', 'Nhóm', 'Thinner đi kèm', 'PMC dự kiến cấp', 'Trạng thái'])
      expect(rowOf('Interzinc 52E, Grey')['PMC dự kiến cấp']).toBe('400')
      expect(rowOf('Interzone 954, Black')['PMC dự kiến cấp']).toBe('2.407')
      expect(document.body.textContent).not.toMatch(/Tính theo định mức|PMC chốt/)
      expect(screen.queryAllByRole('button')).toEqual([])
      expect(document.querySelector('input[type="file"]')).toBeNull()
      for (const row of bodyRows()) expect(row).not.toHaveAttribute('draggable', 'true')
      drag(5, 0)
      expect(api.reorderMaterials).not.toHaveBeenCalled()
    },
  )

  it('reads on a phone for a contractor: only the name fixed, narrow with its full text as a tooltip, the table scrolls', () => {
    restore()
    restore = setViewport(390)
    role.value = 'contractor'
    renderCard()
    expect(screen.queryAllByRole('button')).toEqual([])
    for (const row of bodyRows()) expect(row.querySelectorAll('td.ant-table-cell-fix-left')).toHaveLength(1)
    const name = bodyRows()[3].querySelectorAll('td')[1]
    expect(name).toHaveClass('ant-table-cell-fix-left')
    const text = name.querySelector('span') as HTMLElement
    expect(text).toHaveAttribute('title', 'Interthane 990, Signal Yellow Ral 1003')
    expect(text).toHaveStyle({ maxWidth: '140px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })
    expect(document.querySelector('.ant-table-content, .ant-table-body')).toHaveStyle({ overflowX: 'auto' })
  })

  it('offers the admin no «Thêm vật tư» and no import while the materials are being read', () => {
    renderCard({ slice: null })
    expect(screen.queryByRole('button', { name: 'Thêm vật tư' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Nhập Excel' })).toBeNull()
  })

  it('shows «Chưa có vật tư nào» for a package without materials', () => {
    renderCard({ slice: { materials: [], systems: [] } })
    expect(screen.getByText('Chưa có vật tư nào')).toBeInTheDocument()
  })

  it('says why the materials could not be read', () => {
    renderCard({ slice: null, error: 'Mất kết nối' })
    expect(screen.getByText('Không tải được dữ liệu')).toBeInTheDocument()
    expect(screen.getByText('Mất kết nối')).toBeInTheDocument()
  })

  it('adds a material, then reads the list again and tells the log', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm vật tư' }))
    expect(lastDialog()).toHaveTextContent('Thêm vật tư')
    await userEvent.type(within(lastDialog()).getByRole('textbox', { name: 'Tên vật tư' }), 'Interseal 670HS')
    await userEvent.type(within(lastDialog()).getByRole('textbox', { name: 'Đơn vị tính' }), 'Lít')
    await userEvent.click(within(lastDialog()).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.saveMaterial).toHaveBeenCalledWith(expect.objectContaining({
      id: null, packageId: PKG_ID, name: 'Interseal 670HS',
    })))
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('edits a computed material on its override, the computed figure as the placeholder', async () => {
    renderCard()
    await userEvent.click(within(rowEl('Interzinc 52E, Grey')).getByRole('button', { name: 'Sửa vật tư' }))
    const field = within(lastDialog()).getByRole('spinbutton', { name: 'PMC chốt' })
    expect(field).toHaveAttribute('placeholder', 'Tính theo định mức: 59')
    expect(field).toHaveValue('')
  })

  it('edits a typed material on its plan', async () => {
    renderCard()
    await userEvent.click(within(rowEl('Acetone')).getByRole('button', { name: 'Sửa vật tư' }))
    expect(within(lastDialog()).getByRole('spinbutton', { name: 'Kế hoạch' })).toHaveValue('3000')
    await userEvent.click(within(lastDialog()).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.saveMaterial).toHaveBeenCalledWith({
      id: 'm-13', packageId: PKG_ID, code: '003.009.001.006', name: 'Acetone', unit: 'Lít', grp: 'solvent', thinnerId: null,
      planQty: 3000, active: true,
    }))
  })

  it('deletes a material after a confirmation, then reads the list again', async () => {
    renderCard()
    await userEvent.click(within(rowEl('Antiskid Aluminium')).getByRole('button', { name: 'Xoá vật tư' }))
    const confirm = lastDialog()
    expect(confirm).toHaveTextContent('Xoá vật tư «Antiskid Aluminium»?')
    expect(confirm).toHaveTextContent('Không hoàn tác được')
    expect(api.deleteMaterial).not.toHaveBeenCalled()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Xoá vật tư' }))
    await waitFor(() => expect(api.deleteMaterial).toHaveBeenCalledWith('m-18'))
    expect(await screen.findByText('Đã xoá vật tư Antiskid Aluminium')).toBeInTheDocument()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('shows the server\'s refusal to delete a material in use as is', async () => {
    api.deleteMaterial.mockRejectedValue(new Error(GT_MSG.materialInSystem))
    renderCard()
    await userEvent.click(within(rowEl('Interzinc 52E, Grey')).getByRole('button', { name: 'Xoá vật tư' }))
    await userEvent.click(within(lastDialog()).getByRole('button', { name: 'Xoá vật tư' }))
    expect(await screen.findByText(GT_MSG.materialInSystem)).toBeInTheDocument()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('saves a new order on drop with the whole set, showing it at once', async () => {
    let finish!: () => void
    api.reorderMaterials.mockReturnValue(new Promise<void>((res) => { finish = res }))
    renderCard()
    drag(17, 0)
    expect(bodyRows()[0]).toHaveTextContent('Antiskid Aluminium')
    expect(api.reorderMaterials).toHaveBeenCalledWith(PKG_ID, ['m-18', ...RP_MATERIALS.slice(0, 17).map((m) => m.id)])
    finish()
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('says a refused reorder and reads the stored order again', async () => {
    api.reorderMaterials.mockRejectedValue(new Error(GT_MSG.materialsChanged))
    renderCard()
    drag(0, 2)
    expect(await screen.findByText(GT_MSG.materialsChanged)).toBeInTheDocument()
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(onChanged).not.toHaveBeenCalled()
  })
})

describe('MaterialsCard: Excel import (GT-MAT-1)', () => {
  const pick = () => userEvent.upload(
    document.querySelector('input[type="file"]') as HTMLInputElement,
    new File(['x'], 'vattu.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
  )

  it('downloads the package template, not a Vật tư one', async () => {
    const blob = new Blob(['t'])
    api.buildGtTemplate.mockResolvedValue({ blob, fileName: 'Mau_VatTu_GoiThau.xlsx' })
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Tải file mẫu' }))
    await waitFor(() => expect(api.download).toHaveBeenCalledWith(blob, 'Mau_VatTu_GoiThau.xlsx'))
    expect(api.buildVtTemplate).not.toHaveBeenCalled()
  })

  it('parses the file, previews it and imports the rows into the package', async () => {
    api.readWorkbook.mockResolvedValue({
      sheets: [{
        name: 'VatTu',
        rows: [
          ['Mã VT', 'Tên', 'ĐVT', 'Nhóm', 'Thinner dùng', 'Kế hoạch'],
          [null, 'Interseal 670HS', 'Lít', 'Sơn', 'GTA220', '120'],
          [null, 'acetone', 'Lít', 'Dung môi', null, '2.500'],
        ],
      }],
      images: [],
    })
    renderCard()
    expect(screen.getByRole('button', { name: 'Nhập Excel' })).not.toHaveClass('ant-btn-primary')
    await pick()
    const preview = await screen.findByRole('dialog')
    expect(preview).toHaveTextContent('Xem trước Vật tư')
    expect(preview).toHaveTextContent('Interseal 670HS')
    expect(preview).not.toHaveTextContent('lịch sử import')
    await userEvent.click(within(preview).getByRole('button', { name: 'Xác nhận import' }))
    await waitFor(() => expect(api.importMaterials).toHaveBeenCalledWith(PKG_ID, [
      { row: 2, code: null, name: 'Interseal 670HS', unit: 'Lít', grp: 'paint', thinner: 'GTA220', planQty: 120 },
      { row: 3, code: null, name: 'acetone', unit: 'Lít', grp: 'solvent', thinner: null, planQty: 2500 },
    ]))
    expect(await screen.findByText('Đã import Vật tư: 1 thêm, 1 sửa, 0 không đổi')).toBeInTheDocument()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('refuses a file with a row error and imports nothing', async () => {
    api.readWorkbook.mockResolvedValue({
      sheets: [{ name: 'VatTu', rows: [['Tên', 'ĐVT', 'Nhóm'], ['GTA999', 'Lít', 'Nước']] }],
      images: [],
    })
    renderCard()
    await pick()
    const errors = await screen.findByRole('dialog')
    expect(errors).toHaveTextContent('Không import được vattu.xlsx')
    expect(errors).toHaveTextContent(GT_MSG.importGroupInvalid)
    expect(api.importMaterials).not.toHaveBeenCalled()
  })

  it('shows the server\'s refusal of an import as is, nothing written', async () => {
    api.readWorkbook.mockResolvedValue({
      sheets: [{ name: 'VatTu', rows: [['Tên', 'ĐVT', 'Nhóm'], ['GTA999', 'Lít', 'Thinner']] }],
      images: [],
    })
    api.importMaterials.mockRejectedValue(new Error('Dòng 2: Vật tư đã có phiếu nhận / xuất, không đổi đơn vị tính được'))
    renderCard()
    await pick()
    const preview = await screen.findByRole('dialog')
    await userEvent.click(within(preview).getByRole('button', { name: 'Xác nhận import' }))
    expect(await within(preview).findByText('Dòng 2: Vật tư đã có phiếu nhận / xuất, không đổi đơn vị tính được')).toBeInTheDocument()
    expect(onChanged).not.toHaveBeenCalled()
  })
})

