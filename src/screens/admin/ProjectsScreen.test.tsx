import { screen, waitFor, within } from '@testing-library/react'
import dayjs from 'dayjs'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderApp } from '../../test/renderApp'
import { ProjectsScreen } from './ProjectsScreen'
import { expectLeft } from '../../test/alignment'
import { weightOf } from '../../test/typography'
import { type } from '../../theme'
import { consequenceItems, pageSubtitle } from '../../test/copy'

const latestProgressEvent = vi.hoisted(() => vi.fn())
vi.mock('../../lib/progressApi', () => ({
  latestProgressEvent: () => latestProgressEvent(),
}))

const listProjects = vi.hoisted(() => vi.fn())
const createProject = vi.hoisted(() => vi.fn())
const updateProject = vi.hoisted(() => vi.fn())
const deleteProject = vi.hoisted(() => vi.fn())
vi.mock('../../lib/projectsApi', () => ({
  listProjects: () => listProjects(),
  createProject: (i: unknown) => createProject(i),
  updateProject: (id: string, i: unknown) => updateProject(id, i),
  deleteProject: (id: string) => deleteProject(id),
}))

beforeEach(() => {
  listProjects.mockReset()
  createProject.mockReset()
  deleteProject.mockReset()
  deleteProject.mockResolvedValue({ drawingsRemoved: 4, drawingsTotal: 4 })
  latestProgressEvent.mockReset()
  latestProgressEvent.mockResolvedValue(null)
  // Two projects, and every counter deliberately distinct from every other
  // number on the screen: the header totals (8 decks, 1.531 bays, 38.380,95
  // m²) must not be assertable by accident against a table cell.
  listProjects.mockResolvedValue([
    {
      id: 'p1', name: 'BB1 - CPPTS', code: 'BB1',
      deckCount: 5, decksWithDrawing: 4, cellCount: 917,
      totalAreaM2: 19978.2, progress: 0.4846,
      active: true, manager: null, startDate: null, endDate: null,
    },
    {
      id: 'p2', name: 'Rạng Đông RD-2', code: 'RD2',
      deckCount: 3, decksWithDrawing: 3, cellCount: 614,
      totalAreaM2: 18402.75, progress: 0.712,
      active: true, manager: null, startDate: null, endDate: null,
    },
  ])
})

function UrlEcho() {
  const { pathname, search } = useLocation()
  return <div data-testid="url">{pathname + search}</div>
}

/**
 * Wrapped in a router because opening a project IS navigation now: the row
 * hands its own id to the decks screen through the query string.
 */
function renderScreen() {
  return renderApp(
    <MemoryRouter initialEntries={['/admin/projects']}>
      <UrlEcho />
      <Routes>
        <Route path="/admin/projects" element={<ProjectsScreen />} />
        <Route path="/admin/decks" element={<div>màn sàn</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('ProjectsScreen row navigation', () => {
  it('opens the clicked project\'s decks, naming the project in the URL', async () => {
    renderScreen()
    await userEvent.click(await screen.findByText('Rạng Đông RD-2'))
    expect(screen.getByTestId('url')).toHaveTextContent('/admin/decks?project=p2')
  })

  it('does not navigate when the row\'s edit button is pressed', async () => {
    // The button sits inside the row. Without stopping the bubble, editing a
    // project would open its decks behind the modal -- and closing the modal
    // would leave the admin on a screen they never asked for.
    renderScreen()
    await screen.findByText('BB1 - CPPTS')
    await userEvent.click(screen.getAllByRole('button', { name: 'Sửa' })[0])
    expect(screen.getByTestId('url')).toHaveTextContent('/admin/projects')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

describe('ProjectsScreen header counters', () => {
  it('totals area, decks and bays across every project', async () => {
    renderScreen()
    expect(await screen.findByText('38.380,95')).toBeInTheDocument()
    expect(screen.getByText('8')).toBeInTheDocument()
    expect(screen.getByText('1.531')).toBeInTheDocument()
  })

  it('has no subtitle and no caption that repeats its label (CPY-01)', async () => {
    // The counts the subtitle carried are the stat cards' own figures.
    renderScreen()
    expect(await screen.findByText('38.380,95')).toBeInTheDocument()
    expect(pageSubtitle()).toBeNull()
    expect(screen.queryByText(/tiến độ theo công việc/)).not.toBeInTheDocument()
    expect(screen.queryByText('trên toàn bộ bản vẽ')).not.toBeInTheDocument()
  })

  it('says how many decks still have no drawing attached', async () => {
    // A deck with no drawing has no bays to tap, so this is the number that
    // says how much of the project is actually recordable today.
    renderScreen()
    expect(await screen.findByText('7 sàn đã có bản vẽ')).toBeInTheDocument()
  })

  it('shows the newest stage change with who made it and where', async () => {
    latestProgressEvent.mockResolvedValue({
      at: new Date('2026-08-28T09:42:00').toISOString(),
      cellCode: 'R7C11',
      toStageName: 'Coat 3',
      byName: 'Lê Trung Hiếu',
      byUsername: 'gs.hieu',
    })
    renderScreen()
    // The date first on the caption line, then who, where and what (AD1 revised).
    expect(await screen.findByText(`${dayjs('2026-08-28T09:42:00').format('DD/MM/YYYY')} · gs.hieu · R7C11 → Coat 3`)).toBeInTheDocument()
  })

  it('names the bay with its layout on a deck of several layouts, the code alone on one (R8-SAN)', async () => {
    const at = new Date('2026-08-28T09:42:00').toISOString()
    const event = { at, cellCode: 'R7C11', toStageName: 'Coat 3', byName: null, byUsername: 'gs.hieu', layoutName: 'Tầng 2' }
    latestProgressEvent.mockResolvedValue({ ...event, multiLayout: true })
    const { unmount } = renderScreen()
    const day = dayjs(at).format('DD/MM/YYYY')
    expect(await screen.findByText(`${day} · gs.hieu · Tầng 2 · R7C11 → Coat 3`)).toBeInTheDocument()
    unmount()

    latestProgressEvent.mockResolvedValue({ ...event, multiLayout: false })
    renderScreen()
    expect(await screen.findByText(`${day} · gs.hieu · R7C11 → Coat 3`)).toBeInTheDocument()
  })

  it('names the not-started case rather than printing an empty arrow', async () => {
    latestProgressEvent.mockResolvedValue({
      at: new Date('2026-08-28T09:42:00').toISOString(),
      cellCode: 'R7C11',
      toStageName: null,
      byName: null,
      byUsername: 'gs.hieu',
    })
    renderScreen()
    expect(await screen.findByText(`${dayjs('2026-08-28T09:42:00').format('DD/MM/YYYY')} · gs.hieu · R7C11 → Chưa bắt đầu`)).toBeInTheDocument()
  })

  it('shows the event\'s time as the value, at the numbers\' size, and its date first on the line beneath (AD1 revised)', async () => {
    latestProgressEvent.mockResolvedValue({
      at: dayjs().hour(7).minute(5).second(0).toISOString(),
      cellCode: 'R1C1', toStageName: 'Coat 2', byName: null, byUsername: 'gs.tuan',
    })
    const { unmount } = renderScreen()
    expect(await screen.findByText('07:05')).toHaveStyle({ fontSize: '32px', fontWeight: '700', whiteSpace: 'nowrap' })
    expect(screen.getByText(`${dayjs().format('DD/MM/YYYY')} · gs.tuan · R1C1 → Coat 2`)).toBeInTheDocument()
    unmount()

    // Not today: the value is still the time, and the caption starts with its date.
    const older = dayjs().subtract(21, 'day').hour(7).minute(5).second(0)
    latestProgressEvent.mockResolvedValue({
      at: older.toISOString(),
      cellCode: 'R1C1', toStageName: 'Coat 2', byName: null, byUsername: 'gs.tuan',
    })
    renderScreen()
    expect(await screen.findByText('07:05')).toHaveStyle({ fontSize: '32px' })
    const caption = screen.getByText(`${older.format('DD/MM/YYYY')} · gs.tuan · R1C1 → Coat 2`)
    expect(caption).toHaveStyle({ whiteSpace: 'nowrap', textOverflow: 'ellipsis' })
    expect(caption).toHaveAttribute('title', caption.textContent)
    // Every value in the row at one size.
    for (const card of screen.getAllByTestId('stat-card')) {
      expect(card.children[1]).toHaveStyle({ fontSize: '32px' })
    }
  })

  it('says so plainly when nobody has recorded anything yet', async () => {
    renderScreen()
    expect(await screen.findByText('Chưa có ghi nhận nào')).toBeInTheDocument()
  })

  it('still renders the projects when the event read fails', async () => {
    // The counters are a nicety; the project list is the screen. A failed
    // audit read must not blank the table the admin came for.
    latestProgressEvent.mockRejectedValue(new Error('permission denied for table cell_events'))
    renderScreen()
    expect(await screen.findByText('BB1 - CPPTS')).toBeInTheDocument()
  })
})

describe('ProjectsScreen', () => {
  it('lists projects with their rollups', async () => {
    renderScreen()
    expect(await screen.findByText('BB1 - CPPTS')).toBeInTheDocument()
    expect(screen.getByText('5')).toBeInTheDocument()
    expect(screen.getByText('19.978,20')).toBeInTheDocument()
    expect(screen.getByText('48,46%')).toBeInTheDocument()
  })

  it('creates a project and refreshes', async () => {
    createProject.mockResolvedValue('p2')
    renderScreen()
    await screen.findByText('BB1 - CPPTS')

    await userEvent.click(screen.getByRole('button', { name: 'Tạo dự án' }))
    await userEvent.type(screen.getByLabelText('Tên dự án'), 'Lạc Đà Vàng')
    await userEvent.type(screen.getByLabelText('Mã dự án'), 'LDV')
    await userEvent.click(screen.getByRole('button', { name: 'Tạo' }))

    await waitFor(() =>
      expect(createProject).toHaveBeenCalledWith({ name: 'Lạc Đà Vàng', code: 'LDV' }),
    )
    expect(listProjects).toHaveBeenCalledTimes(2)
    // The list re-sorts on refresh, so a new row does not reliably appear where
    // the admin was looking. The toast is what confirms the write landed.
    expect(await screen.findByText('Đã tạo dự án')).toBeInTheDocument()
  })

  it('surfaces a create failure without closing the form', async () => {
    createProject.mockRejectedValue(new Error('duplicate key value violates unique constraint'))
    renderScreen()
    await screen.findByText('BB1 - CPPTS')

    await userEvent.click(screen.getByRole('button', { name: 'Tạo dự án' }))
    await userEvent.type(screen.getByLabelText('Tên dự án'), 'X')
    await userEvent.type(screen.getByLabelText('Mã dự án'), 'BB1')
    await userEvent.click(screen.getByRole('button', { name: 'Tạo' }))

    expect(await screen.findByText(/duplicate key/)).toBeInTheDocument()
    expect(screen.getByLabelText('Tên dự án')).toHaveValue('X')
    expect(screen.getByLabelText('Mã dự án')).toHaveValue('BB1')
  })

  it('edits a project through the same form', async () => {
    renderScreen()
    await screen.findByText('BB1 - CPPTS')
    // First row, explicitly: with two projects an unscoped query would pick
    // whichever button the DOM order happened to yield.
    await userEvent.click(screen.getAllByRole('button', { name: 'Sửa' })[0])
    expect(screen.getByLabelText('Tên dự án')).toHaveValue('BB1 - CPPTS')
    expect(screen.getByRole('button', { name: 'Lưu' })).toBeInTheDocument()
  })

  it('empties the form when the dialog is dismissed, however it was dismissed', async () => {
    // A dialog that reopens holding the last attempt is how a project ends up
    // created under the name of the one before it. antd keeps the Form store
    // alive across destroyOnHidden when the instance is held outside, so this
    // does not come for free.
    renderScreen()
    await screen.findByText('BB1 - CPPTS')

    await userEvent.click(screen.getByRole('button', { name: 'Tạo dự án' }))
    await userEvent.type(screen.getByLabelText('Tên dự án'), 'Bỏ dở giữa chừng')
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))

    await userEvent.click(screen.getByRole('button', { name: 'Tạo dự án' }))
    expect(await screen.findByLabelText('Tên dự án')).toHaveValue('')
  })

  it('does not carry an edited project\'s values into the next dialog', async () => {
    renderScreen()
    await screen.findByText('BB1 - CPPTS')
    await userEvent.click(screen.getAllByRole('button', { name: 'Sửa' })[0])
    expect(await screen.findByLabelText('Tên dự án')).toHaveValue('BB1 - CPPTS')

    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    await userEvent.click(screen.getByRole('button', { name: 'Tạo dự án' }))
    expect(await screen.findByLabelText('Tên dự án')).toHaveValue('')
  })

  it('surfaces a list failure', async () => {
    listProjects.mockRejectedValue(new Error('permission denied for table projects'))
    renderScreen()
    expect(await screen.findByText(/permission denied/)).toBeInTheDocument()
  })
})

describe('ProjectsScreen — deleting a project', () => {
  it('deletes a project only once its exact name has been typed, without navigating', async () => {
    // The button sits inside a row that navigates, like the edit button. And
    // a project takes every deck, membership and history with it, so the name
    // is typed, not clicked past.
    renderScreen()
    await screen.findByText('BB1 - CPPTS')
    await userEvent.click(screen.getAllByRole('button', { name: 'Xóa dự án' })[0])
    expect(screen.getByTestId('url')).toHaveTextContent('/admin/projects')

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Xóa dự án BB1 - CPPTS?')).toBeInTheDocument()
    // Present tense, one sentence (RUL-01).
    expect(within(dialog).getByText('Mất vĩnh viễn theo dự án:')).toBeInTheDocument()
    expect(consequenceItems(dialog)).toEqual(['Không khôi phục được', 'GS đang mở dự án này trên máy tính bảng không ghi được nữa cho tới khi tải lại'])
    expect(within(dialog).getByText('5 sàn')).toBeInTheDocument()
    expect(within(dialog).getByText('Phân quyền GS vào dự án')).toBeInTheDocument()
    const ok = within(dialog).getByRole('button', { name: /Xóa dự án/ })
    expect(ok).toBeDisabled()

    await userEvent.type(within(dialog).getByLabelText('Gõ đúng tên để xác nhận'), 'BB1 - CPPTS')
    await userEvent.click(ok)

    await waitFor(() => expect(deleteProject).toHaveBeenCalledWith('p1'))
    expect(await screen.findByText('Đã xóa dự án BB1 - CPPTS')).toBeInTheDocument()
    await waitFor(() => expect(listProjects).toHaveBeenCalledTimes(2))
  })

  it('says so when some drawings could not be cleaned up', async () => {
    deleteProject.mockResolvedValue({ drawingsRemoved: 1, drawingsTotal: 4 })
    renderScreen()
    await screen.findByText('BB1 - CPPTS')
    await userEvent.click(screen.getAllByRole('button', { name: 'Xóa dự án' })[0])
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Gõ đúng tên để xác nhận'), 'BB1 - CPPTS')
    await userEvent.click(within(dialog).getByRole('button', { name: /Xóa dự án/ }))

    expect(await screen.findByText('Đã xóa, nhưng chưa dọn được file bản vẽ trên kho lưu trữ'))
      .toBeInTheDocument()
  })
})

describe('ProjectsScreen — Ngưng projects (VT-PRJ-2, PRJ-3)', () => {
  it('marks a Ngưng project with a Ngưng pill beside its name, and an active one with nothing', async () => {
    listProjects.mockResolvedValue([
      {
        id: 'p1', name: 'BB1 - CPPTS', code: 'BB1', deckCount: 5, decksWithDrawing: 4, cellCount: 917,
        totalAreaM2: 19978.2, progress: 0.4846, active: true, manager: null, startDate: null, endDate: null,
      },
      {
        id: 'p3', name: 'FEM1', code: 'FEM1', deckCount: 0, decksWithDrawing: 0, cellCount: 0,
        totalAreaM2: 0, progress: 0, active: false, manager: null, startDate: null, endDate: null,
      },
    ])
    renderScreen()
    const inactive = (await screen.findByText('FEM1')).closest('td') as HTMLElement
    expect(within(inactive).getByText('Ngưng')).toBeInTheDocument()
    expect(inactive).toHaveTextContent(/^FEM1 \(FEM1\)Ngưng$/)
    const active = screen.getByText('BB1 - CPPTS').closest('td') as HTMLElement
    expect(active).toHaveTextContent(/^BB1 - CPPTS \(BB1\)$/)
    // Read-only here: the status is edited in Vật tư > Dự án.
    await userEvent.click(screen.getAllByRole('button', { name: 'Sửa' })[1])
    const dialog = await screen.findByRole('dialog', { name: 'Sửa dự án' })
    expect(within(dialog).queryByText('Ngưng')).toBeNull()
  })

  it('shows the Vật tư message when the delete is refused, and keeps the dialog', async () => {
    deleteProject.mockRejectedValue(new Error(
      'Dự án đã có dữ liệu vật tư nên không xoá được. Hãy chuyển sang Ngưng ở mục Vật tư > Dự án.',
    ))
    renderScreen()
    await screen.findByText('BB1 - CPPTS')
    await userEvent.click(screen.getAllByRole('button', { name: 'Xóa dự án' })[0])
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Gõ đúng tên để xác nhận'), 'BB1 - CPPTS')
    await userEvent.click(within(dialog).getByRole('button', { name: /Xóa dự án/ }))

    expect(await screen.findByText(
      'Dự án đã có dữ liệu vật tư nên không xoá được. Hãy chuyển sang Ngưng ở mục Vật tư > Dự án.',
    )).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(listProjects).toHaveBeenCalledTimes(1)
  })
})

describe('ProjectsScreen — type scale (TYP-02)', () => {
  it('reads "Name (CODE)" on one line in body type, as the deck list does (RLP-01, review M8)', async () => {
    renderScreen()
    const name = await screen.findByText('BB1 - CPPTS')
    expect(weightOf(name)).toBe(400)
    const cell = name.closest('td') as HTMLElement
    expect(cell).toHaveTextContent(/^BB1 - CPPTS \(BB1\)$/)
    // One line: no caption under the name.
    expect(within(cell).queryByText('BB1')).toBeNull()
    expect(name.parentElement).toHaveStyle({ fontSize: `${type.body.fontSize}px` })
  })
})

describe('ProjectsScreen — progress as a number (PRG-01)', () => {
  it('prints the project progress as a centred percentage, with no bar in the cell', async () => {
    renderScreen()
    const name = await screen.findByText('BB1 - CPPTS')
    const row = name.closest('tr') as HTMLElement
    expect(row.querySelector('[data-testid="progress-fill"]')).toBeNull()
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent)
    const cell = row.querySelectorAll('td')[headers.indexOf('Tiến độ')]
    expect(cell).toHaveTextContent(/^\d{1,3},\d{2}%$/)
    expect(cell).toHaveStyle({ textAlign: 'center' })
  })
})

describe('ProjectsScreen — alignment (UI-03)', () => {
  it('keeps the project name left and centres the figures and actions, header included', async () => {
    renderScreen()
    const name = await screen.findByText('BB1 - CPPTS')
    const th = (label: string) => screen.getByRole('columnheader', { name: label })
    expectLeft(th('Tên dự án'))
    expectLeft(name.closest('td'))
    for (const label of ['Số sàn', 'Tổng diện tích (m²)', 'Tiến độ', 'Thao tác']) {
      expect(th(label)).toHaveStyle({ textAlign: 'center' })
    }
    const row = name.closest('tr') as HTMLElement
    expect(within(row).getByText('5').closest('td')).toHaveStyle({ textAlign: 'center' })
  })
})
