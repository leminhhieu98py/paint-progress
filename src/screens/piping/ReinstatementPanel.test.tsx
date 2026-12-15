import { App as AntApp } from 'antd'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CellValue } from '../../domain/piping/imports'
import type { PipingSettings, ReinstatementPlanRow } from '../../domain/piping/types'
import type { ReinstatementEntry } from '../../lib/pipingApi'
import { expectHelperText, expectNoSpecIds, keyFactTexts, ruleTexts } from '../../test/copy'
import { renderApp } from '../../test/renderApp'
import { setViewport } from '../../test/viewport'
import { resolveChartColors } from './chartColors'
import type { PipingPanelProps } from './panelProps'
import { ReinstatementPanel } from './ReinstatementPanel'

const api = vi.hoisted(() => ({
  listReinstatementPlan: vi.fn(),
  replaceReinstatementPlan: vi.fn(),
  mergeReinstatementPlan: vi.fn(),
  importReinstatementActual: vi.fn(),
  getPipingSettings: vi.fn(),
  listReinstatementEntries: vi.fn(),
  addReinstatementEntry: vi.fn(),
  updateReinstatementEntry: vi.fn(),
  deleteReinstatementEntry: vi.fn(),
  listNotes: vi.fn(),
  addNote: vi.fn(),
}))
vi.mock('../../lib/pipingApi', () => ({
  listReinstatementPlan: (...a: unknown[]) => api.listReinstatementPlan(...a),
  replaceReinstatementPlan: (...a: unknown[]) => api.replaceReinstatementPlan(...a),
  mergeReinstatementPlan: (...a: unknown[]) => api.mergeReinstatementPlan(...a),
  importReinstatementActual: (...a: unknown[]) => api.importReinstatementActual(...a),
  getPipingSettings: (...a: unknown[]) => api.getPipingSettings(...a),
  listReinstatementEntries: (...a: unknown[]) => api.listReinstatementEntries(...a),
  addReinstatementEntry: (...a: unknown[]) => api.addReinstatementEntry(...a),
  updateReinstatementEntry: (...a: unknown[]) => api.updateReinstatementEntry(...a),
  deleteReinstatementEntry: (...a: unknown[]) => api.deleteReinstatementEntry(...a),
  listNotes: (...a: unknown[]) => api.listNotes(...a),
  addNote: (...a: unknown[]) => api.addNote(...a),
}))

/** The file reader stands in: a test hands over the sheets a workbook would read as. */
const xlsx = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('../../lib/piping/xlsx', () => ({
  readWorkbookRows: (file: unknown) => xlsx.read(file),
}))
const templates = vi.hoisted(() => ({ build: vi.fn() }))
vi.mock('../../lib/piping/templates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/piping/templates')>()),
  buildReinstatementPlanTemplate: () => templates.build(),
  buildReinstatementActualTemplate: () => templates.build(),
}))
const download = vi.hoisted(() => vi.fn())
vi.mock('../../lib/projectReport', () => ({
  downloadWorkbook: (...a: unknown[]) => download(...a),
}))

// jsdom gives Recharts no size; the stand-in prints what reaches the chart.
vi.mock('./charts', () => ({
  ReinstatementChart: ({ data, mode, colors }: {
    data: Array<Record<string, unknown>>
    mode: string
    colors?: Record<string, string>
  }) => (
    <div data-testid="reinstatement-chart" data-mode={mode} data-colors={JSON.stringify(colors ?? null)}>
      {data.map((p) => `${String(p.key)}:${String(p.plan)}/${String(p.actual)}/${String(p.planCum)}/${String(p.actualCum)}`).join(' ')}
    </div>
  ),
}))

const SETTINGS: PipingSettings = {
  projectId: 'p1', enabled: true, weekStartDate: '2026-09-28', totalTestPacks: 1022, lateThresholdDays: 7,
  chartColors: {},
}

const PLAN: ReinstatementPlanRow[] = [
  { day: '2026-10-01', planQty: 100 },
  { day: '2026-10-02', planQty: 150 },
]

const entry = (over: Partial<ReinstatementEntry>): ReinstatementEntry => ({
  id: 'e', day: '2026-10-01', qty: 1, createdBy: 'u2', createdAt: '2026-10-01T03:00:00Z', editedBy: null,
  editedAt: null, createdByName: 'Trần Văn GS', editedByName: null, ...over,
})

const ENTRIES: ReinstatementEntry[] = [
  entry({ id: 'e1', day: '2026-10-01', qty: 200 }),
  entry({
    id: 'e2', day: '2026-10-03', qty: 35, createdAt: '2026-10-03T04:00:00Z',
    editedBy: 'u1', editedAt: '2026-10-04T02:30:00Z', editedByName: 'Đoàn Linh',
  }),
]

const props = (over: Partial<PipingPanelProps> = {}): PipingPanelProps => ({
  projectId: 'p1', settings: SETTINGS, mode: 'day', variant: 'admin', role: 'admin', todayKey: '2026-10-07',
  refreshKey: 0, ...over,
})

const renderPanel = (over: Partial<PipingPanelProps> = {}) => renderApp(<ReinstatementPanel {...props(over)} />)

const asGs = { variant: 'gs', role: 'gs' } as const
const asViewer = { variant: 'gs', role: 'viewer' } as const

/** The chart, once the data is in. */
const loaded = () => screen.findByTestId('reinstatement-chart')
const dialog = () => screen.getByRole('dialog')
const qtyInput = (root: HTMLElement = document.body) => within(root).getByRole('spinbutton', { name: 'Số lượng' })
const dateInput = (root: HTMLElement = document.body) => within(root).getByLabelText('Ngày')
const entriesTable = () => within(screen.getByTestId('reinstatement-entries')).getByRole('table')
const dataRows = () => within(entriesTable()).getAllByRole('row').slice(1)

const sheet = (rows: CellValue[][]) => [{ name: 'Sheet1', rows }]
const xlsxFile = () => new File(['x'], 'plan.xlsx', {
  type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
})
const upload = async () => {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  await userEvent.upload(input, xlsxFile())
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset()
  api.listReinstatementPlan.mockResolvedValue(PLAN)
  api.listReinstatementEntries.mockResolvedValue(ENTRIES)
  api.addReinstatementEntry.mockResolvedValue('e3')
  api.updateReinstatementEntry.mockResolvedValue(undefined)
  api.deleteReinstatementEntry.mockResolvedValue(undefined)
  api.listNotes.mockResolvedValue([])
  api.replaceReinstatementPlan.mockResolvedValue({ logId: 'l1', summary: {} })
  api.mergeReinstatementPlan.mockResolvedValue({ logId: 'l2', summary: {} })
  api.importReinstatementActual.mockResolvedValue({ logId: 'l3', summary: {} })
  api.getPipingSettings.mockResolvedValue(SETTINGS)
  xlsx.read.mockReset()
  templates.build.mockReset()
  templates.build.mockResolvedValue(new Blob(['t']))
  download.mockReset()
})

describe('ReinstatementPanel: summary and chart (spec §4)', () => {
  it('reads the project plan and entries and sums them against total Test Pack in vi-VN', async () => {
    renderPanel()
    await loaded()
    expect(api.listReinstatementPlan).toHaveBeenCalledWith('p1')
    expect(api.listReinstatementEntries).toHaveBeenCalledWith('p1')
    expect(screen.getByRole('heading', { level: 2, name: 'Reinstatement' })).toBeInTheDocument()
    expect(keyFactTexts()).toContain('235/1.022 – 22,99% TestPack')
  })

  it('draws the chart in the project\'s colours (RV8-2)', async () => {
    renderPanel({ settings: { ...SETTINGS, chartColors: { 'rein.planCum': '#123456' } } })
    const colors = JSON.parse((await loaded()).getAttribute('data-colors') ?? 'null') as Record<string, string>
    expect(colors).toEqual(resolveChartColors({ 'rein.planCum': '#123456' }, []))
    expect(colors['rein.planCum']).toBe('#123456')
  })

  it('shows - for a total that is not set, with a warning that tells the admin where to set it', async () => {
    renderPanel({ settings: { ...SETTINGS, totalTestPacks: null } })
    await loaded()
    expect(keyFactTexts()).toContain('235/- – - TestPack')
    expect(screen.getByLabelText('Nhập tổng Test Pack trong Cấu hình')).toBeInTheDocument()
  })

  it('tells a foreman the total is not set yet', async () => {
    renderPanel({ ...asGs, settings: { ...SETTINGS, totalTestPacks: null } })
    await loaded()
    expect(screen.getByLabelText('Admin chưa nhập tổng Test Pack')).toBeInTheDocument()
  })

  it('charts plan and actual per day, cumulative lines ending at plan end and today', async () => {
    renderPanel()
    const chart = await loaded()
    expect(chart).toHaveAttribute('data-mode', 'day')
    const points = (chart.textContent ?? '').split(' ')
    expect(points[0]).toBe('2026-10-01:100/200/100/200')
    expect(points[1]).toBe('2026-10-02:150/0/250/200')
    expect(points[2]).toBe('2026-10-03:null/35/null/235')
    expect(points.at(-1)).toBe('2026-10-07:null/0/null/235')
  })

  it('charts weeks in week view', async () => {
    renderPanel({ mode: 'week' })
    const chart = await loaded()
    expect(chart).toHaveAttribute('data-mode', 'week')
    expect(chart.textContent).toBe('2026-09-28:250/235/250/235 2026-10-05:null/0/null/235')
  })

  it('shows an empty state with neither plan nor entries', async () => {
    api.listReinstatementPlan.mockResolvedValue([])
    api.listReinstatementEntries.mockResolvedValue([])
    renderPanel()
    expect(await screen.findByText('Chưa có Plan hoặc số lượng Reinstatement')).toBeInTheDocument()
    expect(screen.queryByTestId('reinstatement-chart')).toBeNull()
  })

  it('never shows the empty state while the data is read again, until the new read answers', async () => {
    api.listReinstatementPlan.mockResolvedValue([])
    api.listReinstatementEntries.mockResolvedValue([])
    const { rerender } = renderPanel()
    expect(await screen.findByText('Chưa có Plan hoặc số lượng Reinstatement')).toBeInTheDocument()
    let resolve: (plan: typeof PLAN) => void = () => {}
    api.listReinstatementPlan.mockReturnValue(new Promise<typeof PLAN>((r) => { resolve = r }))
    // Wrapped as renderApp wraps it, so the panel keeps its state and reads again.
    rerender(<AntApp><ReinstatementPanel {...props({ refreshKey: 1 })} /></AntApp>)
    await waitFor(() => expect(api.listReinstatementPlan).toHaveBeenCalledTimes(2))
    expect(screen.queryByText('Chưa có Plan hoặc số lượng Reinstatement')).toBeNull()
    resolve(PLAN)
    expect(await screen.findByTestId('reinstatement-chart')).toBeInTheDocument()
  })

  it('says a failed read and retries it', async () => {
    api.listReinstatementEntries.mockRejectedValueOnce(new Error('Mất kết nối'))
    renderPanel()
    expect(await screen.findByText('Không tải được Reinstatement')).toBeInTheDocument()
    expect(screen.getByText('Mất kết nối')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    await loaded()
  })

  it('reads again when Cấu hình changed something', async () => {
    const { rerender } = renderPanel()
    await loaded()
    rerender(<ReinstatementPanel {...props({ refreshKey: 1 })} />)
    await waitFor(() => expect(api.listReinstatementEntries).toHaveBeenCalledTimes(2))
  })
})

describe('ReinstatementPanel: Thêm số lượng (spec §4, Q9A, Q10A)', () => {
  // A desktop: these type their days, and a phone's date fields take no typing (jsdom reads as a phone).
  let restoreDesktop = () => {}
  beforeEach(() => { restoreDesktop = setViewport(1280) })
  afterEach(() => restoreDesktop())
  it('offers the form to a foreman with today as the day, the button waiting for a quantity', async () => {
    renderPanel(asGs)
    await loaded()
    expect(dateInput()).toHaveValue('07/10/2026')
    expect(screen.getByRole('button', { name: 'Thêm số lượng' })).toBeDisabled()
  })

  it('folds its rules away as helper text, with no spec id on screen', async () => {
    renderPanel()
    await loaded()
    await userEvent.click(screen.getByRole('button', { name: /Quy tắc áp dụng/ }))
    expectHelperText(ruleTexts())
    expectNoSpecIds()
  })

  it('refuses a quantity over total Test Pack on screen, before any write', async () => {
    renderPanel(asGs)
    await loaded()
    await userEvent.type(qtyInput(), '900')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm số lượng' }))
    expect(await screen.findByText('Vượt tổng Test Pack (đã có 235 / 1.022)')).toBeInTheDocument()
    expect(api.addReinstatementEntry).not.toHaveBeenCalled()
  })

  it('refuses when total Test Pack is not set', async () => {
    renderPanel({ ...asGs, settings: { ...SETTINGS, totalTestPacks: null } })
    await loaded()
    await userEvent.type(qtyInput(), '5')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm số lượng' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Admin chưa nhập tổng Test Pack')
    expect(api.addReinstatementEntry).not.toHaveBeenCalled()
  })

  it('adds a vi decimal on a past day, then reads the list again', async () => {
    renderPanel(asGs)
    await loaded()
    await userEvent.clear(dateInput())
    await userEvent.type(dateInput(), '05/10/2026{Enter}')
    await userEvent.type(qtyInput(), '2,5')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm số lượng' }))
    await waitFor(() => expect(api.addReinstatementEntry).toHaveBeenCalledWith('p1', '2026-10-05', 2.5))
    await waitFor(() => expect(api.listReinstatementEntries).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('Đã thêm số lượng')).toBeInTheDocument()
  })

  it('adds once however often Enter or the button is hit while the save runs', async () => {
    let finish: (id: string) => void = () => {}
    api.addReinstatementEntry.mockImplementation(() => new Promise<string>((resolve) => { finish = resolve }))
    renderPanel(asGs)
    await loaded()
    await userEvent.type(qtyInput(), '3{Enter}{Enter}')
    await userEvent.dblClick(screen.getByRole('button', { name: /Thêm số lượng/ }))
    expect(api.addReinstatementEntry).toHaveBeenCalledTimes(1)
    finish('e3')
    await waitFor(() => expect(api.listReinstatementEntries).toHaveBeenCalledTimes(2))
    expect(api.addReinstatementEntry).toHaveBeenCalledTimes(1)
  })

  it('shows the database message as is', async () => {
    api.addReinstatementEntry.mockRejectedValue(new Error('Vượt tổng Test Pack (đã có 1.020 / 1.022)'))
    renderPanel(asGs)
    await loaded()
    await userEvent.type(qtyInput(), '1')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm số lượng' }))
    expect(await screen.findByText('Vượt tổng Test Pack (đã có 1.020 / 1.022)')).toBeInTheDocument()
  })

  it('offers the form to the admin too', async () => {
    renderPanel()
    await loaded()
    expect(screen.getByRole('button', { name: 'Thêm số lượng' })).toBeInTheDocument()
  })

  it('gives a viewer no form, no row action and no import', async () => {
    renderPanel(asViewer)
    await loaded()
    expect(screen.queryByRole('button', { name: 'Thêm số lượng' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sửa số lượng' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Xoá số lượng' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Nhập Plan/ })).toBeNull()
  })
})

describe('ReinstatementPanel: entries (spec §4, Q8C)', () => {
  // A desktop: these type their days, and a phone's date fields take no typing (jsdom reads as a phone).
  let restoreDesktop = () => {}
  beforeEach(() => { restoreDesktop = setViewport(1280) })
  afterEach(() => restoreDesktop())
  it('lists entries newest first with who entered them, when, and who edited them', async () => {
    renderPanel()
    await loaded()
    const rows = dataRows()
    expect(rows[0]).toHaveTextContent('03/10/2026')
    expect(rows[0]).toHaveTextContent('35')
    expect(rows[0]).toHaveTextContent('Trần Văn GS')
    expect(rows[0]).toHaveTextContent('11:00 03/10/2026')
    expect(rows[0]).toHaveTextContent('Đoàn Linh')
    expect(rows[1]).toHaveTextContent('01/10/2026')
    expect(rows[1]).toHaveTextContent('200')
  })

  it('lets the admin edit an entry, checked against the cap without the entry itself', async () => {
    renderPanel()
    await loaded()
    await userEvent.click(within(dataRows()[0]).getByRole('button', { name: 'Sửa số lượng' }))
    expect(qtyInput(dialog())).toHaveValue('35')
    expect(dateInput(dialog())).toHaveValue('03/10/2026')

    await userEvent.clear(qtyInput(dialog()))
    await userEvent.type(qtyInput(dialog()), '900')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog()).findByText('Vượt tổng Test Pack (đã có 200 / 1.022)')).toBeInTheDocument()
    expect(api.updateReinstatementEntry).not.toHaveBeenCalled()

    await userEvent.clear(qtyInput(dialog()))
    await userEvent.type(qtyInput(dialog()), '40')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.updateReinstatementEntry).toHaveBeenCalledWith('e2', { day: '2026-10-03', qty: 40 }))
    await waitFor(() => expect(api.listReinstatementEntries).toHaveBeenCalledTimes(2))
  })

  it('lets the admin lower an entry or move its day while the project is over the cap, and refuses a raise', async () => {
    // Entered 235 against a total the admin since lowered to 200.
    renderPanel({ settings: { ...SETTINGS, totalTestPacks: 200 } })
    await loaded()
    const openEdit = async () => {
      await userEvent.click(within(dataRows()[0]).getByRole('button', { name: 'Sửa số lượng' }))
      return screen.getByRole('dialog')
    }

    let edit = await openEdit()
    await userEvent.clear(qtyInput(edit))
    await userEvent.type(qtyInput(edit), '30')
    await userEvent.click(within(edit).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.updateReinstatementEntry).toHaveBeenCalledWith('e2', { day: '2026-10-03', qty: 30 }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    edit = await openEdit()
    await userEvent.clear(dateInput(edit))
    await userEvent.type(dateInput(edit), '02/10/2026{Enter}')
    await userEvent.click(within(edit).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.updateReinstatementEntry).toHaveBeenLastCalledWith('e2', { day: '2026-10-02', qty: 35 }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    edit = await openEdit()
    await userEvent.clear(qtyInput(edit))
    await userEvent.type(qtyInput(edit), '36')
    await userEvent.click(within(edit).getByRole('button', { name: 'Lưu' }))
    expect(await within(edit).findByText('Vượt tổng Test Pack (đã có 200 / 200)')).toBeInTheDocument()
    expect(api.updateReinstatementEntry).toHaveBeenCalledTimes(2)
  })

  it('keeps a refused edit open with the database message', async () => {
    api.updateReinstatementEntry.mockRejectedValue(new Error('Không lưu được: dữ liệu này không còn tồn tại, hoặc bạn không có quyền sửa.'))
    renderPanel()
    await loaded()
    await userEvent.click(within(dataRows()[0]).getByRole('button', { name: 'Sửa số lượng' }))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog()).findByText(/Không lưu được/)).toBeInTheDocument()
  })

  it('lets the admin delete an entry after a confirmation', async () => {
    renderPanel()
    await loaded()
    await userEvent.click(within(dataRows()[1]).getByRole('button', { name: 'Xoá số lượng' }))
    expect(within(dialog()).getByText('Xoá số lượng ngày 01/10/2026?')).toBeInTheDocument()
    expect(api.deleteReinstatementEntry).not.toHaveBeenCalled()
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Xoá' }))
    await waitFor(() => expect(api.deleteReinstatementEntry).toHaveBeenCalledWith('e1'))
    await waitFor(() => expect(api.listReinstatementEntries).toHaveBeenCalledTimes(2))
  })
})

describe('ReinstatementPanel: layout', () => {
  let restoreViewport = () => {}
  afterEach(() => restoreViewport())
  const antTable = () => screen.getByTestId('reinstatement-entries').querySelector('.ant-table') as HTMLElement

  it('scrolls the entries sideways on a phone, headers on one line, the day column pinned (MOB-01)', async () => {
    restoreViewport = setViewport(390)
    renderPanel()
    await loaded()
    expect(antTable()).toHaveClass('ant-table-scroll-horizontal')
    expect(antTable().querySelector('table')?.getAttribute('style')).toContain('width: max-content')
    const pinned = antTable().querySelectorAll('thead th.ant-table-cell-fix-left')
    expect(pinned).toHaveLength(1)
    expect(pinned[0]).toHaveTextContent(/^Ngày$/)
  })

  it('pins nothing from 768 px', async () => {
    restoreViewport = setViewport(1280)
    renderPanel()
    await loaded()
    expect(antTable()).toHaveClass('ant-table-scroll-horizontal')
    expect(antTable()).not.toHaveClass('ant-table-has-fix-left')
  })

  it('gives a foreman no empty action slot in the card header', async () => {
    renderPanel(asGs)
    await loaded()
    const header = screen.getByRole('heading', { level: 2, name: 'Reinstatement' }).parentElement as HTMLElement
    expect(header.lastElementChild).toHaveAttribute('data-testid', 'key-facts')
  })

  it('lets the admin\'s header actions wrap instead of running past the card', async () => {
    restoreViewport = setViewport(780)
    renderPanel()
    await loaded()
    const header = screen.getByRole('heading', { level: 2, name: 'Reinstatement' }).parentElement as HTMLElement
    const actions = within(header).getByTestId('header-actions')
    expect(actions.style.flexWrap).toBe('wrap')
    expect(within(actions).getByRole('button', { name: /Nhập Plan/ })).toBeInTheDocument()
  })
})

describe('ReinstatementPanel: Plan import (spec §8)', () => {
  it('offers the template and the import to the admin only', async () => {
    renderPanel(asGs)
    await loaded()
    expect(screen.queryByRole('button', { name: 'Tải file mẫu' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Nhập Plan/ })).toBeNull()
  })

  it('downloads the template', async () => {
    renderPanel()
    await loaded()
    await userEvent.click(screen.getByRole('button', { name: 'Tải file mẫu' }))
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.any(Blob), 'Mau_Reinstatement_Plan.xlsx'))
  })

  it('lists the row errors of a bad file and writes nothing', async () => {
    xlsx.read.mockResolvedValue(sheet([['Date', 'Plan Qty'], ['01/10/2026', 100], ['abc', 5]]))
    renderPanel()
    await loaded()
    await upload()
    expect(await screen.findByText('Không import được plan.xlsx')).toBeInTheDocument()
    const row = within(dialog()).getByText('Ngày không hợp lệ: "abc"').closest('tr') as HTMLElement
    expect(row).toHaveTextContent('3')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Đóng' }))
    expect(api.replaceReinstatementPlan).not.toHaveBeenCalled()
  })

  it('says a file it cannot open', async () => {
    xlsx.read.mockRejectedValue(new Error('File lớn hơn 5 MB'))
    renderPanel()
    await loaded()
    await upload()
    expect(await screen.findByText('File lớn hơn 5 MB')).toBeInTheDocument()
    expect(api.replaceReinstatementPlan).not.toHaveBeenCalled()
  })

  it('previews the diff with counts and old → new, then replaces the plan on confirm', async () => {
    xlsx.read.mockResolvedValue(sheet([['Date', 'Plan Qty'], ['02/10/2026', 175], ['03/10/2026', 50]]))
    renderPanel()
    await loaded()
    await upload()
    expect(await screen.findByText('Xem trước Reinstatement Plan')).toBeInTheDocument()
    expect(keyFactTexts(dialog())).toEqual(['1 thêm', '1 sửa', '1 xoá', '0 giữ nguyên'])
    const line = (day: string) => within(dialog()).getByText(day).closest('tr') as HTMLElement
    expect(line('02/10/2026')).toHaveTextContent(/Sửa.*150.*175/)
    expect(line('03/10/2026')).toHaveTextContent(/Thêm.*-.*50/)
    expect(line('01/10/2026')).toHaveTextContent(/Xoá.*100.*-/)
    expect(api.replaceReinstatementPlan).not.toHaveBeenCalled()

    await userEvent.click(within(dialog()).getByRole('button', { name: 'Thay thế Plan' }))
    await waitFor(() => expect(api.replaceReinstatementPlan).toHaveBeenCalledWith(
      'p1',
      [{ day: '2026-10-02', planQty: 175 }, { day: '2026-10-03', planQty: 50 }],
      'plan.xlsx',
      { sheet: 'Sheet1', warnings: 0, mode: 'replace' },
    ))
    expect(api.mergeReinstatementPlan).not.toHaveBeenCalled()
    await waitFor(() => expect(api.listReinstatementPlan).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('Đã import Reinstatement Plan')).toBeInTheDocument()
  })

  it('previews Update Plan without removals, a blank cell kept, and merges on confirm (RV8-5)', async () => {
    xlsx.read.mockResolvedValue(sheet([['Date', 'Plan Qty'], ['02/10/2026', 175], ['03/10/2026', null], ['04/10/2026', 50]]))
    renderPanel()
    await loaded()
    await upload()
    // Plan (the replace) refuses the blank cell, as it always did.
    expect(await screen.findByText('Thiếu Plan Qty')).toBeInTheDocument()
    await userEvent.click(within(dialog()).getByText('Update Plan', { selector: '.ant-segmented-item-label' }))
    expect(await screen.findByText('Xem trước Reinstatement Plan')).toBeInTheDocument()
    const preview = screen.getAllByRole('dialog').at(-1) as HTMLElement
    expect(keyFactTexts(preview)).toEqual(['1 thêm', '1 sửa', '0 giữ nguyên'])
    expect(within(preview).getByText('02/10/2026').closest('tr')).toHaveTextContent(/Sửa.*150.*175/)
    expect(within(preview).getByText('04/10/2026').closest('tr')).toHaveTextContent(/Thêm.*-.*50/)
    // 01/10 is not in the file: kept, so not listed.
    expect(within(preview).queryByText('01/10/2026')).toBeNull()

    await userEvent.click(within(preview).getByRole('button', { name: 'Update Plan' }))
    await waitFor(() => expect(api.mergeReinstatementPlan).toHaveBeenCalledWith(
      'p1',
      [{ day: '2026-10-02', planQty: 175 }, { day: '2026-10-04', planQty: 50 }],
      'plan.xlsx',
      { sheet: 'Sheet1', warnings: 1, mode: 'update' },
    ))
    expect(api.replaceReinstatementPlan).not.toHaveBeenCalled()
    await waitFor(() => expect(api.listReinstatementPlan).toHaveBeenCalledTimes(2))
  })

  it('keeps the preview open with the message when the replace is refused', async () => {
    xlsx.read.mockResolvedValue(sheet([['Date', 'Plan Qty'], ['02/10/2026', 175]]))
    api.replaceReinstatementPlan.mockRejectedValue(new Error('Bạn không có quyền thực hiện thao tác này'))
    renderPanel()
    await loaded()
    await upload()
    await screen.findByText('Xem trước Reinstatement Plan')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Thay thế Plan' }))
    expect(await within(dialog()).findByText('Bạn không có quyền thực hiện thao tác này')).toBeInTheDocument()
  })
})

describe('ReinstatementPanel: Nhập Actual (RV8-6)', () => {
  /** The file input of the Nhập Actual button. */
  const uploadActual = async () => {
    const button = screen.getByRole('button', { name: /Nhập Actual/ })
    const input = button.closest('.ant-upload')?.querySelector('input[type="file"]') as HTMLInputElement
    await userEvent.upload(input, new File(['x'], 'actual.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }))
  }

  it('gives the admin Nhập Actual and its template beside the Plan import', async () => {
    renderPanel()
    await loaded()
    expect(screen.getByRole('button', { name: /Nhập Actual/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Tải file mẫu Actual' }))
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.any(Blob), 'Mau_Reinstatement_Actual.xlsx'))
  })

  it('gives a foreman and a viewer no Actual import', async () => {
    for (const role of [asGs, asViewer]) {
      const { unmount } = renderPanel(role)
      await loaded()
      expect(screen.queryByRole('button', { name: /Nhập Actual/ })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Tải file mẫu Actual' })).toBeNull()
      unmount()
    }
  })

  it('previews day totals, confirms the overwrite naming the count, then imports and reads again', async () => {
    // 01/10 holds 200 (overwritten), 04/10 none (added), 05/10 blank (kept).
    xlsx.read.mockResolvedValue(sheet([['Date', 'Actual Qty'], ['01/10/2026', 150], ['04/10/2026', 10], ['05/10/2026', null]]))
    renderPanel()
    await loaded()
    await uploadActual()
    expect(await screen.findByText('Xem trước Reinstatement Actual')).toBeInTheDocument()
    expect(keyFactTexts(dialog())).toEqual(['1 thêm', '1 sửa', '0 giữ nguyên'])
    expect(within(dialog()).getByText('01/10/2026').closest('tr')).toHaveTextContent(/Sửa.*200.*150/)
    expect(within(dialog()).getByText('04/10/2026').closest('tr')).toHaveTextContent(/Thêm.*-.*10/)
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Nhập Actual' }))
    expect(api.importReinstatementActual).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(2))
    const confirm = screen.getAllByRole('dialog').at(-1) as HTMLElement
    expect(within(confirm).getByText('Ghi đè 1 ngày đã có số liệu')).toBeInTheDocument()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Nhập Actual' }))
    await waitFor(() => expect(api.importReinstatementActual).toHaveBeenCalledWith(
      'p1',
      [{ day: '2026-10-01', qty: 150 }, { day: '2026-10-04', qty: 10 }],
      'actual.xlsx',
      { sheet: 'Sheet1', warnings: 0 },
    ))
    // The page's read, the preview's fresh one, and the read after the import.
    await waitFor(() => expect(api.listReinstatementEntries).toHaveBeenCalledTimes(3))
    expect(api.replaceReinstatementPlan).not.toHaveBeenCalled()
  })

  it('imports on one confirm when nothing stored is overwritten', async () => {
    xlsx.read.mockResolvedValue(sheet([['Date', 'Actual Qty'], ['04/10/2026', 10]]))
    renderPanel()
    await loaded()
    await uploadActual()
    await screen.findByText('Xem trước Reinstatement Actual')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Nhập Actual' }))
    await waitFor(() => expect(api.importReinstatementActual).toHaveBeenCalledTimes(1))
  })

  it('refuses a file that would pass total Test Pack, or a future day, and writes nothing', async () => {
    xlsx.read.mockResolvedValue(sheet([['Date', 'Actual Qty'], ['05/10/2026', 900]]))
    renderPanel()
    await loaded()
    await uploadActual()
    expect(await screen.findByText('Không import được actual.xlsx')).toBeInTheDocument()
    expect(within(dialog()).getByText('Vượt tổng Test Pack (đã có 1.135 / 1.022)')).toBeInTheDocument()
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Đóng' }))

    xlsx.read.mockResolvedValue(sheet([['Date', 'Actual Qty'], ['08/10/2026', 1]]))
    await uploadActual()
    expect(await screen.findByText('Không nhập được ngày trong tương lai (08/10/2026)')).toBeInTheDocument()
    expect(api.importReinstatementActual).not.toHaveBeenCalled()
  })

  it('reads the entries and total Test Pack afresh: an entry added since the page opened is an overwrite', async () => {
    xlsx.read.mockResolvedValue(sheet([['Date', 'Actual Qty'], ['04/10/2026', 10]]))
    renderPanel()
    await loaded()
    api.listReinstatementEntries.mockResolvedValue([...ENTRIES, entry({ id: 'e3', day: '2026-10-04', qty: 4 })])
    await uploadActual()
    await screen.findByText('Xem trước Reinstatement Actual')
    expect(within(dialog()).getByText('04/10/2026').closest('tr')).toHaveTextContent(/Sửa.*4.*10/)
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Nhập Actual' }))
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(2))
    expect(within(screen.getAllByRole('dialog').at(-1) as HTMLElement).getByText('Ghi đè 1 ngày đã có số liệu'))
      .toBeInTheDocument()
    expect(api.getPipingSettings).toHaveBeenCalledWith('p1')
  })

  it('checks the cap against total Test Pack as stored now, not as the page read it', async () => {
    xlsx.read.mockResolvedValue(sheet([['Date', 'Actual Qty'], ['04/10/2026', 10]]))
    renderPanel()
    await loaded()
    api.getPipingSettings.mockResolvedValue({ ...SETTINGS, totalTestPacks: 240 })
    await uploadActual()
    expect(await screen.findByText('Vượt tổng Test Pack (đã có 245 / 240)')).toBeInTheDocument()
    expect(api.importReinstatementActual).not.toHaveBeenCalled()
  })

  it('refuses any Actual file while total Test Pack is not set', async () => {
    xlsx.read.mockResolvedValue(sheet([['Date', 'Actual Qty'], ['04/10/2026', 1]]))
    renderPanel({ settings: { ...SETTINGS, totalTestPacks: null } })
    await loaded()
    api.getPipingSettings.mockResolvedValue({ ...SETTINGS, totalTestPacks: null })
    await uploadActual()
    expect(await within(await screen.findByRole('dialog')).findByText('Admin chưa nhập tổng Test Pack')).toBeInTheDocument()
    expect(api.importReinstatementActual).not.toHaveBeenCalled()
  })
})

describe('ReinstatementPanel: admin notes (spec §9)', () => {
  // A desktop: these type their days, and a phone's date fields take no typing (jsdom reads as a phone).
  let restoreDesktop = () => {}
  beforeEach(() => { restoreDesktop = setViewport(1280) })
  afterEach(() => restoreDesktop())
  const NOTE = {
    id: 'n1', target: 'reinstatement_day', day: '2026-10-03', spoolId: null, body: 'Mưa, nghỉ chiều',
    authorId: 'u1', createdAt: '2026-10-03T09:00:00Z', updatedBy: null, updatedAt: null, authorName: 'Đoàn Linh',
    updatedByName: null,
  }
  const OTHER_TAB = { ...NOTE, id: 'n2', target: 'manpower_day', body: 'Ghi chú Manpower' }

  it('marks the days with notes and opens a day\'s thread, the same day on Manpower apart', async () => {
    api.listNotes.mockResolvedValue([NOTE, OTHER_TAB])
    renderPanel()
    await loaded()
    expect(api.listNotes).toHaveBeenCalledWith('p1')
    const [oct3, oct1] = dataRows()
    expect(await within(oct3).findByRole('button', { name: 'Ghi chú (1)' })).toBeInTheDocument()
    expect(within(oct1).getByRole('button', { name: 'Ghi chú' })).toBeInTheDocument()
    await userEvent.click(within(oct3).getByRole('button', { name: 'Ghi chú (1)' }))
    const drawer = screen.getByText('Ghi chú Reinstatement 03/10/2026').closest('.ant-drawer-content') as HTMLElement
    expect(within(drawer).getByText('Mưa, nghỉ chiều')).toBeInTheDocument()
    expect(within(drawer).queryByText('Ghi chú Manpower')).toBeNull()
  })

  it('puts one note button on a day with several entries, on its first row', async () => {
    api.listNotes.mockResolvedValue([NOTE])
    api.listReinstatementEntries.mockResolvedValue([
      ...ENTRIES, entry({ id: 'e3', day: '2026-10-03', qty: 5, createdAt: '2026-10-03T08:00:00Z' }),
    ])
    renderPanel()
    await loaded()
    const rows = dataRows()
    expect(rows).toHaveLength(3)
    expect(await within(rows[0]).findByRole('button', { name: 'Ghi chú (1)' })).toBeInTheDocument()
    expect(within(rows[1]).queryByRole('button', { name: /Ghi chú/ })).toBeNull()
    expect(within(entriesTable()).getAllByRole('button', { name: /^Ghi chú/ })).toHaveLength(2)
  })

  it('puts the note button on the first row of a day on each page the day spans', async () => {
    // Eleven entries on 02/10 run past the first page of ten; 01/10 follows on page 2.
    const oct2 = Array.from({ length: 11 }, (_, i) => entry({
      id: `d${String(i).padStart(2, '0')}`, day: '2026-10-02', createdAt: `2026-10-02T${String(10 + i)}:00:00Z`,
    }))
    api.listReinstatementEntries.mockResolvedValue([...oct2, entry({ id: 'e1', day: '2026-10-01' })])
    renderPanel()
    await loaded()
    const noteButtons = () => within(entriesTable()).getAllByRole('button', { name: /^Ghi chú/ })
    expect(await within(dataRows()[0]).findByRole('button', { name: 'Ghi chú' })).toBeInTheDocument()
    expect(noteButtons()).toHaveLength(1)
    await userEvent.click(within(screen.getByTestId('reinstatement-entries')).getByTitle('2'))
    const [carried, oct1] = dataRows()
    expect(within(carried).getAllByRole('cell')[0]).toHaveTextContent('02/10/2026')
    expect(within(carried).getByRole('button', { name: 'Ghi chú' })).toBeInTheDocument()
    expect(within(oct1).getByRole('button', { name: 'Ghi chú' })).toBeInTheDocument()
    expect(noteButtons()).toHaveLength(2)
  })

  it('warns on the panel when the notes cannot be read, marks the icons, and retries', async () => {
    api.listNotes.mockRejectedValueOnce(new Error('mất mạng')).mockResolvedValue([NOTE])
    renderPanel()
    await loaded()
    const alert = (await screen.findByText('Không tải được ghi chú')).closest('.ant-alert') as HTMLElement
    expect(within(alert).getByText('mất mạng')).toBeInTheDocument()
    expect(within(dataRows()[0]).getByRole('button', { name: 'Ghi chú (không tải được)' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ghi chú' })).toBeNull()
    await userEvent.click(within(alert).getByRole('button', { name: 'Thử lại' }))
    expect(await within(dataRows()[0]).findByRole('button', { name: 'Ghi chú (1)' })).toBeInTheDocument()
    expect(api.listNotes).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('Không tải được ghi chú')).toBeNull()
  })

  it('reaches every noted day from Ghi chú theo ngày, a day with no entry row too, and adds on any picked day', async () => {
    // 05/10 has no entry (a rain day, or its only entry was deleted).
    const RAIN = { ...NOTE, id: 'n9', day: '2026-10-05', body: 'Mưa, nghỉ' }
    api.listNotes.mockResolvedValue([NOTE, RAIN, OTHER_TAB])
    api.addNote.mockResolvedValue(NOTE)
    renderPanel()
    await loaded()
    const card = screen.getByRole('heading', { level: 2, name: 'Số lượng đã nhập' }).parentElement as HTMLElement
    await userEvent.click(within(card).getByRole('button', { name: 'Ghi chú theo ngày' }))
    const drawer = screen.getByText('Ghi chú theo ngày Reinstatement').closest('.ant-drawer-content') as HTMLElement
    expect(within(drawer).getByLabelText('Ngày ghi chú')).toHaveValue('07/10/2026')
    const noted = within(drawer).getByRole('list', { name: 'Ngày có ghi chú' })
    expect(within(noted).getAllByRole('button').map((b) => b.textContent)).toEqual(['05/10/2026 (1)', '03/10/2026 (1)'])
    await userEvent.click(within(noted).getByRole('button', { name: '05/10/2026 (1)' }))
    expect(within(drawer).getByText('Mưa, nghỉ')).toBeInTheDocument()
    expect(within(drawer).getByLabelText('Ngày ghi chú')).toHaveValue('05/10/2026')

    const picker = within(drawer).getByLabelText('Ngày ghi chú')
    await userEvent.clear(picker)
    await userEvent.type(picker, '06/10/2026{Enter}')
    expect(within(drawer).getByText('Chưa có ghi chú')).toBeInTheDocument()
    await userEvent.type(within(drawer).getByRole('textbox', { name: 'Ghi chú mới' }), 'Chờ vật tư')
    await userEvent.click(within(drawer).getByRole('button', { name: 'Thêm ghi chú' }))
    expect(api.addNote).toHaveBeenCalledWith('p1', { target: 'reinstatement_day', day: '2026-10-06' }, 'Chờ vật tư')
  })

  it('closes an open notes drawer when the project changes', async () => {
    api.listNotes.mockResolvedValue([NOTE])
    const { rerender } = renderPanel()
    await loaded()
    await userEvent.click(await within(dataRows()[0]).findByRole('button', { name: 'Ghi chú (1)' }))
    expect(screen.getByText('Ghi chú Reinstatement 03/10/2026')).toBeInTheDocument()
    rerender(<ReinstatementPanel {...props({ projectId: 'p2' })} />)
    await waitFor(() => expect(api.listNotes).toHaveBeenCalledWith('p2'))
    expect(screen.queryByText('Ghi chú Reinstatement 03/10/2026')).toBeNull()
  })

  it('adds a note on a day and reads the notes again', async () => {
    api.addNote.mockResolvedValue(NOTE)
    renderPanel()
    await loaded()
    await userEvent.click(within(dataRows()[1]).getByRole('button', { name: 'Ghi chú' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Ghi chú mới' }), 'Thiếu vật tư')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm ghi chú' }))
    expect(api.addNote).toHaveBeenCalledWith('p1', { target: 'reinstatement_day', day: '2026-10-01' }, 'Thiếu vật tư')
    await waitFor(() => expect(api.listNotes).toHaveBeenCalledTimes(2))
  })

  it.each([['a foreman', asGs], ['a viewer', asViewer]])('never reads or shows notes for %s', async (_who, as) => {
    renderPanel(as)
    await loaded()
    expect(screen.queryByRole('button', { name: /Ghi chú/ })).toBeNull()
    expect(api.listNotes).not.toHaveBeenCalled()
  })
})

describe('ReinstatementPanel: sections by role (RV8-8)', () => {
  const planCard = () => screen.queryByRole('heading', { level: 2, name: 'Plan' })
  const rules = () => screen.queryByRole('button', { name: /Quy tắc áp dụng/ })

  it('shows the admin the entries, the rules and the plan', async () => {
    renderPanel()
    await loaded()
    expect(screen.getByTestId('reinstatement-entries')).toBeInTheDocument()
    expect(rules()).toBeInTheDocument()
    expect(planCard()).toBeInTheDocument()
  })

  it('shows a foreman the summary, the chart and the form, no entries, rules or plan', async () => {
    renderPanel(asGs)
    await loaded()
    expect(keyFactTexts()).toContain('235/1.022 – 22,99% TestPack')
    expect(screen.getByRole('button', { name: 'Thêm số lượng' })).toBeInTheDocument()
    expect(screen.queryByTestId('reinstatement-entries')).toBeNull()
    expect(rules()).toBeNull()
    expect(planCard()).toBeNull()
  })

  it('shows a viewer the summary and the chart only', async () => {
    renderPanel(asViewer)
    await loaded()
    expect(keyFactTexts()).toContain('235/1.022 – 22,99% TestPack')
    expect(screen.queryByTestId('reinstatement-entries')).toBeNull()
    expect(rules()).toBeNull()
    expect(planCard()).toBeNull()
    expect(screen.queryByRole('heading', { level: 2, name: 'Số lượng đã nhập' })).toBeNull()
  })
})
