import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, type ReactNode } from 'react'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderApp } from '../../test/renderApp'
import { keyFactTexts, pageSubtitle } from '../../test/copy'
import { chooseOption, optionTitles } from '../../test/select'
import type { DeckLayout } from '../../domain/types'
import { DeckDetailScreen } from './DeckDetailScreen'

const getDeck = vi.hoisted(() => vi.fn())
const listDecks = vi.hoisted(() => vi.fn())
const createDeck = vi.hoisted(() => vi.fn())
const updateDeckIdentity = vi.hoisted(() => vi.fn())
const listWorkLayoutWeights = vi.hoisted(() => vi.fn())

vi.mock('../../lib/decksApi', () => ({
  getDeck: (id: string) => getDeck(id),
  listDecks: (p: string) => listDecks(p),
  createDeck: (i: unknown) => createDeck(i),
  updateDeckIdentity: (a: string, b: string, c: string) => updateDeckIdentity(a, b, c),
  listWorkLayoutWeights: (p: string) => listWorkLayoutWeights(p),
}))
// The drawing tools are their own screen with their own tests; here all that
// matters is whether they are on the page and which deck and layout they were
// handed -- and the layout chooser the screen puts in their header.
/** Mounts of the stubbed editor and progress panel: a write elsewhere must not remount the editor. */
const mounts = vi.hoisted(() => ({ editor: 0, progress: 0, stages: 0 }))
vi.mock('./DeckEditor', () => ({
  DeckEditor: ({ deck, layout, editable, quantityLabel, unit, layoutSelect, onDirtyChange, imageVersion }: {
    deck: { code: string }; layout: { id: string }; editable?: boolean; quantityLabel?: string; unit?: string | null
    layoutSelect?: ReactNode; onDirtyChange?: (dirty: boolean) => void; imageVersion?: number
  }) => {
    useEffect(() => { mounts.editor += 1 }, [])
    return (
      <div>
        <div>{`editor ${deck.code} ${layout.id} ${editable ? 'sửa' : 'xem'} ${quantityLabel ?? '?'}/${unit === null ? 'none' : unit ?? '?'}`}</div>
        <button onClick={() => onDirtyChange?.(true)}>sửa ô</button>
        <span>{`ảnh v${imageVersion ?? 0}`}</span>
        {layoutSelect}
      </div>
    )
  },
}))
// The layout list and the weights have their own test files (layouts/*).
/** What a guarded layout write ran (`confirmDrop`'s `then`). */
const layoutWrites = vi.hoisted(() => vi.fn())
vi.mock('./layouts/LayoutListCard', () => ({
  LayoutListCard: ({ deck, editable, onDraw, onChanged, confirmDrop, onImageChanged }: {
    deck: { layouts?: { name: string }[] }; editable: boolean; onDraw: (id: string) => void; onChanged: () => void
    confirmDrop?: (id: string, then: () => void) => void; onImageChanged?: () => void
  }) => (
    <div>
      <span>{`layouts ${(deck.layouts ?? []).map((l) => l.name).join(',')} ${editable ? 'sửa' : 'xem'}`}</span>
      <button onClick={() => onDraw('L2')}>vẽ L2</button>
      <button onClick={onChanged}>đổi bản vẽ</button>
      <button onClick={() => { onImageChanged?.(); onChanged() }}>tải ảnh</button>
      <button onClick={() => confirmDrop?.('L1', () => layoutWrites('L1'))}>chia lại L1</button>
      <button onClick={() => confirmDrop?.('L2', () => layoutWrites('L2'))}>chia lại L2</button>
    </div>
  ),
}))
vi.mock('./layouts/WeightsCard', () => ({
  WeightsCard: ({ workId, deckId, editable, onSaved }: { workId: string; deckId: string; editable: boolean; onSaved: () => void }) => (
    <div>
      <span>{`weights ${workId} ${deckId} ${editable ? 'sửa' : 'xem'}`}</span>
      <button onClick={onSaved}>{`lưu tỷ trọng ${workId}`}</button>
    </div>
  ),
}))
// Stubbed for the same reason DeckEditor is: this file is about the deck's own
// form, and the panel has its own test file. Left real it would pull decksApi's
// stage exports through a mock that does not carry them.
/** Per «sửa bước» pressed: that panel's save landing, however late. */
const stageSaves = vi.hoisted(() => [] as (() => void)[])
vi.mock('./StageConfigPanel', () => ({
  StageConfigPanel: ({ workId, layoutId, editable, workSelect, drawing, onDirtyChange }: {
    workId: string; layoutId: string; editable?: boolean; workSelect?: ReactNode; onDirtyChange?: (dirty: boolean) => void
    drawing?: { name: string; select: ReactNode; others: { id: string; name: string }[] }
  }) => {
    useEffect(() => { mounts.stages += 1 }, [])
    return (
      <div data-testid={`stage-panel-${workId}`}>
        <span>{`stages ${workId} ${layoutId} ${editable ? 'sửa' : 'xem'}`}</span>
        <button onClick={() => { stageSaves.push(() => onDirtyChange?.(false)); onDirtyChange?.(true) }}>sửa bước</button>
        {workSelect}
        {drawing?.select}
        {drawing && <span>{`chép từ ${drawing.others.map((l) => l.name).join(',')}`}</span>}
      </div>
    )
  },
}))
// The works the deck is part of, which A3.2 chooses between since 0024.
const listDeckWorks = vi.hoisted(() => vi.fn())
const listDeckCells = vi.hoisted(() => vi.fn())
vi.mock('../../lib/gsApi', () => ({
  listDeckWorks: (id: string) => listDeckWorks(id),
  listDeckCells: (id: string) => listDeckCells(id),
}))
const WORK1 = {
  id: 'w1', projectId: 'p1', seq: 1, name: 'Sơn', kind: 'bays' as const, weight: 0.6, counts: true, manualProgress: 0, quantityLabel: 'Diện tích', unit: 'm²',
}
const WORK2 = { ...WORK1, id: 'w2', seq: 2, name: 'Tháo giáo', weight: 0.4 }
// Stubbed like the other two, and for one more reason: left real it calls
// loadDeckWorks against the live client, so every test in this file paid a
// network round trip for a panel none of them are about. The stub reports a
// fixed percentage upward, which is the contract this screen depends on.
// The deck's history is read here now and handed to the two panels below.
const listDeckEvents = vi.hoisted(() => vi.fn())
vi.mock('../../lib/progressApi', () => ({
  listDeckEvents: (id: string) => listDeckEvents(id),
}))
vi.mock('./EffortHistoryPanel', () => ({
  EffortHistoryPanel: ({ events }: { events: unknown[] | null }) => (
    <div>giờ công {events === null ? 'đang tải' : `${events.length} lần`}</div>
  ),
}))
vi.mock('./DeckForecastPanel', () => ({
  DeckForecastPanel: ({ deckId }: { deckId: string }) => <div>dự báo {deckId}</div>,
}))
vi.mock('./DeckProgressPanel', () => ({
  DeckProgressPanel: ({
    deckId,
    onProgress,
  }: {
    deckId: string
    onProgress?: (p: number | null) => void
  }) => {
    useEffect(() => onProgress?.(0.4438), [onProgress])
    useEffect(() => { mounts.progress += 1 }, [])
    return <div>progress {deckId}</div>
  },
}))

const layout = (id: string, seq: number, over: Partial<DeckLayout> = {}): DeckLayout => ({
  id, deckId: 'd1', seq, name: `Bản vẽ ${seq}`,
  imagePath: null, imageW: null, imageH: null, drawingName: null, drawingPage: null,
  totalQty: 0, qtyMode: 'area', gsEdit: false, gsCeilingQty: null,
  ...over,
})
const TOP = layout('L1', 1, { name: 'Mặt trên', totalQty: 1000, imagePath: 'p1/d1.png', imageW: 2000, imageH: 1414 })
const BOTTOM = layout('L2', 2, { name: 'Mặt dưới', totalQty: 234.5 })
/** A migrated deck: one layout holding the old drawing and total (R8-SAN-11). */
const DECK = {
  id: 'd1', projectId: 'p1', seq: 1, name: 'Main Deck', code: 'MD',
  imagePath: 'p1/d1.png', imageW: 2000, imageH: 1414,
  drawingName: 'ban-ve.pdf', drawingPage: null,
  totalAreaM2: 5258.5, areaSource: 'prorated' as const, cellCount: 24,
  layouts: [{ ...TOP, name: 'ban-ve.pdf', totalQty: 5258.5 }],
}

beforeEach(() => {
  stageSaves.length = 0
  listDeckEvents.mockReset()
  listDeckEvents.mockResolvedValue([{ id: 1 }, { id: 2 }])
  for (const m of [getDeck, listDecks, createDeck, updateDeckIdentity, listWorkLayoutWeights, listDeckCells]) {
    m.mockReset()
  }
  getDeck.mockResolvedValue(DECK)
  listDecks.mockResolvedValue([DECK])
  createDeck.mockResolvedValue('d9')
  updateDeckIdentity.mockResolvedValue(undefined)
  listWorkLayoutWeights.mockResolvedValue([])
  listDeckCells.mockResolvedValue([])
  listDeckWorks.mockReset()
  listDeckWorks.mockResolvedValue([{ work: WORK1, weight: 1, stages: [] }])
})

const renderAt = (path: string) =>
  renderApp(
    <MemoryRouter initialEntries={[path]}>
      <Link to="/decks/d2">sang d2</Link>
      <Routes>
        <Route path="/decks" element={<div>deck list</div>} />
        <Route path="/decks/:deckId" element={<DeckDetailScreen />} />
      </Routes>
    </MemoryRouter>,
  )

/** The facts beside the page title (HLT-01). */
const headerFacts = () => keyFactTexts(screen.getByRole('heading', { level: 1 }).parentElement as HTMLElement)
/** The card a heading titles. */
const cardOf = (title: string) => screen.getByRole('heading', { level: 2, name: title }).closest('section') as HTMLElement

describe('DeckDetailScreen', () => {
  it('opens the deck named in the URL, so a reload keeps it', async () => {
    renderAt('/decks/d1')

    // The name is the page heading and the code is the badge beside it --
    // two nodes, deliberately: the code is a stable identifier the admin reads
    // off a drawing, and it stays legible while a long deck name truncates.
    expect(await screen.findByRole('heading', { level: 1, name: 'Main Deck' })).toBeInTheDocument()
    // Twice: the badge beside the heading, which stays legible while a long
    // deck name truncates, and the identity card that lists it as a field.
    expect(screen.getAllByText('MD')).toHaveLength(2)
    expect(getDeck).toHaveBeenCalledWith('d1')
  })

  it('shows the deck read-only until the admin asks to edit', async () => {
    // Curating a deck is destructive work -- detection replaces every cell --
    // and the screen a link lands on should not be one keystroke away from it.
    renderAt('/decks/d1')
    await screen.findByRole('heading', { level: 1, name: 'Main Deck' })

    // Every panel is on screen in Xem -- the stage spec and the bay mesh are
    // what the deck's percentages are computed from, so reading them must not
    // require entering a mode that can overwrite them. What Xem withholds is
    // the writing: no file picker, and both panels told they are read-only.
    expect(screen.queryByLabelText('Tên sàn')).not.toBeInTheDocument()
    expect(screen.getByText(/^editor MD L1 xem/)).toBeInTheDocument()
    expect(await screen.findByText('stages w1 L1 xem')).toBeInTheDocument()

    // The Segmented's radio input carries pointer-events:none -- its visible
    // label is what a person clicks, so that is what the test clicks.
    await userEvent.click(screen.getByText('Sửa'))

    expect(await screen.findByLabelText('Tên sàn')).toBeInTheDocument()
    expect(screen.getByText(/^editor MD L1 sửa/)).toBeInTheDocument()
    expect(await screen.findByText('stages w1 L1 sửa')).toBeInTheDocument()
  })

  it('totals the deck as the sum of its drawings, and counts them (R8-SAN-3)', async () => {
    getDeck.mockResolvedValue({ ...DECK, totalAreaM2: 1, layouts: [TOP, BOTTOM] })
    renderAt('/decks/d1')
    const identity = await screen.findByTestId('deck-identity')
    // 1.000 (Mặt trên) + 234,5 (Mặt dưới), whatever the stored legacy figure.
    expect(within(identity).getByText('1.234,50')).toBeInTheDocument()
    expect(within(identity).getByText('Số bản vẽ').nextElementSibling).toHaveTextContent('2')
    expect(keyFactTexts(cardOf('Thông tin sàn'))).toEqual(['2 bản vẽ'])
  })

  it('reads the bays of a drawing the GS draws to total it, and of no other deck', async () => {
    listDeckCells.mockResolvedValue([
      { id: 'c1', code: 'A', x: 0, y: 0, w: 1, h: 1, areaM2: 80.25, layoutId: 'L2', stageId: null },
      { id: 'c2', code: 'B', x: 0, y: 0, w: 1, h: 1, areaM2: 20, layoutId: 'L2', stageId: null },
    ])
    getDeck.mockResolvedValue({ ...DECK, layouts: [TOP, { ...BOTTOM, gsEdit: true, gsCeilingQty: 500 }] })
    renderAt('/decks/d1')
    const identity = await screen.findByTestId('deck-identity')
    await waitFor(() => expect(within(identity).getByText('1.100,25')).toBeInTheDocument())
    expect(listDeckCells).toHaveBeenCalledWith('d1')
  })

  it('does not read the bays when no drawing is the GS\'s', async () => {
    getDeck.mockResolvedValue({ ...DECK, layouts: [TOP, BOTTOM] })
    renderAt('/decks/d1')
    await screen.findByTestId('deck-identity')
    expect(listDeckCells).not.toHaveBeenCalled()
  })

  it('lists the drawings, writable only in Sửa', async () => {
    getDeck.mockResolvedValue({ ...DECK, layouts: [TOP, BOTTOM] })
    renderAt('/decks/d1')
    expect(await screen.findByText('layouts Mặt trên,Mặt dưới xem')).toBeInTheDocument()
    await userEvent.click(screen.getByText('Sửa'))
    expect(await screen.findByText('layouts Mặt trên,Mặt dưới sửa')).toBeInTheDocument()
  })

  it('opens the first drawing in the cell editor, another from its chooser, and the one «Vẽ ô» names', async () => {
    getDeck.mockResolvedValue({ ...DECK, layouts: [TOP, BOTTOM] })
    renderAt('/decks/d1')
    expect(await screen.findByText(/^editor MD L1 xem/)).toBeInTheDocument()
    // A searchable select (FLT-07), in the editor card's header.
    await chooseOption('Bản vẽ · Phân ô', 'Mặt dưới')
    expect(await screen.findByText(/^editor MD L2 xem/)).toBeInTheDocument()
    await chooseOption('Bản vẽ · Phân ô', 'Mặt trên')
    expect(await screen.findByText(/^editor MD L1 xem/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'vẽ L2' }))
    expect(await screen.findByText(/^editor MD L2 xem/)).toBeInTheDocument()
  })

  it('offers no drawing chooser on a deck with one drawing', async () => {
    renderAt('/decks/d1')
    expect(await screen.findByText(/^editor MD L1 xem/)).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Bản vẽ · Phân ô' })).toBeNull()
  })

  it('re-reads the deck and its weights after a drawing changes', async () => {
    // A fresh row per read, as the API returns.
    getDeck.mockImplementation(async () => ({ ...DECK, layouts: [TOP, BOTTOM] }))
    renderAt('/decks/d1')
    await screen.findByText(/^layouts/)
    await waitFor(() => expect(listWorkLayoutWeights).toHaveBeenCalledWith('p1'))
    const [decks, weights] = [getDeck.mock.calls.length, listWorkLayoutWeights.mock.calls.length]
    await userEvent.click(screen.getByRole('button', { name: 'đổi bản vẽ' }))
    await waitFor(() => expect(getDeck.mock.calls.length).toBeGreaterThan(decks))
    await waitFor(() => expect(listWorkLayoutWeights.mock.calls.length).toBeGreaterThan(weights))
  })

  it('keeps the cell editor mounted when a drawing changes, and re-reads the panels under it', async () => {
    getDeck.mockImplementation(async () => ({ ...DECK, layouts: [TOP, BOTTOM] }))
    renderAt('/decks/d1')
    await screen.findByText(/^editor MD L1/)
    await waitFor(() => expect(mounts.progress).toBeGreaterThan(0))
    const [editor, progress, decks] = [mounts.editor, mounts.progress, getDeck.mock.calls.length]
    await userEvent.click(screen.getByRole('button', { name: 'đổi bản vẽ' }))
    await waitFor(() => expect(getDeck.mock.calls.length).toBeGreaterThan(decks))
    await waitFor(() => expect(mounts.progress).toBeGreaterThan(progress))
    expect(mounts.editor).toBe(editor)
    expect(screen.getByText(/^editor MD L1/)).toBeInTheDocument()
  })

  it('keeps exactly one progress and one forecast panel across repeated quiet reloads', async () => {
    // Both panels are re-keyed by the same reload counter; sharing one key
    // between siblings left stale copies of the panels on screen after a write.
    getDeck.mockImplementation(async () => ({ ...DECK, layouts: [TOP, BOTTOM] }))
    renderAt('/decks/d1')
    await screen.findByText(/^editor MD L1/)
    await waitFor(() => expect(screen.getAllByText('progress d1')).toHaveLength(1))
    for (let i = 0; i < 3; i += 1) {
      const decks = getDeck.mock.calls.length
      await userEvent.click(screen.getByRole('button', { name: 'đổi bản vẽ' }))
      await waitFor(() => expect(getDeck.mock.calls.length).toBeGreaterThan(decks))
    }
    await waitFor(() => expect(screen.getAllByText('progress d1')).toHaveLength(1))
    expect(screen.getAllByText('dự báo d1')).toHaveLength(1)
  })

  it('asks before dropping unsaved bays: another drawing, «Vẽ ô» or Xem', async () => {
    getDeck.mockResolvedValue({ ...DECK, layouts: [TOP, BOTTOM] })
    renderAt('/decks/d1')
    await screen.findByText(/^editor MD L1/)
    await userEvent.click(screen.getByRole('button', { name: 'sửa ô' }))

    await chooseOption('Bản vẽ · Phân ô', 'Mặt dưới')
    expect(await screen.findByText('Bỏ thay đổi chưa lưu?')).toBeInTheDocument()
    expect(screen.getByText(/^editor MD L1/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    expect(screen.getByText(/^editor MD L1/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'vẽ L2' }))
    expect(await screen.findByText('Bỏ thay đổi chưa lưu?')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ thay đổi' }))
    expect(await screen.findByText(/^editor MD L2/)).toBeInTheDocument()

    await userEvent.click(screen.getByText('Sửa'))
    await userEvent.click(screen.getByRole('button', { name: 'sửa ô' }))
    await userEvent.click(screen.getByText('Xem'))
    expect(await screen.findByText('Bỏ thay đổi chưa lưu?')).toBeInTheDocument()
  })

  it('asks before a layout write rewrites the bays open in the editor; Huỷ writes nothing', async () => {
    layoutWrites.mockReset()
    getDeck.mockResolvedValue({ ...DECK, layouts: [TOP, BOTTOM] })
    renderAt('/decks/d1')
    await screen.findByText(/^editor MD L1/)
    // Nothing unsaved: straight through.
    await userEvent.click(screen.getByRole('button', { name: 'chia lại L1' }))
    expect(layoutWrites).toHaveBeenCalledWith('L1')
    layoutWrites.mockReset()

    await userEvent.click(screen.getByRole('button', { name: 'sửa ô' }))
    // Another layout's write leaves the editor's bays alone: no question.
    await userEvent.click(screen.getByRole('button', { name: 'chia lại L2' }))
    expect(layoutWrites).toHaveBeenCalledWith('L2')
    layoutWrites.mockReset()

    await userEvent.click(screen.getByRole('button', { name: 'chia lại L1' }))
    expect(await screen.findByText('Bỏ thay đổi chưa lưu?')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    expect(layoutWrites).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'chia lại L1' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Bỏ thay đổi' }))
    expect(layoutWrites).toHaveBeenCalledWith('L1')
  })

  it('re-signs the editor\'s picture after an upload, never after a weight save (no blank flicker)', async () => {
    getDeck.mockImplementation(async () => ({ ...DECK, layouts: [TOP, BOTTOM] }))
    renderAt('/decks/d1')
    expect(await screen.findByText('ảnh v0')).toBeInTheDocument()
    const decks = getDeck.mock.calls.length
    await userEvent.click(await screen.findByRole('button', { name: 'lưu tỷ trọng w1' }))
    await waitFor(() => expect(getDeck.mock.calls.length).toBeGreaterThan(decks))
    expect(screen.getByText('ảnh v0')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'đổi bản vẽ' }))
    expect(screen.getByText('ảnh v0')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'tải ảnh' }))
    expect(await screen.findByText('ảnh v1')).toBeInTheDocument()
  })

  it('has no area field and no drawing picker in the deck form: both belong to a drawing now', async () => {
    renderAt('/decks/d1')
    await screen.findByRole('heading', { level: 1, name: 'Main Deck' })
    await userEvent.click(screen.getByText('Sửa'))
    await screen.findByLabelText('Tên sàn')
    expect(screen.queryByLabelText('Diện tích sàn (m²)')).toBeNull()
    expect(screen.queryByLabelText('Bản vẽ (PDF)')).toBeNull()
  })

  it('writes the name and the code, and nothing else', async () => {
    renderAt('/decks/d1')
    await screen.findByRole('heading', { level: 1, name: 'Main Deck' })
    await userEvent.click(screen.getByText('Sửa'))
    const name = await screen.findByLabelText('Tên sàn')
    await userEvent.clear(name)
    await userEvent.type(name, 'Cellar Deck')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu thông tin sàn' }))
    await waitFor(() => expect(updateDeckIdentity).toHaveBeenCalledWith('d1', 'Cellar Deck', 'MD'))
    // A rename goes straight through: nothing to confirm.
    expect(screen.queryByText('Lưu thay đổi cho sàn này?')).toBeNull()
  })


  it('says the deck was saved, because the form looks the same afterwards', async () => {
    renderAt('/decks/d1')
    await screen.findByRole('heading', { level: 1, name: 'Main Deck' })
    await userEvent.click(screen.getByText('Sửa'))
    const name = await screen.findByLabelText('Tên sàn')
    await userEvent.clear(name)
    await userEvent.type(name, 'Cellar Deck')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu thông tin sàn' }))

    await waitFor(() => expect(updateDeckIdentity).toHaveBeenCalled())
    expect(await screen.findByText('Đã lưu thông tin sàn')).toBeInTheDocument()
  })

  it('creates a deck from the form and goes to its own address', async () => {
    // No modal: creating a deck asks for the same four things editing one does,
    // and a dialog that asked for two of them left the other two to be found
    // somewhere else afterwards.
    renderAt('/decks/new?project=p1')

    await userEvent.type(await screen.findByLabelText('Tên sàn'), 'Cellar Deck')
    await userEvent.type(screen.getByLabelText('Mã sàn'), 'CD')
    await userEvent.click(screen.getByRole('button', { name: 'Tạo sàn' }))

    await waitFor(() => expect(createDeck).toHaveBeenCalledWith({
      projectId: 'p1', seq: 2, name: 'Cellar Deck', code: 'CD',
    }))
    // Straight to the deck it just made, replacing the create form in history
    // so Back does not offer to make it again.
    await waitFor(() => expect(getDeck).toHaveBeenCalledWith('d9'))
  })

  it('will not create a deck with no name or no code', async () => {
    // Both are how the deck is named everywhere else on the project -- the GS
    // sees the code, the report groups by it.
    renderAt('/decks/new?project=p1')

    expect(await screen.findByRole('button', { name: 'Tạo sàn' })).toBeDisabled()
    await userEvent.type(screen.getByLabelText('Tên sàn'), 'Cellar Deck')
    expect(screen.getByRole('button', { name: 'Tạo sàn' })).toBeDisabled()
    await userEvent.type(screen.getByLabelText('Mã sàn'), 'CD')
    expect(screen.getByRole('button', { name: 'Tạo sàn' })).not.toBeDisabled()
  })

  it('carries the deck percentage in the header, from the panel that already has it', async () => {
    // The alternative is loading every cell and stage of the deck a second
    // time for one number.
    renderAt('/decks/d1')
    expect(await screen.findByText('44,38%')).toBeInTheDocument()
  })

  it('discards unsaved edits when the admin switches back to Xem', async () => {
    // Switching modes is not saving. Leaving the typed value in place would
    // mean the next press of Sửa opens a form that disagrees with the deck.
    renderAt('/decks/d1')
    await screen.findByRole('heading', { level: 1, name: 'Main Deck' })
    await userEvent.click(screen.getByText('Sửa'))

    const nameField = await screen.findByLabelText('Tên sàn')
    await userEvent.clear(nameField)
    await userEvent.type(nameField, 'Nhập nhầm')

    await userEvent.click(screen.getByText('Xem'))
    await userEvent.click(screen.getByText('Sửa'))

    expect(await screen.findByLabelText('Tên sàn')).toHaveValue('Main Deck')
    expect(updateDeckIdentity).not.toHaveBeenCalled()
  })

  it('says so when the id in the URL names no deck', async () => {
    // A stale bookmark, or a deck someone else deleted. Reported rather than
    // left as an empty form the admin might type a whole deck into.
    getDeck.mockResolvedValue(null)
    renderAt('/decks/gone')

    expect(await screen.findByText('Không tìm thấy sàn này.')).toBeInTheDocument()
  })

  it('reports a failed load rather than showing an empty deck', async () => {
    getDeck.mockRejectedValue(new Error('JWT expired'))
    renderAt('/decks/d1')

    expect(await screen.findByText('JWT expired')).toBeInTheDocument()
  })
})

describe('DeckDetailScreen — công việc', () => {
  it('shows one work\'s coats with nothing to choose', async () => {
    renderAt('/decks/d1')
    expect(await screen.findByText('stages w1 L1 xem')).toBeInTheDocument()
    expect(screen.queryByRole('tab')).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Công việc · Các bước thi công' })).toBeNull()
  })

  it('puts each work\'s drawing weights beside its coats, only when the deck has several drawings (R8-SAN-2)', async () => {
    getDeck.mockResolvedValue({ ...DECK, layouts: [TOP, BOTTOM] })
    listDeckWorks.mockResolvedValue([{ work: WORK1, weight: 1, stages: [] }, { work: WORK2, weight: 1, stages: [] }])
    renderAt('/decks/d1')
    expect(await screen.findByText('weights w1 d1 xem')).toBeVisible()
    await chooseOption('Công việc · Các bước thi công', 'Tháo giáo')
    expect(await screen.findByText('weights w2 d1 xem')).toBeVisible()
    expect(screen.getByText('weights w1 d1 xem')).not.toBeVisible()
  })

  it('shows no weights for a deck with one drawing: it holds 100 %', async () => {
    renderAt('/decks/d1')
    await screen.findByText('stages w1 L1 xem')
    expect(screen.queryByText(/^weights/)).toBeNull()
  })

  it('chooses the work of the coat configuration from a searchable select when the deck is in several (FLT-07)', async () => {
    listDeckWorks.mockResolvedValue([{ work: WORK1, weight: 1, stages: [] }, { work: WORK2, weight: 1, stages: [] }])
    renderAt('/decks/d1')
    expect(await screen.findByText('stages w1 L1 xem')).toBeInTheDocument()
    // A select, not a row of tabs.
    expect(screen.queryByRole('tab')).toBeNull()
    // Named by its card, apart from the other cards' work selects, and inside
    // the card it switches (M7).
    expect(within(screen.getByTestId('stage-panel-w1')).getByRole('combobox', { name: 'Công việc · Các bước thi công' })).toBeInTheDocument()
    // Searchable, tones ignored (UI-02).
    await userEvent.type(screen.getByRole('combobox', { name: 'Công việc · Các bước thi công' }), 'thao')
    expect(await optionTitles('Công việc · Các bước thi công')).toEqual(['Tháo giáo'])
    await userEvent.keyboard('{Escape}')
    await chooseOption('Công việc · Các bước thi công', 'Tháo giáo')
    expect(await screen.findByText('stages w2 L1 xem')).toBeVisible()
    // One panel at a time, a fresh one per (work, drawing) (0065).
    expect(screen.queryByText('stages w1 L1 xem')).toBeNull()
    await chooseOption('Công việc · Các bước thi công', 'Sơn')
    expect(await screen.findByText('stages w1 L1 xem')).toBeVisible()
  })

  it('asks before the work select drops unsaved steps', async () => {
    listDeckWorks.mockResolvedValue([{ work: WORK1, weight: 1, stages: [] }, { work: WORK2, weight: 1, stages: [] }])
    renderAt('/decks/d1')
    await userEvent.click(await screen.findByRole('button', { name: 'sửa bước' }))
    await chooseOption('Công việc · Các bước thi công', 'Tháo giáo')
    expect(await screen.findByText('Bỏ thay đổi chưa lưu?')).toBeInTheDocument()
    // The work is what changes, so the work is what it names.
    expect(screen.getByText('Các bước vừa sửa của công việc «Sơn» chưa được lưu')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    expect(screen.getByText('stages w1 L1 xem')).toBeInTheDocument()

    await chooseOption('Công việc · Các bước thi công', 'Tháo giáo')
    await userEvent.click(await screen.findByRole('button', { name: 'Bỏ thay đổi' }))
    expect(await screen.findByText('stages w2 L1 xem')).toBeInTheDocument()
    // The new panel is clean, and so is the first one once it is back.
    await chooseOption('Công việc · Các bước thi công', 'Sơn')
    expect(await screen.findByText('stages w1 L1 xem')).toBeInTheDocument()
    await chooseOption('Công việc · Các bước thi công', 'Tháo giáo')
    expect(await screen.findByText('stages w2 L1 xem')).toBeInTheDocument()
  })

  it('edits one drawing\'s steps at a time, chosen beside the work (A3.2, 0065)', async () => {
    getDeck.mockResolvedValue({ ...DECK, layouts: [TOP, BOTTOM] })
    listDeckWorks.mockResolvedValue([{ work: WORK1, weight: 1, stages: [] }, { work: WORK2, weight: 1, stages: [] }])
    renderAt('/decks/d1')
    await screen.findByText('stages w1 L1 xem')
    const panel = screen.getByTestId('stage-panel-w1')
    expect(within(panel).getByRole('combobox', { name: 'Công việc · Các bước thi công' })).toBeInTheDocument()
    expect(within(panel).getByRole('combobox', { name: 'Bản vẽ · Các bước thi công' })).toBeInTheDocument()
    // What the panel may copy from: every drawing but its own.
    expect(within(panel).getByText('chép từ Mặt dưới')).toBeInTheDocument()

    await chooseOption('Bản vẽ · Các bước thi công', 'Mặt dưới')
    expect(await screen.findByText('stages w1 L2 xem')).toBeInTheDocument()
    expect(screen.getByText('chép từ Mặt trên')).toBeInTheDocument()
    // The drawing stays chosen when the work changes.
    await chooseOption('Công việc · Các bước thi công', 'Tháo giáo')
    expect(await screen.findByText('stages w2 L2 xem')).toBeInTheDocument()
  })

  it('asks before the drawing select drops unsaved steps', async () => {
    getDeck.mockResolvedValue({ ...DECK, layouts: [TOP, BOTTOM] })
    renderAt('/decks/d1')
    await screen.findByText('stages w1 L1 xem')
    await userEvent.click(screen.getByRole('button', { name: 'sửa bước' }))
    await chooseOption('Bản vẽ · Các bước thi công', 'Mặt dưới')
    expect(await screen.findByText('Các bước vừa sửa của bản vẽ «Mặt trên» chưa được lưu')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    expect(screen.getByText('stages w1 L1 xem')).toBeInTheDocument()

    await chooseOption('Bản vẽ · Các bước thi công', 'Mặt dưới')
    await userEvent.click(await screen.findByRole('button', { name: 'Bỏ thay đổi' }))
    expect(await screen.findByText('stages w1 L2 xem')).toBeInTheDocument()
  })

  describe('leaving with unsaved steps', () => {
    const STEPS = 'Các bước vừa sửa của bản vẽ «Mặt trên» chưa được lưu'
    const CELLS = 'Các ô vừa sửa của bản vẽ «Mặt trên» chưa được lưu'
    const inDialog = async (name: string) => userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name }))
    beforeEach(async () => {
      getDeck.mockResolvedValue({ ...DECK, layouts: [TOP, BOTTOM] })
      renderAt('/decks/d1')
      await screen.findByText('stages w1 L1 xem')
      await userEvent.click(screen.getByText('Sửa'))
      await screen.findByText('stages w1 L1 sửa')
    })

    it.each([['the back arrow', 'Quay lại'], ['the breadcrumb', 'Sàn']])('asks on %s', async (_n, name) => {
      await userEvent.click(screen.getByRole('button', { name: 'sửa bước' }))
      await userEvent.click(screen.getByRole('button', { name }))
      expect(await screen.findByText(STEPS)).toBeInTheDocument()
      await inDialog('Huỷ')
      expect(screen.queryByText('deck list')).toBeNull()
      await userEvent.click(screen.getByRole('button', { name }))
      await inDialog('Bỏ thay đổi')
      expect(await screen.findByText('deck list')).toBeInTheDocument()
    })

    it('asks on Huỷ and on Xem, then shows the saved steps in a fresh panel', async () => {
      const mounted = mounts.stages
      await userEvent.click(screen.getByRole('button', { name: 'sửa bước' }))
      await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
      expect(await screen.findByText(STEPS)).toBeInTheDocument()
      await inDialog('Huỷ')
      expect(screen.getByText('stages w1 L1 sửa')).toBeInTheDocument()
      expect(mounts.stages).toBe(mounted)
      await userEvent.click(screen.getByText('Xem'))
      await inDialog('Bỏ thay đổi')
      expect(await screen.findByText('stages w1 L1 xem')).toBeInTheDocument()
      expect(mounts.stages).toBe(mounted + 1)
    })

    it('names the bays too when both are unsaved, and asks once', async () => {
      await userEvent.click(screen.getByRole('button', { name: 'sửa bước' }))
      await userEvent.click(screen.getByRole('button', { name: 'sửa ô' }))
      await userEvent.click(screen.getByRole('button', { name: 'Quay lại' }))
      expect(await screen.findByText(STEPS)).toBeInTheDocument()
      expect(screen.getByText(CELLS)).toBeInTheDocument()
      await inDialog('Bỏ thay đổi')
      expect(await screen.findByText('deck list')).toBeInTheDocument()
    })

    it('leaves the steps alone when only the bays are dropped', async () => {
      const mounted = mounts.stages
      await userEvent.click(screen.getByRole('button', { name: 'sửa bước' }))
      await userEvent.click(screen.getByRole('button', { name: 'sửa ô' }))
      await userEvent.click(screen.getByRole('button', { name: 'vẽ L2' }))
      expect(await screen.findByText(CELLS)).toBeInTheDocument()
      expect(screen.queryByText(STEPS)).toBeNull()
      await inDialog('Bỏ thay đổi')
      expect(await screen.findByText(/^editor MD L2/)).toBeInTheDocument()
      expect(mounts.stages).toBe(mounted)
      await userEvent.click(screen.getByRole('button', { name: 'Quay lại' }))
      expect(await screen.findByText(STEPS)).toBeInTheDocument()
    })

    it.each([['steps', 'sửa bước'], ['bays', 'sửa ô']])('stays in Sửa when the deck\'s name is saved over unsaved %s', async (_n, edit) => {
      await userEvent.click(screen.getByRole('button', { name: edit }))
      await userEvent.click(screen.getByRole('button', { name: 'Lưu thông tin sàn' }))
      expect(await screen.findByText('Đã lưu thông tin sàn')).toBeInTheDocument()
      expect(screen.getByText('stages w1 L1 sửa')).toBeInTheDocument()
      expect(screen.getByText(/^editor MD L1/)).toBeInTheDocument()
    })

    it.each([['steps', 'sửa bước'], ['bays', 'sửa ô']])('stays in Sửa for %s changed while the name was being saved', async (_n, edit) => {
      let saved = () => {}
      updateDeckIdentity.mockReturnValue(new Promise<void>((r) => { saved = r }))
      await userEvent.click(screen.getByRole('button', { name: 'Lưu thông tin sàn' }))
      await userEvent.click(screen.getByRole('button', { name: edit }))
      await act(async () => { saved() })
      expect(await screen.findByText('Đã lưu thông tin sàn')).toBeInTheDocument()
      expect(screen.getByText('stages w1 L1 sửa')).toBeInTheDocument()
    })

    it('does not take a late save of another panel for this one\'s', async () => {
      await userEvent.click(screen.getByRole('button', { name: 'sửa bước' }))
      await chooseOption('Bản vẽ · Các bước thi công', 'Mặt dưới')
      await inDialog('Bỏ thay đổi')
      await screen.findByText('stages w1 L2 sửa')
      await userEvent.click(screen.getByRole('button', { name: 'sửa bước' }))
      act(() => { stageSaves[0]() })
      await userEvent.click(screen.getByRole('button', { name: 'Quay lại' }))
      expect(await screen.findByText('Các bước vừa sửa của bản vẽ «Mặt dưới» chưa được lưu')).toBeInTheDocument()
      // Its own save does clear it.
      await inDialog('Huỷ')
      act(() => { stageSaves[1]() })
      await userEvent.click(screen.getByRole('button', { name: 'Quay lại' }))
      expect(await screen.findByText('deck list')).toBeInTheDocument()
    })
  })

  it('has no drawing to choose on a deck with one', async () => {
    renderAt('/decks/d1')
    await screen.findByText('stages w1 L1 xem')
    expect(screen.queryByRole('combobox', { name: 'Bản vẽ · Các bước thi công' })).toBeNull()
    expect(screen.queryByText(/^chép từ/)).toBeNull()
  })

  it.each([['one work', [WORK1]], ['several works', [WORK1, WORK2]]])(
    'starts a fresh panel when the drawing holding unsaved steps is deleted (%s)', async (_n, ws) => {
      // The draft of a deleted drawing must never become the next drawing's.
      getDeck.mockResolvedValue({ ...DECK, layouts: [TOP, BOTTOM] })
      listDeckWorks.mockResolvedValue(ws.map((work) => ({ work, weight: 1, stages: [] })))
      renderAt('/decks/d1')
      await screen.findByText('stages w1 L1 xem')
      await userEvent.click(screen.getByRole('button', { name: 'sửa bước' }))
      const mounted = mounts.stages
      getDeck.mockResolvedValue({ ...DECK, layouts: [{ ...BOTTOM, seq: 1 }] })
      await userEvent.click(screen.getByRole('button', { name: 'đổi bản vẽ' }))
      expect(await screen.findByText('stages w1 L2 xem')).toBeInTheDocument()
      expect(mounts.stages).toBe(mounted + 1)
    },
  )

  it('keeps unsaved steps on their own drawing when the drawings are reordered', async () => {
    getDeck.mockResolvedValue({ ...DECK, layouts: [TOP, BOTTOM] })
    renderAt('/decks/d1')
    await screen.findByText('stages w1 L1 xem')
    await userEvent.click(screen.getByRole('button', { name: 'sửa bước' }))
    const mounted = mounts.stages
    getDeck.mockResolvedValue({ ...DECK, layouts: [{ ...BOTTOM, seq: 1 }, { ...TOP, seq: 2 }] })
    await userEvent.click(screen.getByRole('button', { name: 'đổi bản vẽ' }))
    await screen.findByText('layouts Mặt dưới,Mặt trên xem')
    expect(screen.getByText('stages w1 L1 xem')).toBeInTheDocument()
    expect(mounts.stages).toBe(mounted)
  })

  it('points at the Công việc screen when the deck is in no work', async () => {
    listDeckWorks.mockResolvedValue([])
    renderAt('/decks/d1')
    expect(await screen.findByText('Sàn này chưa thuộc công việc nào')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Công việc/ })).toHaveAttribute('href', expect.stringContaining('/admin/works?project=p1'))
    // The next step only; no summary that repeats the title beside it (CPY-01).
    expect(screen.getByText('Gán sàn vào một công việc trước, rồi quay lại đây cấu hình các bước thi công.')).toBeInTheDocument()
    expect(screen.queryByText('Sàn chưa thuộc công việc nào')).not.toBeInTheDocument()
  })

  it('labels the header figure as the deck\'s tổng hợp across works', async () => {
    renderAt('/decks/d1')
    await screen.findByRole('heading', { level: 1, name: 'Main Deck' })
    // The figure arrives one effect after the panel mounts, so wait for it.
    expect(await screen.findByText('44,38%')).toBeInTheDocument()
    // On the label's (?) rather than as a caption read on every visit (CPY-01).
    expect(screen.getByRole('img', { name: 'Tổng hợp các công việc' }).parentElement).toHaveTextContent(/^Tiến độ sàn$/)
    expect(screen.queryByText(/^tổng hợp các công việc$/)).not.toBeInTheDocument()
  })

  it('explains the area on its label, and has no rules footer left under A3.1 (CPY-01)', async () => {
    renderAt('/decks/d1')
    await screen.findByRole('heading', { level: 1, name: 'Main Deck' })
    const identity = screen.getByTestId('deck-identity')
    const tip = within(identity).getByRole('img', { name: 'Tổng khối lượng các bản vẽ của sàn' })
    expect(tip.parentElement).toHaveTextContent(/^Diện tích sàn \(m²\)$/)
    // IDN-R4 and IDN-R5 were rationale, and with both gone the footer goes.
    expect(screen.queryByRole('button', { name: /Quy tắc áp dụng/ })).not.toBeInTheDocument()
  })

  it('has no subtitle and no summary while a deck is being created (CPY-01, CPY-03)', async () => {
    renderAt('/decks/new?project=p1')
    expect(await screen.findByRole('heading', { level: 1, name: 'Sàn mới' })).toBeInTheDocument()
    expect(pageSubtitle()).toBeNull()
    expect(keyFactTexts()).toEqual([])
    expect(screen.queryByText(/Đặt tên, mã và diện tích trước/)).not.toBeInTheDocument()
    expect(screen.queryByText('Sàn chưa được tạo')).not.toBeInTheDocument()
  })

  it('reads the deck history once and hands it to both panels (Feedback Rv2, items 11 and 13)', async () => {
    renderAt('/decks/d1')
    expect(await screen.findByText('giờ công 2 lần')).toBeInTheDocument()
    expect(screen.getByText('dự báo d1')).toBeInTheDocument()
    expect(listDeckEvents).toHaveBeenCalledTimes(1)
    expect(listDeckEvents).toHaveBeenCalledWith('d1')
  })
})

describe('DeckDetailScreen: a name or code typed and not saved', () => {
  const TWO = { ...DECK, layouts: [TOP, BOTTOM] }
  const nameField = () => screen.getByLabelText('Tên sàn')
  const codeField = () => screen.getByLabelText('Mã sàn')
  const retype = async (field: HTMLElement, value: string) => {
    await userEvent.clear(field)
    await userEvent.type(field, value)
  }
  const saveName = () => userEvent.click(screen.getByRole('button', { name: 'Lưu thông tin sàn' }))
  /** The next read of the deck, answered by hand. */
  const holdRead = () => {
    const held = { answer: (_row: typeof DECK) => {}, fail: () => {} }
    getDeck.mockImplementationOnce(() => new Promise((resolve, reject) => {
      held.answer = resolve
      held.fail = () => reject(new Error('offline'))
    }))
    return held
  }
  beforeEach(async () => {
    getDeck.mockResolvedValue(TWO)
    renderAt('/decks/d1')
    await screen.findByText('stages w1 L1 xem')
    await userEvent.click(screen.getByText('Sửa'))
    await screen.findByText('weights w1 d1 sửa')
  })

  it.each(['đổi bản vẽ', 'lưu tỷ trọng w1'])('keeps what was typed when «%s» re-reads the deck, and refreshes the other field', async (write) => {
    await retype(nameField(), 'Upper Deck')
    // Another admin changed both meanwhile.
    getDeck.mockResolvedValue({ ...TWO, name: 'Deck A', code: 'DA' })
    await userEvent.click(screen.getByRole('button', { name: write }))
    await waitFor(() => expect(codeField()).toHaveValue('DA'))
    expect(nameField()).toHaveValue('Upper Deck')
    // The code is judged by itself too, against the values read last.
    await retype(codeField(), 'UD')
    getDeck.mockResolvedValue({ ...TWO, name: 'Deck B', code: 'DB' })
    await userEvent.click(screen.getByRole('button', { name: write }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Deck B' })).toBeInTheDocument()
    expect(nameField()).toHaveValue('Upper Deck')
    expect(codeField()).toHaveValue('UD')
    // Huỷ puts back the stored ones.
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    await userEvent.click(screen.getByText('Sửa'))
    expect(nameField()).toHaveValue('Deck B')
    expect(codeField()).toHaveValue('DB')
  })

  it('locks both fields while they are saved, then keeps what is typed before the re-read lands', async () => {
    await userEvent.click(screen.getByRole('button', { name: 'sửa bước' }))
    await retype(nameField(), ' Upper Deck')
    let saved = () => {}
    updateDeckIdentity.mockReturnValue(new Promise<void>((r) => { saved = r }))
    const read = holdRead()
    await saveName()
    for (const field of [nameField(), codeField()]) expect(field).toBeDisabled()
    await act(async () => { saved() })
    for (const field of [nameField(), codeField()]) expect(field).toBeEnabled()
    await userEvent.type(codeField(), '2')
    await act(async () => { read.answer({ ...TWO, name: 'Upper Deck' }) })
    // The name as the server stored it; the code still the admin's.
    expect(nameField()).toHaveValue('Upper Deck')
    expect(codeField()).toHaveValue('MD2')
  })

  it('puts back the saved name on Huỷ when the re-read after the save failed', async () => {
    await userEvent.click(screen.getByRole('button', { name: 'sửa ô' }))
    await retype(nameField(), 'Upper Deck')
    const read = holdRead()
    await saveName()
    await act(async () => { read.fail() })
    expect(await screen.findByText('offline')).toBeInTheDocument()
    await userEvent.type(nameField(), ' 2')
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }))
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Bỏ thay đổi' }))
    await userEvent.click(screen.getByText('Sửa'))
    expect(nameField()).toHaveValue('Upper Deck')
  })

  it.each(['before', 'after'])('does not bring the old name back from a read asked before the save and landing %s the next one', async (order) => {
    await userEvent.click(screen.getByRole('button', { name: 'sửa bước' }))
    const before = holdRead()
    await userEvent.click(screen.getByRole('button', { name: 'đổi bản vẽ' }))
    await retype(nameField(), 'Upper Deck')
    const next = holdRead()
    await saveName()
    await screen.findByText('Đã lưu thông tin sàn')
    if (order === 'before') {
      await act(async () => { before.answer(TWO) })
      expect(nameField()).toHaveValue('Upper Deck')
    }
    await act(async () => { next.answer({ ...TWO, name: 'Upper Deck' }) })
    if (order === 'after') await act(async () => { before.answer(TWO) })
    expect(screen.getByRole('heading', { level: 1, name: 'Upper Deck' })).toBeInTheDocument()
    expect(nameField()).toHaveValue('Upper Deck')
  })

  it('shows the stored name and code of another deck opened over them', async () => {
    await retype(nameField(), 'Upper Deck')
    await retype(codeField(), 'UD')
    getDeck.mockResolvedValue({ ...TWO, id: 'd2', name: 'Cellar Deck', code: 'CD' })
    await userEvent.click(screen.getByRole('link', { name: 'sang d2' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Cellar Deck' })).toBeInTheDocument()
    expect(nameField()).toHaveValue('Cellar Deck')
    expect(codeField()).toHaveValue('CD')
  })
})

describe('DeckDetailScreen: the quantity and unit of the deck\'s works (RV6-36)', () => {
  it('labels the header, the card, the form and the editor with the one work\'s quantity', async () => {
    listDeckWorks.mockResolvedValue([{ work: { ...WORK1, quantityLabel: 'Khối lượng', unit: 'tấn' }, weight: 1, stages: [] }])
    renderAt('/decks/d1')
    await screen.findByRole('heading', { level: 1, name: 'Main Deck' })
    await waitFor(() => expect(headerFacts()).toEqual(['24 ô', '5.258,50 tấn']))
    expect(screen.getByText('Khối lượng sàn (tấn)')).toBeInTheDocument()
    expect(screen.getByText('editor MD L1 xem Khối lượng/tấn')).toBeInTheDocument()
    await userEvent.click(screen.getByText('Sửa'))
    expect(await screen.findByLabelText('Tên sàn')).toBeInTheDocument()
    expect(screen.getByText('Khối lượng sàn (tấn)')).toBeInTheDocument()
    expect(screen.queryByText(/m²/)).toBeNull()
  })

  it('reads Số lượng with its first work\'s unit when the deck\'s works disagree, never a bare figure (AD4)', async () => {
    listDeckWorks.mockResolvedValue([
      { work: WORK1, weight: 1, stages: [] },
      { work: { ...WORK2, quantityLabel: 'Khối lượng', unit: 'tấn' }, weight: 1, stages: [] },
    ])
    renderAt('/decks/d1')
    await screen.findByRole('heading', { level: 1, name: 'Main Deck' })
    // Sơn (m², seq 1) and Tháo giáo (tấn, seq 2): the deck's figure names Sơn's unit.
    await waitFor(() => expect(screen.getByText('Số lượng sàn (m²)')).toBeInTheDocument())
    expect(headerFacts()).toEqual(['24 ô', '5.258,50 m²'])
    expect(screen.getByText('editor MD L1 xem Số lượng/m²')).toBeInTheDocument()
  })

  it('keeps Diện tích sàn (m²) for a deck in no work yet', async () => {
    listDeckWorks.mockResolvedValue([])
    renderAt('/decks/d1')
    await screen.findByRole('heading', { level: 1, name: 'Main Deck' })
    await waitFor(() => expect(screen.getByText('editor MD L1 xem Diện tích/m²')).toBeInTheDocument())
    expect(screen.getByText('Diện tích sàn (m²)')).toBeInTheDocument()
    expect(headerFacts()).toEqual(['24 ô', '5.258,50 m²'])
  })
})
