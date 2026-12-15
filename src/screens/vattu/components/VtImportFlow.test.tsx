import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { VtImportContext, VtParseResult } from '../../../domain/vattu/imports/common'
import type { VtProject } from '../../../domain/vattu/types'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { VtImportFlow } from './VtImportFlow'
import type { VtImportPreview, VtImportSpec } from './vtImport'

const readWorkbook = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/xlsx', () => ({
  readVtWorkbook: (file: unknown, opts: unknown) => readWorkbook(file, opts),
}))
const buildTemplate = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/vattu/templates', () => ({
  buildVtTemplate: (kind: string) => buildTemplate(kind),
  vtTemplateFileName: (kind: string) => `Mau_${kind}.xlsx`,
}))
const download = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/projectReport', () => ({ downloadWorkbook: (...a: unknown[]) => download(...a) }))

type Row = { row: number; code: string }

const WORKBOOK = { sheets: [{ name: 'DIM', rows: [] }], images: [] }

const project = (id: string, code: string, name: string): VtProject => ({
  id, code, name, active: true, manager: null, startDate: null, endDate: null, phase: null,
})
const PROJECTS = [project('p1', 'BB1_CPPTS', 'BlockB1'), project('p2', 'FM1', 'Formosa 1')]

function ctxOf(isAdmin: boolean): VtImportContext {
  return {
    today: '2026-12-05',
    settings: {
      defaultLeadDays: 50, batchWarnDays: 30, shortageWarnDays: 30, ycxkWarnDays: 30, digestEnabled: false,
      openingDate: null, historyNote: null,
    },
    materials: [], projects: PROJECTS, warehouses: [], locations: [], people: [], isAdmin,
  }
}

function parsed(over: Partial<VtParseResult<Row>> = {}): VtParseResult<Row> {
  return {
    sheetName: 'DIM', rows: [{ row: 2, code: 'A' }], rowCount: 1, errors: [], warnings: [], notes: [],
    unknownProjectCodes: [], ...over,
  }
}

const PREVIEW: VtImportPreview = {
  counts: [{ label: 'thêm', value: 2 }, { label: 'sửa', value: 1 }],
  lines: [{ key: 'a', change: 'added', label: 'VT001 · Sơn lót', from: null, to: 'Lít' }],
  warnings: [],
  notes: [],
}

function specOf(over: Partial<VtImportSpec<Row, string>> = {}): VtImportSpec<Row, string> {
  return {
    kind: 'catalogue',
    title: 'Danh mục',
    importText: 'Nhập Danh mục',
    parse: vi.fn(() => parsed()),
    preview: vi.fn(() => PREVIEW),
    commit: vi.fn().mockResolvedValue('log-1'),
    ...over,
  }
}

function renderFlow(spec: VtImportSpec<Row, string>, isAdmin = true) {
  const onDone = vi.fn()
  renderApp(<VtImportFlow<Row, string> spec={spec} ctx={ctxOf(isAdmin)} onDone={onDone} />)
  return onDone
}

const pick = (name = 'danhmuc.xlsx') => userEvent.upload(
  document.querySelector('input[type="file"]') as HTMLInputElement,
  new File(['x'], name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
)

beforeEach(() => {
  readWorkbook.mockReset()
  readWorkbook.mockResolvedValue(WORKBOOK)
  buildTemplate.mockReset()
  download.mockReset()
})

describe('VtImportFlow', () => {
  it('downloads the template of its kind from the icon action', async () => {
    const blob = new Blob(['t'])
    buildTemplate.mockResolvedValue(blob)
    renderFlow(specOf())
    await userEvent.click(screen.getByRole('button', { name: 'Tải file mẫu' }))
    await waitFor(() => expect(download).toHaveBeenCalledWith(blob, 'Mau_catalogue.xlsx'))
    expect(buildTemplate).toHaveBeenCalledWith('catalogue')
  })

  it('lists the row errors and writes nothing (VT-XLS)', async () => {
    const spec = specOf({
      parse: vi.fn(() => parsed({
        rows: [],
        errors: [{ row: 4, message: 'Dòng 4: đơn vị Cái khác danh mục (Lít)' }, { row: null, message: 'Thiếu cột Mã VTTB' }],
      })),
    })
    renderFlow(spec)
    await pick()
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Không import được danhmuc.xlsx')).toBeInTheDocument()
    expect(within(dialog).getByText('2 lỗi · chưa có dòng nào được import')).toBeInTheDocument()
    expect(within(dialog).getByText('Dòng 4: đơn vị Cái khác danh mục (Lít)')).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Xác nhận import' })).toBeNull()
    expect(spec.preview).not.toHaveBeenCalled()
    expect(spec.commit).not.toHaveBeenCalled()
  })

  it('refuses a file without data rows, and a file it cannot open, as errors', async () => {
    const spec = specOf({ parse: vi.fn(() => parsed({ rows: [], rowCount: 0 })) })
    renderFlow(spec)
    await pick()
    expect(await screen.findByText('File không có dòng dữ liệu nào')).toBeInTheDocument()
    readWorkbook.mockRejectedValue(new Error('File lớn hơn 30 MB'))
    await pick('lon.xlsx')
    expect(await screen.findByText('File lớn hơn 30 MB')).toBeInTheDocument()
    expect(spec.commit).not.toHaveBeenCalled()
  })

  it('reads the embedded images only for a spec that takes them', async () => {
    renderFlow(specOf({ withImages: true }))
    await pick()
    await screen.findByRole('dialog')
    expect(readWorkbook).toHaveBeenCalledWith(expect.any(File), { images: true })
  })

  it('previews counts, lines, warnings and notes, then imports and reports the counts', async () => {
    const spec = specOf({
      parse: vi.fn(() => parsed({ warnings: [{ row: 3, message: 'Tồn đầu nhập ở mục Tồn kho' }], notes: ['2 dòng có nhiều ảnh'] })),
      preview: vi.fn(() => ({ ...PREVIEW, consequences: ['3 mã được cập nhật đơn giá'] })),
    })
    const onDone = renderFlow(spec)
    await pick()
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Xem trước Danh mục')).toBeInTheDocument()
    expect(within(dialog).getByText('VT001 · Sơn lót')).toBeInTheDocument()
    expect(within(dialog).getByText('Thêm')).toBeInTheDocument()
    expect(within(dialog).getByText('Dòng 3: Tồn đầu nhập ở mục Tồn kho')).toBeInTheDocument()
    const consequences = within(within(dialog).getByRole('list', { name: 'Hệ quả' })).getAllByRole('listitem')
    expect(consequences.map((li) => li.textContent)).toEqual([
      '2 dòng có nhiều ảnh', '3 mã được cập nhật đơn giá', 'Lần import được ghi vào lịch sử import.',
    ])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận import' }))
    await waitFor(() => expect(spec.commit).toHaveBeenCalledWith({
      rows: [{ row: 2, code: 'A' }],
      mode: null,
      mapping: {},
      options: {},
      fileName: 'danhmuc.xlsx',
      summary: { sheet: 'DIM', rows: 1, warnings: 1 },
      workbook: WORKBOOK,
    }))
    expect(await screen.findByText('Đã import Danh mục: 2 thêm, 1 sửa')).toBeInTheDocument()
    expect(onDone).toHaveBeenCalledWith('log-1')
  })

  it('keeps the preview open with the refusal when the import fails', async () => {
    const spec = specOf({ commit: vi.fn().mockRejectedValue(new Error('Dòng 5: Mã VT009 không có trong danh mục')) })
    const onDone = renderFlow(spec)
    await pick()
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận import' }))
    expect(await within(dialog).findByText('Dòng 5: Mã VT009 không có trong danh mục')).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
  })

  describe('the "Mã dự án lạ" step (C17)', () => {
    const withUnknown = () => specOf({
      kind: 'issue_history',
      title: 'Lịch sử cấp phát',
      parse: vi.fn(() => parsed({ unknownProjectCodes: ['FEM1', 'BAL2'] })),
    })

    it('maps each unknown code to "Tạo dự án cũ (Ngưng)" by default, hinting a similar project', async () => {
      const spec = withUnknown()
      renderFlow(spec)
      await pick()
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByText('Mã dự án lạ')).toBeInTheDocument()
      const fem1 = within(dialog).getByText('FEM1').closest('tr') as HTMLElement
      expect(within(fem1).getByText('Có thể là Formosa 1 (FM1)')).toBeInTheDocument()
      expect(within(fem1).getByTitle('Tạo dự án cũ (Ngưng)')).toBeInTheDocument()
      const bal2 = within(dialog).getByText('BAL2').closest('tr') as HTMLElement
      expect(within(bal2).queryByText(/Có thể là/)).toBeNull()
      expect(spec.preview).not.toHaveBeenCalled()

      await chooseOption('Dự án cho FEM1', 'Formosa 1 (FM1)')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Tiếp tục' }))
      const mapping = { fem1: { projectId: 'p2' }, bal2: { create: true } }
      await waitFor(() => expect(spec.preview).toHaveBeenCalledWith([{ row: 2, code: 'A' }], expect.anything(), null, mapping))
      await userEvent.click(await screen.findByRole('button', { name: 'Xác nhận import' }))
      await waitFor(() => expect(spec.commit).toHaveBeenCalledWith(expect.objectContaining({ mapping })))
    })

    it('offers a non-admin no "Tạo dự án cũ": every code must name a project (CR-8)', async () => {
      const spec = withUnknown()
      renderFlow(spec, false)
      await pick()
      const dialog = await screen.findByRole('dialog')
      expect(await optionTitles('Dự án cho FEM1')).toEqual(['BlockB1 (BB1_CPPTS)', 'Formosa 1 (FM1)'])
      expect(within(dialog).getByRole('button', { name: 'Tiếp tục' })).toBeDisabled()
      await chooseOption('Dự án cho FEM1', 'Formosa 1 (FM1)')
      await chooseOption('Dự án cho BAL2', 'BlockB1 (BB1_CPPTS)')
      expect(within(dialog).getByRole('button', { name: 'Tiếp tục' })).toBeEnabled()
    })
  })

  it('parses the file again in the mode picked and previews that mode (Plan | Update Plan)', async () => {
    const parse = vi.fn((_wb: unknown, _ctx: unknown, mode: string | null) =>
      parsed({ rows: [{ row: 2, code: mode ?? '' }] }))
    const preview = vi.fn((_rows: Row[], _ctx: unknown, mode: string | null) =>
      ({ ...PREVIEW, counts: [{ label: mode === 'update' ? 'cập nhật' : 'thay thế', value: 1 }] }))
    const spec = specOf({
      kind: 'budget',
      title: 'Budget',
      modes: [{ value: 'replace', label: 'Plan' }, { value: 'update', label: 'Update Plan' }],
      parse,
      preview,
    })
    renderFlow(spec)
    await pick()
    const dialog = await screen.findByRole('dialog')
    expect(parse).toHaveBeenLastCalledWith(WORKBOOK, expect.anything(), 'replace')
    expect(within(dialog).getByText('thay thế')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByText('Update Plan'))
    await waitFor(() => expect(parse).toHaveBeenLastCalledWith(WORKBOOK, expect.anything(), 'update'))
    expect(await within(dialog).findByText('cập nhật')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận import' }))
    await waitFor(() => expect(spec.commit).toHaveBeenCalledWith(expect.objectContaining({
      rows: [{ row: 2, code: 'update' }], mode: 'update', summary: expect.objectContaining({ mode: 'update' }),
    })))
  })

  it('offers the spec\'s options as switches in the preview, and hands them to the write and the log', async () => {
    const spec = specOf({
      kind: 'request_history',
      title: 'Lịch sử đề xuất',
      options: [{ key: 'closeLines', label: 'Đóng các dòng lịch sử', defaultValue: true }],
    })
    renderFlow(spec)
    await pick()
    const dialog = await screen.findByRole('dialog')
    const toggle = within(dialog).getByRole('switch', { name: 'Đóng các dòng lịch sử' })
    expect(toggle).toBeChecked()
    await userEvent.click(toggle)
    expect(toggle).not.toBeChecked()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận import' }))
    await waitFor(() => expect(spec.commit).toHaveBeenCalledWith(expect.objectContaining({
      options: { closeLines: false },
      summary: expect.objectContaining({ closeLines: false }),
    })))
  })

  it('starts every file with the options at their defaults', async () => {
    const spec = specOf({ options: [{ key: 'closeLines', label: 'Đóng các dòng lịch sử', defaultValue: true }] })
    renderFlow(spec)
    await pick()
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('switch', { name: 'Đóng các dòng lịch sử' }))
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    await pick('lan2.xlsx')
    await waitFor(() => expect(screen.getAllByRole('switch', { name: 'Đóng các dòng lịch sử' }).at(-1)).toBeChecked())
  })

  it('asks for XOÁ typed before an import that deletes, and imports once', async () => {
    const spec = specOf({ preview: vi.fn(() => ({ ...PREVIEW, dangers: ['3 dòng Budget bị xoá'] })) })
    renderFlow(spec)
    await pick()
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('3 dòng Budget bị xoá')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận import' }))
    expect(spec.commit).not.toHaveBeenCalled()
    const box = await screen.findByLabelText('Gõ XOÁ để xác nhận')
    const confirms = screen.getAllByRole('button', { name: 'Xác nhận import' })
    const armed = confirms.at(-1) as HTMLElement
    expect(armed).toBeDisabled()
    await userEvent.type(box, 'XOÁ')
    await userEvent.click(armed)
    await waitFor(() => expect(spec.commit).toHaveBeenCalledOnce())
  })
})

describe('VtImportFlow — a template and a context of the caller\'s own (R3-SEAMS, CR3-1)', () => {
  it('downloads the spec\'s own template and builds no Vật tư one', async () => {
    const blob = new Blob(['g'])
    const template = vi.fn().mockResolvedValue({ blob, fileName: 'Mau_vat_tu_goi_thau.xlsx' })
    renderFlow(specOf({ template }))
    await userEvent.click(screen.getByRole('button', { name: 'Tải file mẫu' }))
    await waitFor(() => expect(download).toHaveBeenCalledWith(blob, 'Mau_vat_tu_goi_thau.xlsx'))
    expect(template).toHaveBeenCalledTimes(1)
    expect(buildTemplate).not.toHaveBeenCalled()
  })

  it('builds the Vật tư template of its kind when the spec has none', async () => {
    const blob = new Blob(['t'])
    buildTemplate.mockResolvedValue(blob)
    renderFlow(specOf({ kind: 'budget' }))
    await userEvent.click(screen.getByRole('button', { name: 'Tải file mẫu' }))
    await waitFor(() => expect(download).toHaveBeenCalledWith(blob, 'Mau_budget.xlsx'))
    expect(buildTemplate).toHaveBeenCalledTimes(1)
    expect(buildTemplate).toHaveBeenCalledWith('budget')
  })

  it('runs a spec of its own kind against a context holding no more than isAdmin and projects of Vật tư', async () => {
    type OwnCtx = { isAdmin: boolean; projects: VtProject[]; packageId: string }
    const ctx: OwnCtx = { isAdmin: true, projects: PROJECTS, packageId: 'pk-1' }
    const spec: VtImportSpec<Row, string, OwnCtx> = {
      kind: 'gt_materials',
      template: vi.fn().mockResolvedValue({ blob: new Blob(['g']), fileName: 'Mau.xlsx' }),
      title: 'Vật tư gói thầu',
      importText: 'Nhập vật tư',
      parse: vi.fn((_wb: unknown, c: OwnCtx) => parsed({ rows: [{ row: 2, code: c.packageId }] })),
      preview: vi.fn(() => PREVIEW),
      commit: vi.fn().mockResolvedValue('log-2'),
    }
    const onDone = vi.fn()
    renderApp(<VtImportFlow<Row, string, OwnCtx> spec={spec} ctx={ctx} onDone={onDone} />)
    await pick()
    const dialog = await screen.findByRole('dialog')
    expect(spec.parse).toHaveBeenCalledWith(WORKBOOK, ctx, null)
    expect(spec.preview).toHaveBeenCalledWith([{ row: 2, code: 'pk-1' }], ctx, null, {})
    await userEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận import' }))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('log-2'))
  })

  it('says the import is logged unless the spec keeps no import log', async () => {
    renderFlow(specOf())
    await pick()
    expect(await screen.findByRole('dialog')).toHaveTextContent('Lần import được ghi vào lịch sử import.')
  })

  it('does not claim an import log for a spec that keeps none', async () => {
    renderFlow(specOf({ logged: false }))
    await pick()
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Xem trước Danh mục')
    expect(dialog).not.toHaveTextContent('lịch sử import')
  })
})
