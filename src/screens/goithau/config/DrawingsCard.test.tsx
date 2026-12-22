import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '../../../auth/AuthProvider'
import { DAILY_RP } from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtDrawing, GtPackageData } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, openDropdown } from '../../../test/select'
import { setViewport } from '../../../test/viewport'
import { GtPackageContext, derivePackage } from '../package/usePackageData'
import { DrawingsCard } from './DrawingsCard'

const role = vi.hoisted(() => ({ value: 'admin' as Role }))
vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: role.value, active: true } }),
}))
const api = vi.hoisted(() => ({
  addDrawing: vi.fn(), renameDrawing: vi.fn(), deleteDrawing: vi.fn(), copyDeckDrawing: vi.fn(),
  drawingFileToPng: vi.fn(), pdfPageCount: vi.fn(), listDecks: vi.fn(), listProjectNames: vi.fn(),
}))
vi.mock('../../../lib/goithauApi/drawings', () => ({
  addDrawing: (...a: unknown[]) => api.addDrawing(...a),
  renameDrawing: (...a: unknown[]) => api.renameDrawing(...a),
  deleteDrawing: (...a: unknown[]) => api.deleteDrawing(...a),
  copyDeckDrawing: (...a: unknown[]) => api.copyDeckDrawing(...a),
}))
vi.mock('../../../lib/goithau/rasterToPng', async (original) => ({
  ...(await original<typeof import('../../../lib/goithau/rasterToPng')>()),
  drawingFileToPng: (...a: unknown[]) => api.drawingFileToPng(...a),
}))
vi.mock('../../../lib/pdfToPng', () => ({ pdfPageCount: (f: File) => api.pdfPageCount(f) }))
vi.mock('../../../lib/decksApi', () => ({ listDecks: (p: string) => api.listDecks(p) }))
vi.mock('../../../lib/projectsApi', () => ({ listProjectNames: (o: unknown) => api.listProjectNames(o) }))

const reload = vi.fn()

function Path() {
  return <div data-testid="path">{useLocation().pathname}</div>
}

function renderCard(data: GtPackageData = DAILY_RP) {
  return renderApp(
    <MemoryRouter initialEntries={[`/goi-thau/${data.pkg.id}/cau-hinh`]}>
      <GtPackageContext.Provider value={{ data, urls: {}, ...derivePackage(data), reload }}>
        <Routes>
          <Route path="/goi-thau/:packageId/cau-hinh" element={<DrawingsCard />} />
          <Route path="*" element={<Path />} />
        </Routes>
      </GtPackageContext.Provider>
    </MemoryRouter>,
  )
}

const SECOND: GtDrawing = { ...DAILY_RP.drawings[0], id: 'dr-2', seq: 2, name: 'Mặt bằng tầng 2', imagePath: null }
const WITH_TWO: GtPackageData = { ...DAILY_RP, drawings: [...DAILY_RP.drawings, SECOND] }
const rows = () => [...document.querySelectorAll('tbody tr.ant-table-row')] as HTMLElement[]
const cells = (row: HTMLElement) => [...row.querySelectorAll('td')].map((td) => td.textContent ?? '')
const dialog = () => screen.getAllByRole('dialog').at(-1) as HTMLElement
const fileInput = () => dialog().querySelector('input[type="file"]') as HTMLInputElement

beforeEach(() => {
  setViewport(1280)
  role.value = 'admin'
  reload.mockReset()
  reload.mockResolvedValue(undefined)
  for (const fn of Object.values(api)) fn.mockReset()
  api.addDrawing.mockResolvedValue('dr-new')
  api.renameDrawing.mockResolvedValue(undefined)
  api.deleteDrawing.mockResolvedValue({ fileRemoved: true })
  api.copyDeckDrawing.mockResolvedValue({ drawingId: 'dr-new', zones: 12 })
  api.drawingFileToPng.mockResolvedValue({ blob: new Blob(['png']), width: 2000, height: 1000 })
  api.pdfPageCount.mockResolvedValue(2)
  api.listProjectNames.mockResolvedValue([
    { id: 'pr-bb1', name: 'Dự án BB1', code: 'BB1', active: true },
    { id: 'pr-dh', name: 'Đại Hùng', code: 'DH', active: true },
  ])
  api.listDecks.mockImplementation(async (projectId: string) => (projectId === 'pr-bb1' ? [
    { id: 'dk-1', projectId, seq: 1, name: 'Sub Cellar Deck', code: 'SCD', imagePath: 'pr-bb1/dk-1.png' },
    { id: 'dk-2', projectId, seq: 2, name: 'Main Deck', code: 'MD', imagePath: null },
  ] : []))
})

describe('DrawingsCard: the list (GT-CFG-4)', () => {
  it('lists each drawing with the items on it, its zone count and total m²', () => {
    renderCard(WITH_TWO)
    const headers = [...document.querySelectorAll('thead th')].map((th) => th.textContent)
    expect(headers).toEqual(['Tên bản vẽ', 'Hạng mục trên bản vẽ', 'Số zone', 'Tổng m²', 'Thao tác'])
    expect(cells(rows()[0]).slice(0, 4))
      .toEqual(['Mặt bằng tầng 1', '1.1.1 Structure, 1.1.2 Truss Row, 1.2 Floor CD', '8', '5.130,00'])
    expect(cells(rows()[1]).slice(0, 4)).toEqual(['Mặt bằng tầng 2', '-', '0', '0,00'])
  })

  it('says when the package has no drawing', () => {
    renderCard({ ...DAILY_RP, drawings: [], zones: [] })
    expect(screen.getByText('Gói chưa có bản vẽ')).toBeInTheDocument()
  })

  it('opens the drawing editor', async () => {
    renderCard()
    await userEvent.click(within(rows()[0]).getByRole('button', { name: 'Mở bản vẽ' }))
    expect(screen.getByTestId('path')).toHaveTextContent(`/goi-thau/${DAILY_RP.pkg.id}/cau-hinh/ban-ve/dr-1`)
  })

  it('offers no «Mở bản vẽ» on a phone, where the editor does not open', () => {
    setViewport(390)
    renderCard()
    expect(within(rows()[0]).queryByRole('button', { name: 'Mở bản vẽ' })).toBeNull()
    expect(within(rows()[0]).getByRole('button', { name: 'Đổi tên bản vẽ' })).toBeInTheDocument()
    expect(within(rows()[0]).getByRole('button', { name: 'Xoá bản vẽ' })).toBeInTheDocument()
  })

  it('renames a drawing', async () => {
    renderCard()
    await userEvent.click(within(rows()[0]).getByRole('button', { name: 'Đổi tên bản vẽ' }))
    const name = within(dialog()).getByRole('textbox', { name: 'Tên bản vẽ' })
    expect(name).toHaveValue('Mặt bằng tầng 1')
    await userEvent.clear(name)
    await userEvent.type(name, 'Tầng 1')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.renameDrawing).toHaveBeenCalledWith('dr-1', 'Tầng 1'))
    expect(reload).toHaveBeenCalled()
  })

  it('shows the server\'s refusal of a name and stays open', async () => {
    api.renameDrawing.mockRejectedValue(new Error(GT_MSG.drawingNameDuplicate('Tầng 1')))
    renderCard()
    await userEvent.click(within(rows()[0]).getByRole('button', { name: 'Đổi tên bản vẽ' }))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog()).findByText(GT_MSG.drawingNameDuplicate('Tầng 1'))).toBeInTheDocument()
  })

  it('deletes a drawing after a confirmation that says what goes with it', async () => {
    renderCard()
    await userEvent.click(within(rows()[0]).getByRole('button', { name: 'Xoá bản vẽ' }))
    expect(dialog()).toHaveTextContent('Xoá bản vẽ Mặt bằng tầng 1?')
    expect(dialog()).toHaveTextContent('Xoá mọi zone của bản vẽ')
    expect(dialog()).toHaveTextContent('Hạng mục đang gắn bản vẽ này trở thành chưa có bản vẽ')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Xoá bản vẽ' }))
    await waitFor(() => expect(api.deleteDrawing).toHaveBeenCalledWith('dr-1'))
    expect(await screen.findByText('Đã xoá bản vẽ Mặt bằng tầng 1')).toBeInTheDocument()
    expect(reload).toHaveBeenCalled()
  })

  it('shows the server\'s refusal to delete a drawing with progress', async () => {
    api.deleteDrawing.mockRejectedValue(new Error(GT_MSG.drawingHasProgress(['S1', 'S2'])))
    renderCard()
    await userEvent.click(within(rows()[0]).getByRole('button', { name: 'Xoá bản vẽ' }))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Xoá bản vẽ' }))
    expect(await screen.findByText(GT_MSG.drawingHasProgress(['S1', 'S2']))).toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('DrawingsCard: «Thêm bản vẽ» (PDF/PNG/JPG)', () => {
  it('renders the chosen PDF page and adds the drawing, named after the file by default', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bản vẽ' }))
    expect(dialog()).toHaveTextContent('Thêm bản vẽ')
    const file = new File(['%PDF'], 'BB1-A02.pdf', { type: 'application/pdf' })
    await userEvent.upload(fileInput(), file)
    await waitFor(() => expect(within(dialog()).getByRole('textbox', { name: 'Tên bản vẽ' })).toHaveValue('BB1-A02'))
    await chooseOption('Trang', 'Trang 2', dialog())
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.addDrawing).toHaveBeenCalledTimes(1))
    expect(api.drawingFileToPng).toHaveBeenCalledWith(file, 2)
    expect(api.addDrawing).toHaveBeenCalledWith(
      DAILY_RP.pkg.id, 'BB1-A02', { blob: expect.any(Blob), width: 2000, height: 1000 }, { name: 'BB1-A02.pdf', page: 2 },
    )
    expect(await screen.findByText('Đã thêm bản vẽ BB1-A02')).toBeInTheDocument()
    expect(reload).toHaveBeenCalled()
  })

  it('keeps a name typed while the PDF is still being read', async () => {
    let read = () => {}
    api.pdfPageCount.mockReturnValue(new Promise<number>((r) => { read = () => r(2) }))
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bản vẽ' }))
    await userEvent.upload(fileInput(), new File(['%PDF'], 'BB1-A02.pdf', { type: 'application/pdf' }))
    await waitFor(() => expect(api.pdfPageCount).toHaveBeenCalled())
    const name = within(dialog()).getByRole('textbox', { name: 'Tên bản vẽ' })
    await userEvent.type(name, 'Mặt trên')
    await act(async () => { read() })
    expect(await within(dialog()).findByText(/^Đang dùng: BB1-A02.pdf/)).toBeInTheDocument()
    expect(name).toHaveValue('Mặt trên')
  })

  it('takes an image as one page', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bản vẽ' }))
    const file = new File(['jpg'], 'anh.jpg', { type: 'image/jpeg' })
    await userEvent.upload(fileInput(), file)
    const name = within(dialog()).getByRole('textbox', { name: 'Tên bản vẽ' })
    await waitFor(() => expect(name).toHaveValue('anh'))
    await userEvent.clear(name)
    await userEvent.type(name, 'Ảnh mặt bằng')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.addDrawing).toHaveBeenCalledTimes(1))
    expect(api.addDrawing.mock.calls[0][1]).toBe('Ảnh mặt bằng')
    expect(api.addDrawing.mock.calls[0][3]).toEqual({ name: 'anh.jpg', page: null })
  })

  it('needs a name and a file before it saves', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bản vẽ' }))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    expect(within(dialog()).getByText(GT_MSG.drawingNameRequired)).toBeInTheDocument()
    expect(within(dialog()).getByText('Chọn tệp bản vẽ')).toBeInTheDocument()
    expect(api.addDrawing).not.toHaveBeenCalled()
  })

  it('says when the PDF cannot be rendered', async () => {
    api.drawingFileToPng.mockRejectedValue(new Error('Invalid PDF structure'))
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bản vẽ' }))
    await userEvent.upload(fileInput(), new File(['%PDF'], 'a.pdf', { type: 'application/pdf' }))
    await waitFor(() => expect(within(dialog()).getByRole('textbox', { name: 'Tên bản vẽ' })).toHaveValue('a'))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog()).findByText('Không đọc được file PDF này')).toBeInTheDocument()
    expect(api.addDrawing).not.toHaveBeenCalled()
  })

  it('refuses a PNG larger than the bucket takes, before anything is stored', async () => {
    api.drawingFileToPng.mockResolvedValue({ blob: { size: 25 * 1024 * 1024 + 1 } as Blob, width: 2000, height: 1000 })
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bản vẽ' }))
    await userEvent.upload(fileInput(), new File(['png'], 'lon.png', { type: 'image/png' }))
    await waitFor(() => expect(within(dialog()).getByRole('textbox', { name: 'Tên bản vẽ' })).toHaveValue('lon'))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog()).findByText('Ảnh bản vẽ vượt 25 MB, hãy chọn trang hoặc ảnh nhỏ hơn')).toBeInTheDocument()
    expect(api.addDrawing).not.toHaveBeenCalled()
  })

  it('takes a PNG of exactly 25 MiB', async () => {
    api.drawingFileToPng.mockResolvedValue({ blob: { size: 25 * 1024 * 1024 } as Blob, width: 2000, height: 1000 })
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bản vẽ' }))
    await userEvent.upload(fileInput(), new File(['png'], 'vua.png', { type: 'image/png' }))
    await waitFor(() => expect(within(dialog()).getByRole('textbox', { name: 'Tên bản vẽ' })).toHaveValue('vua'))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(api.addDrawing).toHaveBeenCalledTimes(1))
  })

  it('shows the server\'s refusal and stays open', async () => {
    api.addDrawing.mockRejectedValue(new Error(GT_MSG.drawingNameDuplicate('a')))
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bản vẽ' }))
    await userEvent.upload(fileInput(), new File(['png'], 'a.png', { type: 'image/png' }))
    await waitFor(() => expect(within(dialog()).getByRole('textbox', { name: 'Tên bản vẽ' })).toHaveValue('a'))
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
    expect(await within(dialog()).findByText(GT_MSG.drawingNameDuplicate('a'))).toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('DrawingsCard: «Sao chép bản vẽ từ màn Sàn» (GT-DRW-7)', () => {
  it('picks a deck with a drawing of the package\'s project and copies it with its cells', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Sao chép bản vẽ từ màn Sàn' }))
    expect(dialog()).toHaveTextContent('Sao chép bản vẽ từ màn Sàn')
    await waitFor(() => expect(api.listDecks).toHaveBeenCalledWith('pr-bb1'))
    expect(within(dialog()).getByText('Dự án BB1 (BB1)')).toBeInTheDocument()
    const sàn = await openDropdown('Sàn', dialog())
    const noDrawing = within(sàn).getByTitle('Main Deck (MD) · Sàn chưa có bản vẽ')
    expect(noDrawing.closest('.ant-select-item-option')).toHaveClass('ant-select-item-option-disabled')
    await userEvent.click(within(sàn).getByTitle('Sub Cellar Deck (SCD)'))
    expect(within(dialog()).getByRole('textbox', { name: 'Tên bản vẽ' })).toHaveValue('Sub Cellar Deck')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Sao chép' }))
    await waitFor(() => expect(api.copyDeckDrawing).toHaveBeenCalledWith(
      DAILY_RP.pkg.id, 'Sub Cellar Deck', { id: 'dk-1', imagePath: 'pr-bb1/dk-1.png' },
    ))
    expect(await screen.findByText('Đã sao chép bản vẽ và 12 zone')).toBeInTheDocument()
    expect(reload).toHaveBeenCalled()
  })

  it('reads the decks of another project when it is chosen', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Sao chép bản vẽ từ màn Sàn' }))
    await waitFor(() => expect(api.listDecks).toHaveBeenCalledWith('pr-bb1'))
    await chooseOption('Dự án', 'Đại Hùng (DH)', dialog())
    await waitFor(() => expect(api.listDecks).toHaveBeenCalledWith('pr-dh'))
  })

  it('shows the server\'s refusal and stays open', async () => {
    api.copyDeckDrawing.mockRejectedValue(new Error(GT_MSG.deckNoDrawing))
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Sao chép bản vẽ từ màn Sàn' }))
    await chooseOption('Sàn', 'Sub Cellar Deck (SCD)', dialog())
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Sao chép' }))
    expect(await within(dialog()).findByText(GT_MSG.deckNoDrawing)).toBeInTheDocument()
  })
})

describe('DrawingsCard: read-only roles (AC-2)', () => {
  it.each(['gs', 'viewer', 'storekeeper', 'contractor'] as Role[])('%s sees the list and no write control', (r) => {
    role.value = r
    renderCard()
    expect(rows()).toHaveLength(1)
    expect(screen.queryAllByRole('button')).toEqual([])
    const headers = [...document.querySelectorAll('thead th')].map((th) => th.textContent)
    expect(headers).not.toContain('Thao tác')
  })
})
