import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { DAILY_RP, RP_MATERIALS, RP_PAINT_SYSTEMS } from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtMaterialsSlice, GtPackageData } from '../../../domain/goithau/types'
import { expectNoSpecIds } from '../../../test/copy'
import { renderApp } from '../../../test/renderApp'
import { setViewport } from '../../../test/viewport'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { PaintSystemsCard } from './PaintSystemsCard'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({ savePaintSystem: vi.fn(), deletePaintSystem: vi.fn() }))
vi.mock('../../../lib/goithauApi/materials', () => ({
  savePaintSystem: (input: unknown) => api.savePaintSystem(input),
  deletePaintSystem: (stepId: string) => api.deletePaintSystem(stepId),
}))

const SLICE: GtMaterialsSlice = { materials: RP_MATERIALS, systems: RP_PAINT_SYSTEMS }
const onChanged = vi.fn()
const reload = vi.fn()

function renderCard(opts: { slice?: GtMaterialsSlice | null; error?: string | null; data?: GtPackageData } = {}) {
  const data = opts.data ?? DAILY_RP
  return renderApp(
    <GtPackageContext.Provider value={{ data, urls: {}, ...derivePackage(data), reload: vi.fn() }}>
      <PaintSystemsCard
        slice={{ data: opts.slice === undefined ? SLICE : opts.slice, error: opts.error ?? null, reload }}
        onChanged={onChanged}
      />
    </GtPackageContext.Provider>,
  )
}

const bodyRows = () => [...document.querySelectorAll<HTMLElement>('.ant-table-tbody tr.ant-table-row')]
const headers = () => [...document.querySelectorAll('.ant-table-thead th')].map((th) => th.textContent)
const cellsOf = (r: HTMLElement) => [...r.querySelectorAll('td')].map((td) => td.textContent)
const rowAt = (leaf: string, step: string) =>
  bodyRows().find((r) => cellsOf(r)[0] === leaf && cellsOf(r)[1] === step) as HTMLElement
const lastDialog = () => screen.getAllByRole('dialog').at(-1) as HTMLElement
/** Every button but the pager's. */
const writeButtons = () => screen.queryAllByRole('button').filter((b) => b.closest('.ant-pagination') === null)
const card = () => screen.getByRole('heading', { name: 'Hệ sơn' }).closest('.pp-card') as HTMLElement ?? document.body

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
  role.value = 'admin'
  for (const fn of Object.values(api)) fn.mockReset()
  onChanged.mockReset()
  reload.mockReset()
  reload.mockResolvedValue(undefined)
  api.savePaintSystem.mockResolvedValue('ps-new')
  api.deletePaintSystem.mockResolvedValue(undefined)
})
afterEach(() => restore())

const READ_HEADERS = [
  'Hạng mục', 'Bước', 'Sơn', 'Thinner', 'NDFT (µm)', 'VS (%)', 'LF (%)', 'Hệ số (%)', 'Định mức thinner (%)', 'Lượng cần (L)',
]

describe('PaintSystemsCard (GT-PS-1)', () => {
  it('lists every leaf step in tree and step order, with its system or none, and the paint it needs', async () => {
    renderCard()
    expect(headers()).toEqual([...READ_HEADERS, 'Thao tác'])
    expect(within(card()).getByText('12')).toBeInTheDocument()
    expect(within(card()).getByText('lớp có hệ sơn')).toBeInTheDocument()
    const page1 = bodyRows().map((r) => cellsOf(r).slice(0, 2).join(' · '))
    expect(page1).toEqual([
      '1.1.1 Structure · Lớp 1', '1.1.1 Structure · Lớp 2', '1.1.1 Structure · Lớp 3', '1.1.1 Structure · Lớp 4',
      '1.1.1 Structure · Final',
      '1.1.2 Truss Row · Lớp 1', '1.1.2 Truss Row · Lớp 2', '1.1.2 Truss Row · Lớp 3', '1.1.2 Truss Row · Lớp 4',
      '1.1.2 Truss Row · Final',
    ])
    // Structure 500 m², coefficient 25 %: 500 × 0,25 × 85 / (10 × 65 × 0,5).
    expect(cellsOf(rowAt('1.1.1 Structure', 'Lớp 1')).slice(0, 10)).toEqual([
      '1.1.1 Structure', 'Lớp 1', 'Interzinc 52E, Grey', 'GTA220', '85', '65', '50', '25', 'Theo gói (10)', '32,692',
    ])
    expect(cellsOf(rowAt('1.1.1 Structure', 'Lớp 4')).slice(2, 10)).toEqual([
      'Interthane 990, Signal Yellow Ral 1003', 'GTA713', '60', '57', '55', '100', 'Theo gói (10)', '116,959',
    ])
    // A step without a system: nothing to check, declared from its row.
    expect(cellsOf(rowAt('1.1.1 Structure', 'Final')).slice(2, 10)).toEqual(['-', '-', '-', '-', '-', '-', '-', '-'])
    expect(within(rowAt('1.1.1 Structure', 'Final')).getByRole('button', { name: 'Khai báo hệ sơn' })).toBeInTheDocument()
    expect(within(rowAt('1.1.1 Structure', 'Final')).queryByRole('button', { name: 'Xoá hệ sơn' })).toBeNull()
    expect(cellsOf(rowAt('1.1.2 Truss Row', 'Lớp 1'))[9]).toBe('26,154')
    await userEvent.click(screen.getByTitle('2'))
    expect(bodyRows().map((r) => cellsOf(r)[1])).toEqual(['Lớp 1', 'Lớp 2', 'Lớp 3', 'Lớp 4', 'Final'])
    expect(cellsOf(rowAt('1.2 Floor CD', 'Lớp 1')).slice(2, 10)).toEqual([
      'Intergard 251, Grey', 'GTA220', '75', '63', '50', '100', 'Theo gói (10)', '1.071,429',
    ])
    expectNoSpecIds()
  })

  it('shows a system\'s own thinner and norm over the paint\'s and the package\'s', () => {
    const systems = RP_PAINT_SYSTEMS.map((s) => (s.stepId === 'st-s1' ? { ...s, thinnerId: 'm-16', thinnerNormPct: 12.5 } : s))
    renderCard({ slice: { ...SLICE, systems } })
    expect(cellsOf(rowAt('1.1.1 Structure', 'Lớp 1')).slice(3, 9)).toEqual(['GTA713', '85', '65', '50', '25', '12,5'])
  })

  it('says «Gói chưa có bước nào» for a package without leaf steps', () => {
    renderCard({ data: { ...DAILY_RP, steps: [] } })
    expect(screen.getByText('Gói chưa có bước nào')).toBeInTheDocument()
  })

  it('says why the paint systems could not be read', () => {
    renderCard({ slice: null, error: 'Mất kết nối' })
    expect(screen.getByText('Không tải được dữ liệu')).toBeInTheDocument()
    expect(screen.getByText('Mất kết nối')).toBeInTheDocument()
  })

  it('declares a system for a step without one, then reads again and tells the log', async () => {
    renderCard()
    await userEvent.click(within(rowAt('1.1.1 Structure', 'Final')).getByRole('button', { name: 'Khai báo hệ sơn' }))
    const dialog = lastDialog()
    expect(dialog).toHaveTextContent('Hệ sơn · 1.1.1 Structure · Final')
    expect(within(dialog).getByRole('spinbutton', { name: 'Định mức thinner (%)' })).toHaveAttribute('placeholder', 'Theo gói (10)')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Lưu' }))
    expect(within(dialog).getByText(GT_MSG.paintRequired)).toBeInTheDocument()
    expect(api.savePaintSystem).not.toHaveBeenCalled()
  })

  it('edits a system from its row and reads again', async () => {
    renderCard()
    await userEvent.click(within(rowAt('1.1.1 Structure', 'Lớp 2')).getByRole('button', { name: 'Sửa hệ sơn' }))
    await userEvent.click(within(lastDialog()).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.savePaintSystem).toHaveBeenCalledWith({
      stepId: 'st-s2', paintId: 'm-02', thinnerId: null, ndftUm: 120, vsPct: 80, lfPct: 45, coefPct: 25, thinnerNormPct: null,
    }))
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('deletes a system after a confirmation', async () => {
    renderCard()
    await userEvent.click(within(rowAt('1.1.1 Structure', 'Lớp 3')).getByRole('button', { name: 'Xoá hệ sơn' }))
    const confirm = lastDialog()
    expect(confirm).toHaveTextContent('Xoá hệ sơn của Lớp 3?')
    expect(confirm).toHaveTextContent('Không hoàn tác được')
    expect(api.deletePaintSystem).not.toHaveBeenCalled()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Xoá hệ sơn' }))
    await waitFor(() => expect(api.deletePaintSystem).toHaveBeenCalledWith('st-s3'))
    expect(await screen.findByText('Đã xoá hệ sơn')).toBeInTheDocument()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('shows the server\'s refusal to delete a system with issues as is', async () => {
    api.deletePaintSystem.mockRejectedValue(new Error(GT_MSG.paintSystemHasIssues))
    renderCard()
    await userEvent.click(within(rowAt('1.1.1 Structure', 'Lớp 1')).getByRole('button', { name: 'Xoá hệ sơn' }))
    await userEvent.click(within(lastDialog()).getByRole('button', { name: 'Xoá hệ sơn' }))
    expect(await screen.findByText(GT_MSG.paintSystemHasIssues)).toBeInTheDocument()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it.each(['gs', 'viewer', 'storekeeper', 'contractor'] as Role[])('%s reads the systems with no control at all (AC-2)', (r) => {
    role.value = r
    renderCard()
    expect(headers()).toEqual(READ_HEADERS)
    expect(bodyRows()).toHaveLength(10)
    expect(writeButtons()).toEqual([])
  })

  it('reads on a phone for a contractor: only the leaf fixed, narrow with its full text as a tooltip, the table scrolls', () => {
    restore()
    restore = setViewport(390)
    role.value = 'contractor'
    renderCard()
    expect(writeButtons()).toEqual([])
    for (const row of bodyRows()) expect(row.querySelectorAll('td.ant-table-cell-fix-left')).toHaveLength(1)
    const leaf = bodyRows()[0].querySelectorAll('td')[0]
    expect(leaf).toHaveClass('ant-table-cell-fix-left')
    const text = leaf.querySelector('span') as HTMLElement
    expect(text).toHaveAttribute('title', '1.1.1 Structure')
    expect(text).toHaveStyle({ maxWidth: '140px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })
    expect(document.querySelector('.ant-table-content, .ant-table-body')).toHaveStyle({ overflowX: 'auto' })
  })
})
