import { App as AntApp } from 'antd'
import type { ComponentProps } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DeckEditor } from './DeckEditor'
import { mergeErrorInVietnamese } from './meshErrors'
import { consequenceItems, keyFactTexts } from '../../test/copy'
import type { DeckLayout } from '../../domain/types'

const listLayoutCells = vi.hoisted(() => vi.fn())
const saveLayoutCells = vi.hoisted(() => vi.fn())
const zoneImpactOf = vi.hoisted(() => vi.fn())
const getDrawingUrl = vi.hoisted(() => vi.fn())
/**
 * The coats of the one work every fixture deck is in. Since 0024 DeckEditor
 * reads the deck's works (with their coats) and its per-work bay states, not a
 * stage list and a stage on each cell; the fixtures below still write a
 * `stageId` on each cell, and beforeEach turns that into the states the screen
 * actually reads, against this work.
 */
const stagesOfTheWork = vi.hoisted(() => vi.fn())
const listDeckWorks = vi.hoisted(() => vi.fn())
const listDeckStates = vi.hoisted(() => vi.fn())
const WORK = {
  id: 'w1', projectId: 'p1', seq: 1, name: 'Sơn', kind: 'bays' as const, weight: 1, counts: true,
  manualProgress: 0,
}
const detectBaysFromImage = vi.hoisted(() => vi.fn())

vi.mock('../../canvas/rgbFromImage', () => ({
  DETECT_RENDER_WIDTH: 3000,
  detectBaysFromImage: (url: string, region: unknown, options?: unknown) =>
    detectBaysFromImage(url, region, options),
}))
vi.mock('../../lib/decksApi', () => ({
  listLayoutCells: (l: string) => listLayoutCells(l),
  // All three arguments, on both sides. A forwarder that drops the third one
  // makes every assertion about inheritFrom vacuous -- it would read
  // `undefined` no matter what the screen passed -- and that already
  // invalidated an assertion in this file once.
  saveLayoutCells: (l: string, c: unknown, o?: unknown) => saveLayoutCells(l, c, o),
  zoneImpactOf: (d: string, ids: string[]) => zoneImpactOf(d, ids),
  getDrawingUrl: (p: string) => getDrawingUrl(p),
}))
vi.mock('../../lib/gsApi', () => ({
  listDeckWorks: (id: string) => listDeckWorks(id),
  listDeckStates: (id: string) => listDeckStates(id),
}))
// One button per cell so a test can select a SUBSET, which "Chọn tất cả"
// cannot: a merge of some-but-not-all cells is the only shape in which the
// survivor's identity can be got wrong.
/** What the canvas was last given for drawing, beyond what the buttons below reach. */
const canvas = vi.hoisted(() => ({
  onShapeDraw: undefined as undefined | ((points: [number, number][]) => boolean),
  snapEdges: undefined as undefined | boolean,
  onPointsPending: undefined as undefined | ((pending: boolean) => void),
}))
vi.mock('../../canvas/DrawingCanvas', () => ({
  DrawingCanvas: ({
    cells, selectedCodes, onCellClick, cellColors, onCellDraw, onSelectDraw, imageUrl, imageW, imageH,
    onShapeDraw, snapEdges, onPointsPending,
  }: {
    imageUrl: string; imageW: number; imageH: number
    cells: { code: string; x: number; w: number }[]
    selectedCodes: string[]
    onCellClick?: (code: string, additive: boolean) => void
    cellColors?: Record<string, string>
    onCellDraw?: (rect: { x: number; y: number; w: number; h: number }, snap: boolean) => void
    onShapeDraw?: (points: [number, number][]) => boolean
    snapEdges?: boolean
    onPointsPending?: (pending: boolean) => void
    onSelectDraw?: (rect: { x: number; y: number; w: number; h: number }) => void
  }) => {
    canvas.onShapeDraw = onShapeDraw
    canvas.snapEdges = snapEdges
    canvas.onPointsPending = onPointsPending
    return (
    <div data-testid="canvas">
      {/* The picture it was handed: the URL and the size. */}
      <div data-testid="image">{`${imageUrl} ${imageW}x${imageH}`}</div>
      {/* What is selected, which no button on this screen reports any more. */}
      <div data-testid="selection">{[...selectedCodes].sort().join(',')}</div>
      {/* Whether the canvas was put in draw-a-bay mode is observable only as
          these two, for the same reason the crop buttons exist. */}
      {onCellDraw && (
        <button onClick={() => onCellDraw({ x: 0.6, y: 0.6, w: 0.2, h: 0.2 }, snapEdges !== false)}>vẽ ô vào chỗ trống</button>
      )}
      {onCellDraw && (
        <button onClick={() => onCellDraw({ x: 0.05, y: 0.05, w: 0.2, h: 0.2 }, snapEdges !== false)}>vẽ ô đè lên ô cũ</button>
      )}
      {/* The Shift-band, which the canvas only offers while the shortcuts are on. */}
      {onSelectDraw && (
        <button onClick={() => onSelectDraw({ x: 0, y: 0, w: 0.3, h: 1 })}>quét chọn nửa trái</button>
      )}
      {/*
        Cell geometry, not just codes: a merge across an undrawn beam and a drop
        of one of the two cells leave the same COUNT behind, so only the
        surviving cell's own extent can tell them apart.
      */}
      <div data-testid="cell-geometry">
        {cells
          .map((c) => {
            const round = (v: number) => Math.round(v * 1e6) / 1e6
            return `${c.code}:${round(c.x)}+${round(c.w)}`
          })
          .join(' ')}
      </div>
      {cells.map((c) => c.code).join(',')}
      {cells.map((c) => (
        <button key={c.code} data-color={cellColors?.[c.code] ?? ''} onClick={() => onCellClick?.(c.code, true)}>
          chọn {c.code}
        </button>
      ))}
    </div>
    )
  },
}))
vi.mock('../../lib/pdfToPng', () => ({
  pdfPageCount: vi.fn(), renderPdfPage: vi.fn(), imageFileToPng: vi.fn(), PDF_RENDER_WIDTH: 2000,
}))

const deck = {
  id: 'd1', projectId: 'p1', seq: 1, name: 'Main Deck', code: 'MD',
  imagePath: 'p1/d1.png', imageW: 2000, imageH: 1600, drawingName: null, drawingPage: null,
  totalAreaM2: 5258.5, areaSource: 'prorated' as const, cellCount: 0,
}

/**
 * Matches a list item by its whole rendered text. The progress-loss items put
 * the cell code in a <strong>, which splits the text across elements and makes
 * the default string matcher (direct text nodes only) miss it -- while a
 * substring regex would match the mocked canvas's joined cell codes instead.
 * Comparing the item's full textContent pins the assertion on the warning list
 * and on the code/stage pairing together.
 */
/** A subject row of the mesh dialog (ConsequenceModal's items), by its label. */
const listItem = (text: string) => (_content: string, el: Element | null) =>
  el?.tagName === 'SPAN' && el.textContent === text && el.closest('.ant-modal') !== null


/**
 * Mounts the editor the way src/App.tsx does. Not optional: the screen reports
 * a failed or refused write through antd's message API, and App.useApp()
 * outside an <App> provider hands back a context whose `message` has no
 * methods at all -- so any test reaching a failure path without this dies on
 * "message.error is not a function" rather than on what it meant to assert.
 */
/**
 * The deck's one drawing (5.0.0): the editor works on ONE layout, so the
 * fixtures that predate layouts get the seeded layout of their deck -- its
 * image, and the deck's old total as the layout's admin total, split by area.
 */
const layoutOf = (
  d: { id: string; imagePath: string | null; imageW: number | null; imageH: number | null; totalAreaM2: number },
  over: Partial<DeckLayout> = {},
): DeckLayout => ({
  id: 'L1', deckId: d.id, seq: 1, name: 'Bản vẽ 1',
  imagePath: d.imagePath, imageW: d.imageW, imageH: d.imageH, drawingName: null, drawingPage: null,
  totalQty: d.totalAreaM2, qtyMode: 'area', gsEdit: false, gsCeilingQty: null,
  ...over,
})

const renderInApp = (
  deckProp: ComponentProps<typeof DeckEditor>['deck'],
  layoutOver: Partial<DeckLayout> = {},
  props: Partial<ComponentProps<typeof DeckEditor>> = {},
) =>
  render(
    <AntApp>
      {/*
        A field beside the editor, which is where one really is: the deck's own
        form sits above this on the same page, and whether the keys yield to it
        is a thing about this screen, not about that form.
      */}
      <input aria-label="ô nhập bên cạnh" />
      <DeckEditor deck={deckProp} layout={layoutOf(deckProp, layoutOver)} {...props} />
    </AntApp>,
  )

/**
 * Puts one full-deck bay on screen the way the admin gets cells now: drag a box
 * over the deck, then detect. Replaces the ONE_BAY_GUIDES + "Sinh lưới ô" idiom
 * these tests used before the guide workflow was removed. The bay covers the
 * whole region, so pro-rating hands it the entire declared deck area.
 */
const detectOneBay = async () => {
  detectBaysFromImage.mockResolvedValue([{ x: 0, y: 0, w: 1, h: 1 }])
  await userEvent.click(screen.getByRole('button', { name: 'Tự động dò ô từ bản vẽ' }))
}

/** What antd's message API has on screen, if anything. */
const toastText = () => document.querySelector('.ant-message')?.textContent ?? ''

/**
 * The buttons this screen used to carry are gone: selecting, deleting, merging
 * and saving are all keys now, and the keys only answer once the admin has
 * asked for them. These are the ways in, so a test says what the admin did
 * rather than which control they happened to reach for.
 */
const arm = async () => {
  // Waits on the button rather than on the canvas: a deck whose load failed has
  // no canvas, and refusing to save from that state is one of the things under
  // test here.
  const button = await screen.findByRole('button', { name: /Hiệu chỉnh ô|Thoát hiệu chỉnh ô/ })
  if (button.getAttribute('aria-label') === 'Hiệu chỉnh ô') await userEvent.click(button)
}
const press = (key: string, opts: Record<string, boolean> = {}) =>
  fireEvent.keyDown(window, { key, ...opts })
const selectAll = async () => {
  await arm()
  press('a', { metaKey: true })
}
const saveDeck = async () => {
  await arm()
  await userEvent.click(screen.getByRole('button', { name: 'Lưu hình học ô' }))
}

beforeEach(() => {
  for (const m of [
    listLayoutCells, saveLayoutCells, zoneImpactOf, getDrawingUrl, stagesOfTheWork,
    listDeckWorks, listDeckStates, detectBaysFromImage,
  ]) m.mockReset()
  getDrawingUrl.mockResolvedValue('blob:drawing')
  listLayoutCells.mockResolvedValue([])
  zoneImpactOf.mockResolvedValue([])
  stagesOfTheWork.mockResolvedValue([])
  listDeckWorks.mockImplementation(async (id: string) => [
    { work: WORK, weight: 1, stages: await stagesOfTheWork(id) },
  ])
  // The states the screen reads, derived from the `stageId` each fixture cell
  // carries -- one work, so every recorded stage is in it. Read off the very
  // listLayoutCells call the screen just made (the screen issues it first), so this
  // neither counts as another read nor consumes a once-value meant for it.
  listDeckStates.mockImplementation(async () => {
    const pending = listLayoutCells.mock.results.at(-1)?.value as
      Promise<{ id: string; stageId: string | null }[]> | undefined
    const cells = (await pending?.catch(() => [])) ?? []
    return {
      w1: Object.fromEntries(
        cells.filter((c) => c.stageId).map((c) => [c.id, { stageId: c.stageId, note: '' }]),
      ),
    }
  })
})

describe('DeckEditor', () => {

  it('passes each cell its recorded stage colour, and nothing for a cell with no stage', async () => {
    // DrawingCanvas's own fill/opacity logic for cellColors is covered at the
    // component level (DrawingCanvas.test.tsx, Task 7); what only this screen
    // can prove is that DeckEditor actually computes and forwards the map --
    // `cellColors` was previously never passed at all, so every cell rendered
    // plain regardless of recorded progress.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: 'coat1' },
      { id: 'c2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
    ])
    stagesOfTheWork.mockResolvedValue([
      { id: 'coat1', seq: 1, name: 'Coat 1', color: '#1677ff', weight: 0.2 },
    ])
    renderInApp(deck)
    await screen.findByTestId('canvas')

    expect(screen.getByRole('button', { name: 'chọn R1C1' })).toHaveAttribute('data-color', '#1677ff')
    expect(screen.getByRole('button', { name: 'chọn R1C2' })).toHaveAttribute('data-color', '')
  })







  it('warns when the cell areas diverge from the deck total beyond 5%', async () => {
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 100, stageId: null },
    ])
    renderInApp(deck)
    // 100 m² of cells against a 5258.5 m² deck is far beyond the threshold.
    // vi-VN throughout: a dot would read as a thousands separator here.
    // "thiếu" because the cells (100 m²) under-cover the declared 5258.5 m².
    expect(await screen.findByText(/thiếu 98,10%/)).toBeInTheDocument()
    // What a divergence usually means is on the title's (?) (CPY-01).
    expect(screen.getByRole('img', { name: /khi lệch quá 5,00%/ })).toBeInTheDocument()
  })

  it('warns on over-coverage too, naming it "vượt" -- not just under-coverage', async () => {
    // Regression guard: `diverges` must stay on the absolute-value helper
    // (divergesBeyondThreshold), not a signed `areaDivergence(...) >
    // THRESHOLD` comparison. Cells summing to 6000 m² against a declared
    // 5258.5 m² deck is over-coverage (a negative divergence), which a signed
    // `>` comparison against a positive threshold would silently pass as
    // "within tolerance" -- geometry.test.ts already proves the helper itself
    // is bidirectional; this pins that DeckEditor actually calls it instead
    // of re-deriving the comparison from the signed value.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 6000, stageId: null },
    ])
    renderInApp(deck)
    expect(await screen.findByText(/vượt 14,10%/)).toBeInTheDocument()
  })

  it('does not warn when the areas agree', async () => {
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 5258.5, stageId: null },
    ])
    renderInApp(deck)
    await screen.findByTestId('canvas')
    expect(screen.queryByText(/lệch/i)).toBeNull()
  })

  it('does not warn on a deck that has no cells yet', async () => {
    // An empty cell set diverges from any declared area by exactly 100%, so
    // without a guard every untouched deck greets the admin with a warning
    // about work they have not done yet -- and a banner that is always on is
    // a banner nobody reads.
    renderInApp(deck)
    await screen.findByTestId('canvas')
    expect(screen.queryByText(/lệch/i)).toBeNull()
  })




  it('saves a generated mesh that needed no delete and no merge', async () => {
    // The defect this covers: saveLayoutCells' predecessor was reachable only from a
    // delete or a merge, so a deck whose outline came out right first time
    // could never persist its cells at all -- while the separate
    // guides-and-area button happily wrote new offsets and a new area_source
    // next to the old areas. Both are one action now, so this also pins that
    // collapsing them did not lose the cell write.
    saveLayoutCells.mockResolvedValue(undefined)
    renderInApp({ ...deck, totalAreaM2: 232 })
    await screen.findByTestId('canvas')

    await detectOneBay()
    await saveDeck()

    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    // The layout's own save, never a deck-wide one (Review Focus 1).
    expect(saveLayoutCells).toHaveBeenCalledWith(
      'L1',
      [{ code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 232, qtyManual: false }],
      { inheritFrom: {} },
    )
  })



  it('sends the corners of a bay drawn free back with the set', async () => {
    const poly = [[0, 0], [0.5, 0], [0, 1]]
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'X1', x: 0, y: 0, w: 0.5, h: 1, poly, areaM2: 232 },
    ])
    saveLayoutCells.mockResolvedValue(undefined)
    renderInApp({ ...deck, totalAreaM2: 232 })
    await screen.findByTestId('canvas')
    await saveDeck()
    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    expect(saveLayoutCells.mock.calls[0][1]).toEqual([expect.objectContaining({ code: 'X1', poly })])
  })

  it('gates the mesh save behind the warning when it would drop a ticked cell', async () => {
    // A regenerated mesh reuses R1C1, R1C2, ... so its codes collide with
    // persisted cells -- and any persisted code the new mesh does NOT contain
    // is a cell about to be deleted, taking its recorded progress with it.
    // Saving the mesh without this gate would discard it silently.
    listLayoutCells.mockResolvedValue([
      { id: 'c9', code: 'R9C9', x: 0, y: 0, w: 1, h: 1, areaM2: 300, stageId: 'coat1' },
    ])
    stagesOfTheWork.mockResolvedValue([
      { id: 'coat1', seq: 1, name: 'Coat 1', color: '#1677ff', weight: 0.2 },
    ])
    renderInApp({ ...deck, totalAreaM2: 232 })
    await screen.findByTestId('canvas')

    await detectOneBay()
    await saveDeck()

    expect(await screen.findByText(listItem('R9C9 — Sơn · Coat 1'))).toBeInTheDocument()
    // The merge-only caveat is about a merge's missing honest carry rule; a
    // mesh save has no survivor at all, so it must not appear here.
    expect(screen.queryByText(/Ô sống sót giữ tiến độ/)).toBeNull()
    expect(saveLayoutCells).not.toHaveBeenCalled()

    // Confirming goes through, and the mesh -- not the old cell -- is what
    // gets written.
    saveLayoutCells.mockResolvedValue(undefined)
    await userEvent.click(screen.getByRole('button', { name: 'Vẫn lưu' }))
    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    expect(saveLayoutCells.mock.calls[0][1]).toEqual([
      { code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 232, qtyManual: false },
    ])
  })

  it('will not run two merges over one selection', async () => {
    // Merging awaits two round trips (listLayoutCells, zoneImpactOf) before it can
    // even open the confirmation dialog, and nothing stopped a second M landing
    // in that gap from starting a second pass over the same selection --
    // whichever one's proposal was written second is the one the admin
    // confirmed, and it need not be the one they read.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
      { id: 'c2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
    ])
    let resolveZoneImpact: (v: unknown[]) => void = () => {}
    zoneImpactOf.mockImplementation(
      () => new Promise((resolve) => { resolveZoneImpact = resolve }),
    )
    renderInApp(deck)
    await selectAll()

    press('m')
    // The initial load's listLayoutCells, plus the review's own re-read.
    await waitFor(() => expect(listLayoutCells).toHaveBeenCalledTimes(2))
    press('m')
    expect(listLayoutCells).toHaveBeenCalledTimes(2)

    resolveZoneImpact([])
    await waitFor(() => expect(screen.getByTestId('canvas')).toBeInTheDocument())
  })

  it('names the affected zones before deleting a cell', async () => {
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
      { id: 'c2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
    ])
    zoneImpactOf.mockResolvedValue([
      { zoneId: 'z1', zoneName: 'Zone 3', cellCodes: ['R1C1'] },
    ])
    renderInApp(deck)
    await screen.findByTestId('canvas')

    await selectAll()
    press('Delete')
    await saveDeck()

    // zone_cells cascades on cell_id, so deleting silently shrinks the zone.
    expect(await screen.findByText(/Zone 3/)).toBeInTheDocument()
    // There IS zone impact here, so the dialog may say so. The title no
    // longer names the operation (delete/merge/mesh) -- it only ever
    // distinguishes zone impact from everything else.
    expect(screen.getByText('Thao tác này ảnh hưởng đến zone')).toBeInTheDocument()
    expect(screen.getByText('Ô rời zone ra khỏi zone của nó')).toBeInTheDocument()
    expect(saveLayoutCells).not.toHaveBeenCalled()
  })

  it('confirms a destructive mesh edit in the consequence dialog: subjects, then one consequence each (I5)', async () => {
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: 'coat1' },
      { id: 'c2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
    ])
    stagesOfTheWork.mockResolvedValue([
      { id: 'coat1', seq: 1, name: 'Coat 1', color: '#1677ff', weight: 1 },
    ])
    zoneImpactOf.mockResolvedValue([{ zoneId: 'z1', zoneName: 'Zone 3', cellCodes: ['R1C1'] }])
    renderInApp(deck)
    await screen.findByTestId('canvas')

    await selectAll()
    press('Delete')
    await saveDeck()

    const dialog = (await screen.findByText('Thao tác này ảnh hưởng đến zone')).closest('.ant-modal') as HTMLElement
    expect(within(dialog).getByText('Thao tác phá huỷ')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /Vẫn lưu/ })).toHaveClass('ant-btn-dangerous')
    expect(within(dialog).getByText('Zone 3: R1C1')).toBeInTheDocument()
    expect(within(dialog).getByText('R1C1 — Sơn · Coat 1')).toBeInTheDocument()
    expect(consequenceItems(dialog)).toEqual([
      'Xoá cả 2 ô hiện có của bản vẽ',
      'Ô rời zone ra khỏi zone của nó',
      'Ô mất tiến độ bị xoá tiến độ đã ghi',
    ])
    // No prose paragraphs, no bullet list of its own (ConsequenceModal's contract).
    expect(dialog.querySelector('.ant-typography')).toBeNull()
  })

  it('says every bay goes when all are deleted, without naming the database (CPY-01)', async () => {
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 100, stageId: null },
    ])
    renderInApp(deck)
    await screen.findByTestId('canvas')
    await selectAll()
    press('Delete')
    await saveDeck()
    // One present-tense sentence, no advice after it (RUL-01).
    expect(await screen.findByText('Xoá cả 1 ô hiện có của bản vẽ')).toBeInTheDocument()
    expect(screen.queryByText(/sẽ|bạn/)).toBeNull()
    expect(screen.queryByText(/cơ sở dữ liệu/)).toBeNull()
  })

  it('applies the delete once the zone warning is confirmed', async () => {
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
      { id: 'c2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
    ])
    zoneImpactOf.mockResolvedValue([{ zoneId: 'z1', zoneName: 'Zone 3', cellCodes: ['R1C1'] }])
    saveLayoutCells.mockResolvedValue(undefined)
    renderInApp(deck)
    await screen.findByTestId('canvas')

    await selectAll()
    press('Delete')
    await saveDeck()
    await userEvent.click(await screen.findByRole('button', { name: 'Vẫn lưu' }))

    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    expect(saveLayoutCells.mock.calls[0][1]).toEqual([])
  })

  it('tells saveLayoutCells which sources a merged cell inherits zones from', async () => {
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
      { id: 'c2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
    ])
    saveLayoutCells.mockResolvedValue(undefined)
    renderInApp(deck)
    await screen.findByTestId('canvas')

    await selectAll()
    press('m')

    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    // Spec 8.3: without this the survivor silently drops out of both zones.
    expect(saveLayoutCells.mock.calls[0][2]).toEqual({ inheritFrom: { R1C1: ['R1C1', 'R1C2'] } })
  })

  it('names the cells whose recorded progress a merge would discard, and shows the survivor as reshaped rather than lost', async () => {
    // saveLayoutCells updates the SURVIVOR's row in place, so its stage survives; any
    // other merge source is deleted and its progress goes with it. There is no
    // honest carry rule -- taking the furthest-along stage over-reports the
    // merged bay, taking the least under-reports it -- so the admin has to be
    // told which ticks they are about to lose, by cell and by stage, and decide.
    //
    // BOTH sources carry a stage on purpose. With only one of them ticked, the
    // survivor clause in the progress-loss filter could be deleted outright and
    // this test would still pass, proving nothing about a mis-identified
    // survivor -- which is the failure mode that matters.
    //
    // R1C1 (Coat 1, 100 m²) and R1C2 (Coat 3, 100 m²) merge into R1C1 over
    // 200 m². R1C1's code survives (task-8-fix-3 R6), so it lands in the
    // RESHAPED section, not the progress-loss one: the deck would otherwise
    // silently claim Coat 1 complete across 200 m² when only 100 m² was ever
    // ticked, which is exactly the silent-inflation defect R5 exists to catch.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: 'coat1' },
      { id: 'c2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: 'coat3' },
    ])
    stagesOfTheWork.mockResolvedValue([
      { id: 'coat1', seq: 1, name: 'Coat 1', color: '#1677ff', weight: 0.15 },
      { id: 'coat3', seq: 3, name: 'Coat 3', color: '#52c41a', weight: 0.35 },
    ])
    // The layout total is the two bays' 200 m², so the merged bay's share is 200.
    renderInApp({ ...deck, totalAreaM2: 200 })
    await screen.findByTestId('canvas')

    await selectAll()
    press('m')

    // R1C1 is the top-left source, so mergeCells keeps its code and saveLayoutCells
    // keeps its row: it is the survivor and its Coat 1 is NOT lost -- but its
    // area moved from 100 to 200 m², so it must appear here, not below.
    expect(await screen.findByText(listItem('R1C2 — Sơn · Coat 3'))).toBeInTheDocument()
    expect(screen.queryByText(listItem('R1C1 — Sơn · Coat 1'))).toBeNull()
    // The survivor caveat this decision requires: kept in reshaped, both its
    // areas shown, vi-VN formatted.
    expect(screen.getByText(listItem('R1C1 — Sơn · Coat 1: 100,00 → 200,00 m²'))).toBeInTheDocument()
    // Each section owns its own sentence -- both must be present at once here,
    // since both lists are non-empty simultaneously. Folding them back under
    // one umbrella sentence (the round-2 defect) can show at most one of the
    // two, so this pair fails under that mutation.
    expect(screen.getByText('Ô mất tiến độ bị xoá tiến độ đã ghi')).toBeInTheDocument()
    expect(screen.getByText('Ô giữ tiến độ đổi diện tích cùng phần trăm hoàn thành')).toBeInTheDocument()
    // No sentence may claim, as an umbrella, that recorded progress is being
    // wiped -- R1C1 is listed below and keeps its progress; the round-2 lead
    // paragraph asserted the opposite about it.
    expect(screen.queryByText(/sẽ xoá tiến độ đã ghi/)).toBeNull()
    // The merge-only paragraph on why no carry rule is honest was design
    // rationale and is gone (CPY-01); the two lists above say what happens.
    expect(screen.queryByText(/Ô sống sót giữ tiến độ/)).toBeNull()
    expect(screen.queryByText(/Không có cách gộp nào/)).toBeNull()
    // Nor the filler lead-in above the sections.
    expect(screen.queryByText(/Kiểm tra các mục dưới đây/)).toBeNull()
    expect(saveLayoutCells).not.toHaveBeenCalled()

    // 'Vẫn gộp' -- EDIT_CONFIRM.merge -- is not exercised by any other test.
    saveLayoutCells.mockResolvedValue(undefined)
    await userEvent.click(screen.getByRole('button', { name: 'Vẫn gộp' }))
    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    expect(saveLayoutCells.mock.calls[0][1]).toEqual([
      { code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 200, qtyManual: false },
    ])
  })

  it('no longer claims the deck area goes down with the write, on any of the three paths', async () => {
    // C4 said `apply` wrote the deck area on every path through this dialog.
    // Since 5.0.0 it writes the bays of ONE layout and nothing else -- the
    // layout's total is set in its own dialog -- so the old disclosure would
    // now be false on all three EditKinds.
    const DISCLOSURE = /đường chia|diện tích sàn/
    const twoTickedCells = [
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: 'coat1' },
      { id: 'c2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: 'coat3' },
    ]
    const stages = [
      { id: 'coat1', seq: 1, name: 'Coat 1', color: '#1677ff', weight: 0.15 },
      { id: 'coat3', seq: 3, name: 'Coat 3', color: '#52c41a', weight: 0.85 },
    ]

    // delete: one ticked cell selected, so there is progress to lose and the
    // dialog opens.
    listLayoutCells.mockResolvedValue(twoTickedCells)
    stagesOfTheWork.mockResolvedValue(stages)
    let view = renderInApp(deck)
    await arm()
    await userEvent.click(screen.getByRole('button', { name: 'chọn R1C1' }))
    press('Delete')
    await saveDeck()
    await screen.findByRole('button', { name: 'Vẫn lưu' })
    expect(screen.queryByText(DISCLOSURE)).toBeNull()
    view.unmount()

    // merge: both cells, so the survivor keeps its row and the other's tick goes.
    view = renderInApp(deck)
    await screen.findByTestId('canvas')
    await selectAll()
    press('m')
    await screen.findByRole('button', { name: 'Vẫn gộp' })
    expect(screen.queryByText(DISCLOSURE)).toBeNull()
    view.unmount()

    // mesh: detection returns a single R1C1, so persisted R1C2 is dropped.
    view = renderInApp(deck)
    await screen.findByTestId('canvas')
    await detectOneBay()
    await saveDeck()
    await screen.findByRole('button', { name: 'Vẫn lưu' })
    expect(screen.queryByText(DISCLOSURE)).toBeNull()
  })

  it('does not show the merge-survivor caveat for a delete, even with progress at stake', async () => {
    // The caveat is specifically about a MERGE's missing honest carry rule --
    // a delete has no survivor at all, so showing it here would promise a
    // cell that was never part of the operation.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 100, stageId: 'coat1' },
    ])
    stagesOfTheWork.mockResolvedValue([
      { id: 'coat1', seq: 1, name: 'Coat 1', color: '#1677ff', weight: 0.2 },
    ])
    renderInApp(deck)
    await screen.findByTestId('canvas')

    await selectAll()
    press('Delete')
    await saveDeck()

    expect(await screen.findByText(listItem('R1C1 — Sơn · Coat 1'))).toBeInTheDocument()
    expect(screen.queryByText(/Ô sống sót giữ tiến độ/)).toBeNull()
    expect(saveLayoutCells).not.toHaveBeenCalled()
  })

  it('raises the dialog on its own for a reshape that carries a stage onto a very different extent', async () => {
    // The review's own example: same code, same stage, no vanished code and
    // no zone impact -- so before this round, reviewEdit's gate had nothing
    // to trip on and this applied with no confirmation at all, silently
    // moving 168 m² of "Coat 3 complete" onto ground nobody inspected.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 232, stageId: 'coat3' },
    ])
    stagesOfTheWork.mockResolvedValue([
      { id: 'coat3', seq: 3, name: 'Coat 3', color: '#52c41a', weight: 0.35 },
    ])
    renderInApp({ ...deck, totalAreaM2: 400 })
    await screen.findByTestId('canvas')

    await detectOneBay()
    await saveDeck()

    // The title collapses to one generic form once it is not a zone-impact
    // case (task-8-fix-3 R6) -- it no longer names the operation or the reason.
    expect(await screen.findByText('Xác nhận thay đổi lưới ô')).toBeInTheDocument()
    // vi-VN formatted, in the exact form the review specified.
    expect(screen.getByText(listItem('R1C1 — Sơn · Coat 3: 232,00 → 400,00 m²'))).toBeInTheDocument()
    expect(screen.getByText('Ô giữ tiến độ đổi diện tích cùng phần trăm hoàn thành')).toBeInTheDocument()
    // Neither of the other two sections applies here -- there is no zone
    // impact and nothing is actually being deleted -- so asserting either
    // would catch this dialog quietly reverting to an overstatement.
    expect(screen.queryByText(/Các ô này đang thuộc zone/)).toBeNull()
    expect(screen.queryByText('Ô mất tiến độ bị xoá tiến độ đã ghi')).toBeNull()
    expect(screen.queryByText(/sẽ xoá tiến độ đã ghi/)).toBeNull()
    expect(saveLayoutCells).not.toHaveBeenCalled()

    saveLayoutCells.mockResolvedValue(undefined)
    await userEvent.click(screen.getByRole('button', { name: 'Vẫn lưu' }))
    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    expect(saveLayoutCells.mock.calls[0][1]).toEqual([
      { code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 400, qtyManual: false },
    ])
  })

  it('discloses a ticked bay deleted and drawn again elsewhere under its code, at the same quantity', async () => {
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'X1', x: 0, y: 0.6, w: 0.2, h: 0.2, areaM2: 25, qtyManual: true, stageId: 'coat3' },
    ])
    stagesOfTheWork.mockResolvedValue([{ id: 'coat3', seq: 3, name: 'Coat 3', color: '#52c41a', weight: 0.35 }])
    renderInApp(deck, { qtyMode: 'manual' })
    await selectAll()
    press('Delete')
    press('i')
    await userEvent.click(screen.getByRole('button', { name: 'vẽ ô vào chỗ trống' }))
    await userEvent.click(screen.getByRole('button', { name: 'chọn X1' }))
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Khối lượng ô' }), '{Backspace}25{Enter}')
    await saveDeck()
    expect(await screen.findByText(listItem('X1 — Sơn · Coat 3: đổi chỗ hoặc đổi hình'))).toBeInTheDocument()
    expect(screen.getByText('Tiến độ đã ghi được tính cho chỗ mới của ô')).toBeInTheDocument()
    expect(screen.queryByText('Ô giữ tiến độ đổi diện tích cùng phần trăm hoàn thành')).toBeNull()
    expect(saveLayoutCells).not.toHaveBeenCalled()
  })

  it('does not raise the dialog for a reshape that stays within the divergence threshold', async () => {
    // 240 m² is within 5% of 232 m² (AREA_DIVERGENCE_THRESHOLD), so this
    // applies with no confirmation -- proving the threshold is guarded on the
    // low side too, not just raised unconditionally on any area change at all.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 232, stageId: 'coat3' },
    ])
    stagesOfTheWork.mockResolvedValue([
      { id: 'coat3', seq: 3, name: 'Coat 3', color: '#52c41a', weight: 0.35 },
    ])
    saveLayoutCells.mockResolvedValue(undefined)
    renderInApp({ ...deck, totalAreaM2: 240 })
    await screen.findByTestId('canvas')

    await detectOneBay()
    await saveDeck()

    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    expect(saveLayoutCells.mock.calls[0][1]).toEqual([
      { code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 240, qtyManual: false },
    ])
  })

  it('guards the reshape check\'s denominator: diverges against the OLD area, not the new one', async () => {
    // The re-review mutated the reshape check's argument order -- denominator
    // from the old area to the new -- and all 24 tests at the time still
    // passed. Both existing R5 cases use ratios too extreme for the choice to
    // matter (232->400 is 72.4% one way and 42.0% the other; 232->240 is
    // 3.45% and 3.33%). 200 -> 210,4 m² is chosen so the two denominators
    // straddle 5%: 5.20% against the old area (200, the shipped and correct
    // choice -- must raise the dialog) and 4.94% against the new area (210.4,
    // what the mutated argument order would compute -- must not raise). The
    // window is narrow by construction: for the two denominators to straddle
    // 5% the new area must fall between 1.0500 and 1.0526 times the old one;
    // 210,4 / 200 = 1.052 sits inside it.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 200, stageId: 'coat3' },
    ])
    stagesOfTheWork.mockResolvedValue([
      { id: 'coat3', seq: 3, name: 'Coat 3', color: '#52c41a', weight: 0.35 },
    ])
    renderInApp({ ...deck, totalAreaM2: 210.4 })
    await screen.findByTestId('canvas')

    await detectOneBay()
    await saveDeck()

    expect(await screen.findByText(listItem('R1C1 — Sơn · Coat 3: 200,00 → 210,40 m²'))).toBeInTheDocument()
    expect(saveLayoutCells).not.toHaveBeenCalled()
  })

  it('raises the dialog for a shrink past the threshold too, not only for growth', async () => {
    // Both R5 cases grow. By inspection shrinking is symmetric -- the
    // denominator is always p.areaM2 and divergesBeyondThreshold takes
    // Math.abs -- but that is reasoning, not a test, and a denominator-argument
    // bug of exactly the R7 kind tends to surface as growth-fires-but-shrink-
    // does-not rather than as something direction-symmetric.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 400, stageId: 'coat3' },
    ])
    stagesOfTheWork.mockResolvedValue([
      { id: 'coat3', seq: 3, name: 'Coat 3', color: '#52c41a', weight: 0.35 },
    ])
    renderInApp({ ...deck, totalAreaM2: 232 })
    await screen.findByTestId('canvas')

    await detectOneBay()
    await saveDeck()

    expect(await screen.findByText(listItem('R1C1 — Sơn · Coat 3: 400,00 → 232,00 m²'))).toBeInTheDocument()
    expect(saveLayoutCells).not.toHaveBeenCalled()
  })

  it('keeps the survivor out of the loss list when only some cells are merged', async () => {
    // A partial selection: the merged pair lands AFTER the untouched cell in
    // the new array, so anything that identifies the survivor by position
    // rather than by the merge result names the wrong cell -- and a
    // mis-identified survivor either warns about progress that is not lost or,
    // worse, stays quiet about progress that is.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.25, h: 1, areaM2: 50, stageId: 'coat1' },
      { id: 'c2', code: 'R1C2', x: 0.25, y: 0, w: 0.25, h: 1, areaM2: 50, stageId: 'coat3' },
      { id: 'c3', code: 'R1C3', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: 'coat2' },
    ])
    stagesOfTheWork.mockResolvedValue([
      { id: 'coat1', seq: 1, name: 'Coat 1', color: '#1677ff', weight: 0.15 },
      { id: 'coat2', seq: 2, name: 'Coat 2', color: '#faad14', weight: 0.2 },
      { id: 'coat3', seq: 3, name: 'Coat 3', color: '#52c41a', weight: 0.35 },
    ])
    renderInApp(deck)
    await screen.findByTestId('canvas')

        await arm()
await userEvent.click(screen.getByRole('button', { name: 'chọn R1C1' }))
    await userEvent.click(screen.getByRole('button', { name: 'chọn R1C2' }))
    press('m')

    expect(await screen.findByText(listItem('R1C2 — Sơn · Coat 3'))).toBeInTheDocument()
    expect(screen.queryByText(listItem('R1C1 — Sơn · Coat 1'))).toBeNull()
    // R1C3 was never selected, so its progress is not at risk at all.
    expect(screen.queryByText(listItem('R1C3 — Sơn · Coat 2'))).toBeNull()
  })

  it('does not claim zone impact when the only cost is recorded progress', async () => {
    // zoneImpactOf returns nothing here, so the dialog opens on progress loss
    // alone. Saying "these cells belong to a zone" then would be false, and a
    // disclosure dialog that overstates is one the admin learns to skim.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
      { id: 'c2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: 'coat3' },
    ])
    stagesOfTheWork.mockResolvedValue([
      { id: 'coat3', seq: 3, name: 'Coat 3', color: '#52c41a', weight: 0.35 },
    ])
    renderInApp(deck)
    await screen.findByTestId('canvas')

    await selectAll()
    press('m')

    expect(await screen.findByText('Xác nhận thay đổi lưới ô')).toBeInTheDocument()
    // The progress-loss section carries its own claim now; there is no
    // shared sentence left to assert "no zone impact" against.
    expect(screen.getByText('Ô mất tiến độ bị xoá tiến độ đã ghi')).toBeInTheDocument()
    expect(screen.queryByText(/Các ô này đang thuộc zone/)).toBeNull()
  })

  it('does not warn about progress when no source carries any', async () => {
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
      { id: 'c2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
    ])
    saveLayoutCells.mockResolvedValue(undefined)
    renderInApp(deck)
    await screen.findByTestId('canvas')

    await selectAll()
    press('m')

    // Nothing to lose, so the merge applies without an extra confirmation.
    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
  })

  it('refuses to merge a non-rectangular selection, in Vietnamese', async () => {
    // geometry.ts throws in English and stays that way. Selecting an L-shape is
    // routine, not an infrastructure failure, so the admin must not be shown
    // the domain's own wording.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 0.5, areaM2: 10, stageId: null },
      { id: 'c2', code: 'R2C2', x: 0.5, y: 0.5, w: 0.5, h: 0.5, areaM2: 10, stageId: null },
    ])
    renderInApp(deck)
    await screen.findByTestId('canvas')

    await selectAll()
    press('m')

    expect(await screen.findAllByText(/hình chữ nhật kín/)).not.toHaveLength(0)
    expect(screen.queryByText(/solid rectangle/i)).toBeNull()
    expect(saveLayoutCells).not.toHaveBeenCalled()
  })

  it('refuses to merge overlapping cells, in Vietnamese', async () => {
    // A second marker, so the translation cannot be a single hard-coded string
    // that happens to sit on the one path a test exercises.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.6, h: 1, areaM2: 120, stageId: null },
      { id: 'c2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
    ])
    renderInApp(deck)
    await screen.findByTestId('canvas')

    await selectAll()
    press('m')

    expect(await screen.findAllByText(/bị trùng nhau/)).not.toHaveLength(0)
    expect(screen.queryByText(/overlapping cells/i)).toBeNull()
  })



  it('keeps the divergence figures inline and the troubleshooting on the title\'s (?) (CPY-01)', async () => {
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 100, stageId: null },
    ])
    renderInApp({ ...deck, totalAreaM2: 200 })
    const title = await screen.findByText(/Tổng khối lượng các ô thiếu/)
    expect(within(title).getByRole('img', { name: 'Kiểm tra khoảng cách đường chia khi lệch quá 5,00%, trừ khi sàn có opening hoặc E-house không phải ô.' })).toBeInTheDocument()
    expect(screen.getByText(/^Các ô cộng lại 100,00.*, bản vẽ khai báo 200,00.*\.$/)).toBeInTheDocument()
  })

  it('names the next step in the toolbar only while drawing a bay; each button explains itself (CPY-01)', async () => {
    renderInApp(deck)
    await screen.findByTestId('canvas')
    // Idle: the clauses that belong to one button each are on that button.
    expect(screen.queryByText(/Bấm Hiệu chỉnh để/)).toBeNull()
    await userEvent.hover(screen.getByRole('button', { name: 'Tự động dò ô từ bản vẽ' }))
    expect(await screen.findByText('Tự động dò ô từ bản vẽ và thay toàn bộ ô đang có.')).toBeInTheDocument()
    await userEvent.hover(screen.getByRole('button', { name: 'Hiệu chỉnh ô' }))
    expect(await screen.findByText(/gộp \/ xoá \/ vẽ ô bằng phím tắt/)).toBeInTheDocument()
    // Editing: the shortcut table is right below, so no line repeats it.
    await arm()
    expect(screen.queryByText(/Dùng phím tắt bên dưới/)).toBeNull()
    // Drawing: the instruction, without the snapping behaviour.
    press('i')
    expect(await screen.findByText('Kéo một khung vào chỗ còn thiếu ô.')).toBeInTheDocument()
  })

  it('asks for the PDF in Vietnamese when the layout has no drawing (CPY-01)', async () => {
    renderInApp({ ...deck, imagePath: null, imageW: null, imageH: null })
    expect(await screen.findByText('Bản vẽ này chưa có ảnh. Tải bản vẽ (PDF) lên trước khi dò ô.')).toBeInTheDocument()
  })

  it('warns that a deck with no declared area reports 0% forever, and refuses to save', async () => {
    // Every ratio divides by the deck area, so a deck that declares none reports
    // 0% for ever -- and computeProjectProgress gives it weight 0, so it drags
    // nothing into the project rollup either. Silently, and permanently.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 0, stageId: null },
    ])
    renderInApp({ ...deck, totalAreaM2: 0 })

    expect(await screen.findByText('Tiến độ của bản vẽ là 0% cho tới khi nhập tổng khối lượng.')).toBeInTheDocument()

    await saveDeck()

    expect(await screen.findAllByText(/Không lưu được: bản vẽ chưa có tổng khối lượng/)).not.toHaveLength(0)
    expect(saveLayoutCells).not.toHaveBeenCalled()
  })

  it('discloses a cell that grows out of a zero area, where a relative test sees no change', async () => {
    // A2's second half, and the worst case the reshape disclosure has. A deck
    // meshed before its area was declared holds cells at 0 m²; a GS can tick
    // them anyway. The admin then declares the real area and re-meshes, and
    // every cell jumps from 0 to hundreds of m² with its stage intact -- an
    // infinite relative change, which any ratio test reads as no change at all,
    // so the section rendered empty in exactly the case it exists for.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 0, stageId: 'coat2' },
    ])
    stagesOfTheWork.mockResolvedValue([
      { id: 'coat2', seq: 2, name: 'Coat 2', color: '#faad14', weight: 0.2 },
    ])
    renderInApp({ ...deck, totalAreaM2: 232 })
    await screen.findByTestId('canvas')

    await detectOneBay()
    await saveDeck()

    expect(await screen.findByText(listItem('R1C1 — Sơn · Coat 2: 0,00 → 232,00 m²'))).toBeInTheDocument()
    expect(screen.getByText('Ô giữ tiến độ đổi diện tích cùng phần trăm hoàn thành')).toBeInTheDocument()
    expect(saveLayoutCells).not.toHaveBeenCalled()
  })

  it('does not claim the merge survivor leaves its zone', async () => {
    // A4. saveLayoutCells matches by code, so the survivor's code is in the new set:
    // its row is updated in place and it keeps its id and its zone_cells rows.
    // Passing it to zoneImpactOf made the gate announce "Zone 1: R1C1" and stop
    // the most common authoring operation there is behind a dialog about
    // something that does not happen -- and a disclosure dialog that cries wolf
    // is one the admin learns to skim.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
      { id: 'c2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
    ])
    // Zoned like the reviewer's probe: the survivor is in Zone 1 and the source
    // is in nothing. The mock answers by id, so asking about the survivor really
    // does come back with a zone -- excluding it has to be the caller's job.
    zoneImpactOf.mockImplementation((_deckId: string, ids: string[]) =>
      Promise.resolve(
        ids.includes('c1') ? [{ zoneId: 'z1', zoneName: 'Zone 1', cellCodes: ['R1C1'] }] : [],
      ),
    )
    saveLayoutCells.mockResolvedValue(undefined)
    renderInApp(deck)
    await screen.findByTestId('canvas')

    await selectAll()
    press('m')

    // Applied straight through: nothing is at stake, so there is nothing to say.
    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    expect(zoneImpactOf).toHaveBeenCalledWith('d1', ['c2'])
    expect(screen.queryByText('Thao tác này ảnh hưởng đến zone')).toBeNull()
    expect(screen.queryByText(/Zone 1/)).toBeNull()
  })

  it('confirms wiping every cell even when no progress and no zone is at stake', async () => {
    // A5. The gate only opened when some disclosure list was non-empty, so on a
    // deck with no progress and no zones "Chọn tất cả" then "Xoá ô đã chọn"
    // deleted every row immediately. Wiping a deck's geometry is categorically
    // different from editing it.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 2629.25, stageId: null },
      { id: 'c2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 2629.25, stageId: null },
    ])
    renderInApp(deck)
    await screen.findByTestId('canvas')

    await selectAll()
    press('Delete')
    await saveDeck()

    expect(await screen.findByText('Xoá toàn bộ lưới ô của bản vẽ')).toBeInTheDocument()
    // The count, so the admin can tell a two-cell mistake from the whole deck.
    expect(screen.getByText('Xoá cả 2 ô hiện có của bản vẽ')).toBeInTheDocument()
    expect(saveLayoutCells).not.toHaveBeenCalled()

    saveLayoutCells.mockResolvedValue(undefined)
    await userEvent.click(screen.getByRole('button', { name: 'Vẫn lưu' }))
    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    expect(saveLayoutCells.mock.calls[0][1]).toEqual([])
  })

  it('does not accuse a deck with no cells yet of losing any', async () => {
    // The other side of the wipe confirmation. Saving guides and an area before
    // the mesh exists is ordinary work, and there is nothing to destroy, so a
    // dialog announcing that zero cells will be removed would be pure noise --
    // and noise is what makes the real one skimmable.
    saveLayoutCells.mockResolvedValue(undefined)
    renderInApp(deck)
    await screen.findByTestId('canvas')

    await saveDeck()

    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(saveLayoutCells.mock.calls[0][1]).toEqual([])
  })

  it('refuses to save when the last load failed', async () => {
    // A5's other half. load() fetches with Promise.all, so one transient failure
    // -- likely enough on a site tether -- leaves `cells` at [] behind the error
    // Alert. Saving from there ran the mesh path with an empty set and wiped the
    // deck's whole geometry, with no dialog at all: `persisted` is read fresh
    // inside reviewEdit, so the disclosures were computed correctly and then
    // applied to a cell set that came from a failed read.
    listLayoutCells.mockRejectedValue(new Error('Failed to fetch'))
    renderInApp(deck)
    await screen.findByText('Failed to fetch')

    await saveDeck()

    expect(await screen.findAllByText(/lần tải dữ liệu gần nhất thất bại/)).not.toHaveLength(0)
    expect(saveLayoutCells).not.toHaveBeenCalled()
    // Refused before reading anything: only the failed load's call happened.
    expect(listLayoutCells).toHaveBeenCalledTimes(1)
  })


  it('re-reads the cells from the database when the sync fails', async () => {
    // A10. saveLayoutCells is three round trips with no transaction: the upsert widens
    // the survivor, then the delete fails. setCells(next) never runs, so the
    // screen kept showing the pre-merge mesh while the database held the widened
    // R1C1 AND R1C2, overlapping and double-counting. Re-reading does not close
    // the atomicity gap -- that needs an RPC -- but it stops the screen
    // disagreeing with the database, so the overlap shows up in the Σ and in the
    // divergence banner instead of hiding behind stale state.
    const before = [
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
      { id: 'c2', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 100, stageId: null },
    ]
    // Call 1 is the initial load, call 2 is reviewEdit's own snapshot, call 3 is
    // the re-read after the failure -- and it returns what half-applying the
    // merge actually leaves behind: a widened R1C1 with R1C2 still there.
    listLayoutCells
      .mockResolvedValueOnce(before)
      .mockResolvedValueOnce(before)
      .mockResolvedValue([
        { ...before[0], w: 1, areaM2: 200 },
        before[1],
      ])
    saveLayoutCells.mockRejectedValue(new Error('delete blocked'))
    renderInApp(deck)
    await screen.findByTestId('canvas')
    expect(screen.getByText('200,00')).toBeInTheDocument()

    await selectAll()
    press('m')

    expect(await screen.findAllByText('delete blocked')).not.toHaveLength(0)
    // 300 m², what the database holds: the widened survivor plus the source the
    // delete failed to remove. The stale screen said 200.
    await waitFor(() => expect(screen.getByText('300,00')).toBeInTheDocument())
    expect(screen.queryByText('200,00')).toBeNull()
    expect(listLayoutCells).toHaveBeenCalledTimes(3)
  })

  it('names both bays of an overlap the server refuses, and what to do about it', async () => {
    // Stored before 0066 checked: two bays on one ground. Merging one of them moves it, and the save is refused.
    listLayoutCells.mockResolvedValue([
      { id: 'a', code: 'R1C1', x: 0, y: 0, w: 0.25, h: 1, areaM2: 100, stageId: null },
      { id: 'b', code: 'R1C2', x: 0.25, y: 0, w: 0.25, h: 1, areaM2: 100, stageId: null },
    ])
    saveLayoutCells.mockRejectedValue(new Error('Ô R1C1 chồng lên ô P9'))
    renderInApp(deck)
    await selectAll()
    press('m')
    expect(await screen.findAllByText('Ô R1C1 chồng lên ô P9. Xoá hoặc vẽ lại một trong hai ô rồi lưu.')).not.toHaveLength(0)
  })

  it('surfaces an infrastructure error unchanged rather than swallowing it', async () => {
    // The fallback in the translator is the original message, so a failure it
    // has never heard of still reaches the admin instead of vanishing.
    listLayoutCells.mockRejectedValue(new Error('JWT expired'))
    renderInApp(deck)
    expect(await screen.findByText('JWT expired')).toBeInTheDocument()
  })




  describe('reading the bays out of the drawing', () => {
    const BAYS = [
      { x: 0.1, y: 0.1, w: 0.35, h: 0.35 },
      { x: 0.5, y: 0.1, w: 0.4, h: 0.35 },
      { x: 0.1, y: 0.5, w: 0.8, h: 0.4 },
    ]



    it('turns the bays into cells, named by where they sit and sharing the deck area', async () => {
      // Cells, not guides: a bay is a closed region on the sheet, so there is
      // nothing left to generate afterwards. The third bay spans both columns,
      // which a grid of guides could not have produced.
      detectBaysFromImage.mockResolvedValue(BAYS)
      renderInApp(deck)
      await screen.findByTestId('canvas')
      // No bay yet: the card's one fact says so (HLT-01).
      expect(keyFactTexts()).toEqual(['chưa dựng ô'])

      await userEvent.click(screen.getByRole('button', { name: 'Tự động dò ô từ bản vẽ' }))

      await waitFor(() => expect(screen.getByTestId('cell-geometry')).toHaveTextContent(
        'R1C1:0.1+0.35 R1C2:0.5+0.4 R2C1:0.1+0.8',
      ))
      expect(keyFactTexts()).toEqual(['3 ô đã dựng'])
      // Prorated: a detected bay carries no printed dimension, so its area is
      // its share of the deck's pixels. The three bays between them come to the
      // whole deck.
      expect(document.querySelectorAll('.ant-descriptions-item-content')[1]?.textContent)
        .toBe('5.258,50')
    })








    it('shows a Vietnamese message when detection fails, and leaves the cells alone', async () => {
      detectBaysFromImage.mockRejectedValue(new Error('canvas boom'))
      renderInApp(deck)
      await screen.findByTestId('canvas')

      await userEvent.click(screen.getByRole('button', { name: 'Tự động dò ô từ bản vẽ' }))

      // Banner and toast both carry it, so this asks whether the admin was
      // told -- not which of the two channels told them.
      expect(
        await screen.findAllByText('Không tự động dò được ô từ bản vẽ này. Kiểm tra lại bản vẽ đã tải lên.'),
      ).not.toHaveLength(0)
    })
  })

})

describe('mergeErrorInVietnamese', () => {
  // Unit-tested directly, unlike the other three markers this function
  // matches (covered end to end through the rendered screen above): `cells`
  // and `selected` both hold unique codes by construction under every UI
  // path that reaches mergeCells, so there is no way to select the same cell
  // twice through the DOM and drive mergeCells' 4th error that way.
  it('translates the duplicate-cell merge error', () => {
    const translated = mergeErrorInVietnamese('Merge selection contains the same cell more than once')
    expect(translated).not.toMatch(/same cell more than once/i)
    expect(translated).toMatch(/lặp lại/)
  })

  it('leaves an error it does not recognise unchanged', () => {
    expect(mergeErrorInVietnamese('Some new domain error')).toBe('Some new domain error')
  })

  it('puts a refused save in front of an admin who has scrolled away from the banner', async () => {
    // The banner this duplicates sits at the very top of a page tall enough
    // to hold a full drawing. Measured in the running app: the admin clicks
    // "Xoá ô đã chọn" from beside the drawing and the refusal renders 385px
    // above the top of the viewport, so nothing at all appears to happen --
    // the cells stay on screen (setCells only runs after a successful write),
    // and the deck looks like it simply ignored the click.
    listLayoutCells.mockResolvedValue([
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 100, stageId: null },
    ])
    renderInApp({ ...deck, totalAreaM2: 0 })
    await screen.findByTestId('canvas')

    await saveDeck()

    await waitFor(() => expect(toastText()).toContain('bản vẽ chưa có tổng khối lượng'))
    expect(saveLayoutCells).not.toHaveBeenCalled()
  })

  it('says a dropped connection in Vietnamese instead of pasting the browser at the admin', async () => {
    listLayoutCells
      .mockResolvedValueOnce([
        { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 100, stageId: null },
      ])
      // What a real drop looks like from fetch: a TypeError whose message is
      // this English string, which reviewEdit used to render verbatim.
      .mockRejectedValue(new TypeError('Failed to fetch'))
    renderInApp(deck)
    await screen.findByTestId('canvas')

    await saveDeck()

    await waitFor(() => expect(toastText()).toContain('Mất kết nối'))
    expect(screen.queryByText(/Failed to fetch/)).toBeNull()
  })


  describe('drawing a bay by hand', () => {
    const ONE_CELL = [
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 0.5, areaM2: 100, stageId: null },
    ]

    it('adds the bay the admin drew, under a code the grid cannot claim', async () => {
      // Detection leaves gaps no rule reaches -- a corner the drawing never
      // closed, a strip the beam grid has no line for. This is the way out of
      // them, and the alternative is re-detecting the whole deck and curating it
      // again. The code is X1, not R1C2: codes are the identity that zone
      // membership and recorded progress are matched on.
      listLayoutCells.mockResolvedValue(ONE_CELL)
      renderInApp(deck)
      await arm()

      press('i')
      await userEvent.click(screen.getByRole('button', { name: 'vẽ ô vào chỗ trống' }))

      expect(await screen.findByTestId('canvas')).toHaveTextContent('R1C1,X1')
      expect(keyFactTexts()).toEqual(['2 ô đã dựng'])
    })

    it('re-prorates every area, so the deck still sums to its declared total', async () => {
      // Areas are shares of the deck total. A bay added without re-sharing them
      // leaves the deck summing to more than it is, and every percentage on the
      // project reads low.
      listLayoutCells.mockResolvedValue(ONE_CELL)
      renderInApp({ ...deck, totalAreaM2: 400 })
      await arm()

      press('i')
      await userEvent.click(screen.getByRole('button', { name: 'vẽ ô vào chỗ trống' }))

      // 0.25 of the drawing against 0.04: 400 m² split 344.83 / 55.17.
      await waitFor(() => expect(screen.getByText('400,00')).toBeInTheDocument())
    })

    it('refuses a bay drawn on top of one that is already there', async () => {
      // Two bays over the same ground are two the GS can tick and two the report
      // counts, and the deck reads over 100% with paint left to do.
      listLayoutCells.mockResolvedValue(ONE_CELL)
      renderInApp(deck)
      await arm()

      press('i')
      await userEvent.click(screen.getByRole('button', { name: 'vẽ ô đè lên ô cũ' }))

      await waitFor(() => expect(toastText()).toContain('Hình vẽ chồng lên ô R1C1. Chỉ vẽ được vào chỗ còn trống.'))
      expect(screen.getByTestId('canvas')).toHaveTextContent('R1C1')
      expect(keyFactTexts()).toEqual(['1 ô đã dựng'])
    })

  })

  describe('«Vẽ tự do» (R9B-SHAPE)', () => {
    const ONE_CELL = [{ id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 0.5, areaM2: 100, stageId: null }]
    const TRIANGLE: [number, number][] = [[0.6, 0.6], [0.8, 0.6], [0.8, 0.9]]
    /** Hands the screen a finished shape, as the canvas does; what it answers is whether it was taken. */
    const drawShape = (points: [number, number][]) => {
      let taken: boolean | undefined
      act(() => { taken = canvas.onShapeDraw!(points) })
      return taken
    }
    const tool = (name: string) => screen.getByRole('button', { name })

    beforeEach(() => {
      sessionStorage.clear()
      listLayoutCells.mockResolvedValue(ONE_CELL)
      saveLayoutCells.mockResolvedValue({ inserted: 1, updated: 1, deleted: 0 })
    })

    it('stands beside «Vẽ ô chữ nhật», one of the two at a time, by button or by key', async () => {
      renderInApp(deck)
      await screen.findByTestId('canvas')
      expect(canvas.onShapeDraw).toBeUndefined()
      await userEvent.click(tool('Vẽ tự do'))
      expect(tool('Vẽ tự do')).toHaveAttribute('aria-pressed', 'true')
      expect(canvas.onShapeDraw).toBeDefined()
      await userEvent.click(tool('Vẽ ô chữ nhật'))
      expect(tool('Vẽ tự do')).toHaveAttribute('aria-pressed', 'false')
      expect(canvas.onShapeDraw).toBeUndefined()
      expect(tool('vẽ ô vào chỗ trống')).toBeInTheDocument()
      await userEvent.click(tool('Vẽ ô chữ nhật'))
      expect(screen.queryByRole('button', { name: 'vẽ ô vào chỗ trống' })).toBeNull()
      await arm()
      press('p')
      expect(canvas.onShapeDraw).toBeDefined()
      press('i')
      expect(canvas.onShapeDraw).toBeUndefined()
      press('p')
      press('p')
      expect(canvas.onShapeDraw).toBeUndefined()
    })

    it.each(['admin', 'gs'] as const)('adds the shape as X1, its share by its own area; undo takes it back (%s)', async (mode) => {
      renderInApp({ ...deck, totalAreaM2: 280 }, mode === 'gs'
        ? { gsEdit: true, gsAreaSplit: true, gsCeilingQty: 280 } : {}, { mode })
      await arm()
      press('p')
      expect(drawShape(TRIANGLE)).toBe(true)
      expect(await screen.findByTestId('canvas')).toHaveTextContent('R1C1,X1')
      await userEvent.click(tool('Lưu hình học ô'))
      await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
      // A quarter of the drawing against 0,03 of it, not the 0,06 of its box.
      expect(saveLayoutCells.mock.calls[0][1]).toEqual([
        expect.objectContaining({ code: 'R1C1', areaM2: 250 }),
        expect.objectContaining({ code: 'X1', areaM2: 30, poly: TRIANGLE, x: 0.6, y: 0.6 }),
      ])
    })

    it('takes the shape back with one undo', async () => {
      renderInApp(deck)
      await arm()
      press('p')
      drawShape(TRIANGLE)
      press('z', { metaKey: true })
      await waitFor(() => expect(keyFactTexts()).toEqual(['1 ô đã dựng']))
    })

    it.each([
      ['Hình vẽ chồng lên ô R1C1. Chỉ vẽ được vào chỗ còn trống.', [[0.4, 0.4], [0.8, 0.4], [0.8, 0.9]]],
      ['Cần ít nhất ba điểm để khép hình.', [[0.6, 0.6], [0.8, 0.6]]],
      ['Hình vẽ tự cắt chính nó. Bỏ điểm cuối rồi vẽ lại.', [[0.6, 0.6], [0.9, 0.9], [0.9, 0.6], [0.6, 0.8]]],
      ['Ô vừa vẽ quá nhỏ. Vẽ lại lớn hơn.', [[0.6, 0.6], [0.601, 0.6], [0.601, 0.601]]],
      ['Hình vẽ có quá nhiều điểm: tối đa 40.', Array.from({ length: 41 }, (_, i) => [
        0.75 + 0.2 * Math.cos((i * 2 * Math.PI) / 41), 0.75 + 0.2 * Math.sin((i * 2 * Math.PI) / 41)])],
    ])('refuses with «%s», and says so to the canvas so the points stay', async (text, points) => {
      renderInApp(deck)
      await arm()
      press('p')
      expect(drawShape(points as [number, number][])).toBe(false)
      await waitFor(() => expect(toastText()).toContain(text))
      expect(keyFactTexts()).toEqual(['1 ô đã dựng'])
    })

    it('«Hút cạnh» starts on, reaches both tools, and is remembered for the tab', async () => {
      listLayoutCells.mockResolvedValue([{ ...ONE_CELL[0], w: 0.592 }])
      const view = renderInApp(deck)
      await screen.findByTestId('canvas')
      expect(tool('Hút cạnh')).toHaveAttribute('aria-pressed', 'true')
      expect(canvas.snapEdges).toBe(true)
      await userEvent.click(tool('Hút cạnh'))
      expect(canvas.snapEdges).toBe(false)
      await userEvent.click(tool('Vẽ ô chữ nhật'))
      await userEvent.click(tool('vẽ ô vào chỗ trống'))
      // Drawn at 0,6, a hair from the bay that ends at 0,592: left where it was drawn.
      expect(screen.getByTestId('cell-geometry')).toHaveTextContent('X1:0.6+0.2')
      view.unmount()
      renderInApp(deck)
      await screen.findByTestId('canvas')
      expect(tool('Hút cạnh')).toHaveAttribute('aria-pressed', 'false')
    })

    it('takes no shape while a save is running, and says why', async () => {
      saveLayoutCells.mockReturnValue(new Promise(() => {}))
      renderInApp(deck)
      await arm()
      press('p')
      press('s', { metaKey: true })
      await waitFor(() => expect(saveLayoutCells).toHaveBeenCalled())
      expect(drawShape(TRIANGLE)).toBe(false)
      await waitFor(() => expect(toastText()).toContain('Đang lưu'))
    })

    it('says a merge takes rectangles only', async () => {
      listLayoutCells.mockResolvedValue([
        ...ONE_CELL, { id: 'x', code: 'X1', x: 0.5, y: 0, w: 0.2, h: 0.2, poly: [[0.5, 0], [0.7, 0], [0.5, 0.2]], areaM2: 5, stageId: null },
      ])
      renderInApp(deck)
      await selectAll()
      press('m')
      await waitFor(() => expect(toastText()).toContain('Chỉ gộp được các ô hình chữ nhật'))
      expect(saveLayoutCells).not.toHaveBeenCalled()
    })

    it('offers no drawing tool to a viewer', async () => {
      renderInApp(deck, {}, { editable: false })
      await screen.findByTestId('canvas')
      expect(screen.queryByRole('button', { name: 'Vẽ tự do' })).toBeNull()
    })
  })

  describe('keyboard shortcuts', () => {
    const FOUR_CELLS = [
      { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.25, h: 0.5, areaM2: 100, stageId: null },
      { id: 'c2', code: 'R1C2', x: 0.25, y: 0, w: 0.25, h: 0.5, areaM2: 100, stageId: null },
      { id: 'c3', code: 'R2C1', x: 0, y: 0.5, w: 0.25, h: 0.5, areaM2: 100, stageId: null },
      { id: 'c4', code: 'R2C2', x: 0.25, y: 0.5, w: 0.25, h: 0.5, areaM2: 100, stageId: null },
    ]

    it('lists what every key does, so the admin does not have to be told', async () => {
      listLayoutCells.mockResolvedValue(FOUR_CELLS)
      renderInApp(deck)
      await arm()

      expect(screen.getByText('Esc')).toBeInTheDocument()
      expect(screen.getByText('Ctrl/Cmd + A')).toBeInTheDocument()
      expect(screen.getByText('Ctrl/Cmd + Z')).toBeInTheDocument()
      expect(screen.getByText('Ctrl/Cmd + Shift + Z')).toBeInTheDocument()
      expect(screen.getByText('Ctrl/Cmd + S')).toBeInTheDocument()
      expect(screen.getByText('Delete / Backspace')).toBeInTheDocument()
      expect(screen.getByText('I')).toBeInTheDocument()
    })

    it('takes no keys until the admin turns them on', async () => {
      // The editor shares its window with a deck-area field and the browser's
      // own Cmd+S. Listening before being asked would take those over from the
      // moment the screen opens.
      listLayoutCells.mockResolvedValue(FOUR_CELLS)
      renderInApp(deck)
      await screen.findByTestId('canvas')

      await userEvent.click(screen.getByRole('button', { name: 'chọn R1C1' }))
      press('Escape')

      expect(screen.getByTestId('selection')).toHaveTextContent('R1C1')
    })

    it('clears the selection on Esc', async () => {
      listLayoutCells.mockResolvedValue(FOUR_CELLS)
      renderInApp(deck)
      await arm()
      await selectAll()

      press('Escape')

      await waitFor(() => expect(screen.getByTestId('selection')).toHaveTextContent(''))
    })

    it('selects every bay on Ctrl/Cmd + A', async () => {
      listLayoutCells.mockResolvedValue(FOUR_CELLS)
      renderInApp(deck)
      await arm()

      press('a', { metaKey: true })

      await waitFor(() => expect(screen.getByTestId('selection')).toHaveTextContent('R1C1,R1C2,R2C1,R2C2'))
    })

    it('takes the bays a Shift-band swept', async () => {
      listLayoutCells.mockResolvedValue(FOUR_CELLS)
      renderInApp(deck)
      await arm()

      await userEvent.click(screen.getByRole('button', { name: 'quét chọn nửa trái' }))
      press('Delete')

      // The band covers the left column only: R1C1 and R2C1 go, the right stays.
      await waitFor(() => expect(screen.getByTestId('canvas')).toHaveTextContent('R1C2,R2C2'))
    })

    it('deletes the selection on Delete without writing anything yet', async () => {
      // Delete is an edit, not a save: the admin curates a deck of 180 bays and
      // then saves once. Writing on every keystroke would also put the
      // zone-and-progress gate in front of them 20 times in a row.
      listLayoutCells.mockResolvedValue(FOUR_CELLS)
      renderInApp(deck)
      await arm()
      await userEvent.click(screen.getByRole('button', { name: 'chọn R1C1' }))

      press('Backspace')

      await waitFor(() => expect(keyFactTexts()).toEqual(['3 ô đã dựng']))
      expect(saveLayoutCells).not.toHaveBeenCalled()
      // The deck total is the truth, so what is left absorbs the area.
      expect(document.querySelectorAll('.ant-descriptions-item-content')[1]?.textContent)
        .toBe('5.258,50')
    })

    it('puts back what Ctrl/Cmd + Z undoes, and takes it away again on redo', async () => {
      listLayoutCells.mockResolvedValue(FOUR_CELLS)
      renderInApp(deck)
      await arm()
      await userEvent.click(screen.getByRole('button', { name: 'chọn R1C1' }))
      press('Delete')
      await waitFor(() => expect(keyFactTexts()).toEqual(['3 ô đã dựng']))

      press('z', { metaKey: true })
      await waitFor(() => expect(keyFactTexts()).toEqual(['4 ô đã dựng']))

      press('z', { metaKey: true, shiftKey: true })
      await waitFor(() => expect(keyFactTexts()).toEqual(['3 ô đã dựng']))
    })

    it('keeps the browser out of the keys it takes', async () => {
      // Cmd+S opens the browser's own save dialog over the deck, and Backspace
      // outside a field is Back -- which leaves the editor entirely, taking
      // every unsaved edit with it.
      listLayoutCells.mockResolvedValue(FOUR_CELLS)
      saveLayoutCells.mockResolvedValue(undefined)
      renderInApp(deck)
      await arm()

      // Cmd+S last: it hands the keys back, so anything after it is not this
      // screen's to take.
      const taken = [
        fireEvent.keyDown(window, { key: 'Backspace' }),
        fireEvent.keyDown(window, { key: 'q' }),
        fireEvent.keyDown(window, { key: 's', metaKey: true }),
      ]
      expect(taken).toEqual([false, true, false])
    })

    it('saves and hands the keys back on Ctrl/Cmd + S', async () => {
      listLayoutCells.mockResolvedValue(FOUR_CELLS)
      saveLayoutCells.mockResolvedValue(undefined)
      renderInApp(deck)
      await arm()

      press('s', { metaKey: true })

      await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
      expect(await screen.findByRole('button', { name: 'Hiệu chỉnh ô' })).toBeInTheDocument()
    })

    it('turns drawing bays on and off with I', async () => {
      listLayoutCells.mockResolvedValue(FOUR_CELLS)
      renderInApp(deck)
      await arm()

      press('i')
      expect(await screen.findByRole('button', { name: 'vẽ ô vào chỗ trống' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'vẽ ô vào chỗ trống' })).toBeInTheDocument()

      press('i')
      expect(screen.queryByRole('button', { name: 'vẽ ô đè lên ô cũ' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'vẽ ô vào chỗ trống' })).not.toBeInTheDocument()
    })

    it('saves on Ctrl/Cmd + S even when a field has the keyboard', async () => {
      // Reported: the browser's own save dialog opened over the deck. The field
      // guard was handing Cmd+S back to the browser whenever the admin had last
      // touched the deck-area box -- which is most of the time, since that is
      // the field on this screen. Cmd+S is this screen's everywhere: nobody
      // editing a deck wants to save the HTML of it.
      listLayoutCells.mockResolvedValue(FOUR_CELLS)
      saveLayoutCells.mockResolvedValue(undefined)
      renderInApp(deck)
      await arm()
      const area = screen.getByLabelText('ô nhập bên cạnh')
      area.focus()

      expect(fireEvent.keyDown(area, { key: 's', metaKey: true })).toBe(false)

      await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    })

    it('keeps its hands off the keyboard while a field has it', async () => {
      // Cmd+A in the deck-area field is "select this number", not "select every
      // bay on the deck", and the number is the denominator of every percentage
      // the project reports.
      listLayoutCells.mockResolvedValue(FOUR_CELLS)
      renderInApp(deck)
      await arm()
      const area = screen.getByLabelText('ô nhập bên cạnh')
      area.focus()

      fireEvent.keyDown(area, { key: 'a', metaKey: true })

      expect(screen.getByTestId('selection')).toHaveTextContent('')
    })
  })
})

describe('DeckEditor: one layout of a deck with many (5.0.0)', () => {
  const A_CELLS = [
    { id: 'a1', layoutId: 'LA', code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 500, qtyManual: false, stageId: null },
    { id: 'a2', layoutId: 'LA', code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 500, qtyManual: false, stageId: null },
  ]
  const B_CELLS = [
    // The same code on the other face (R8-SAN-7): matched by code within a layout only.
    { id: 'b1', layoutId: 'LB', code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 1000, qtyManual: false, stageId: 'coat1' },
  ]
  const byLayout = (id: string) => Promise.resolve(id === 'LA' ? A_CELLS : id === 'LB' ? B_CELLS : [])
  const layoutA = { id: 'LA', name: 'Mặt trên', totalQty: 1000 }

  it('reads and saves only its own layout, never another layout of the deck (Review Focus 1)', async () => {
    listLayoutCells.mockImplementation(byLayout)
    saveLayoutCells.mockResolvedValue({ inserted: 0, updated: 1, deleted: 1 })
    // The deck's states carry layout B's progress -- on B's R1C1, the same
    // code as A's. A bay of A must never borrow it.
    listDeckStates.mockResolvedValue({ w1: { b1: { stageId: 'coat1', note: '' } } })
    stagesOfTheWork.mockResolvedValue([{ id: 'coat1', seq: 1, name: 'Coat 1', color: '#1677ff', weight: 1 }])
    renderInApp(deck, layoutA)
    await screen.findByTestId('canvas')
    expect(screen.getByTestId('canvas')).toHaveTextContent('R1C1,R1C2')

    await arm()
    await userEvent.click(screen.getByRole('button', { name: 'chọn R1C2' }))
    press('Delete')
    // Nothing at stake on A (no progress, no zone): applied straight through.
    await saveDeck()

    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    const [layoutId, cells] = saveLayoutCells.mock.calls[0] as [string, { code: string; areaM2: number }[]]
    expect(layoutId).toBe('LA')
    // A's R1C1 grows 500 → 1000 with no progress of its own: no loss or
    // reshape dialog was raised for B's ticked R1C1.
    expect(screen.queryByRole('button', { name: 'Vẫn lưu' })).toBeNull()
    expect(screen.queryByText(/Coat 1/)).toBeNull()
    // Layout A's survivor alone, re-split over A's own total; nothing of B.
    expect(cells).toEqual([{ code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 1000, qtyManual: false }])
    expect(listLayoutCells.mock.calls.every(([id]) => id === 'LA')).toBe(true)
    expect(zoneImpactOf.mock.calls.flatMap(([, ids]) => ids as string[]).every((id) => id.startsWith('a'))).toBe(true)
  })

  it('names the step a bay of the second drawing would lose, from that drawing\'s own list (0065)', async () => {
    const step = (id: string, name: string) => ({ id, seq: 1, name, color: '#1677ff', weight: 1 })
    listLayoutCells.mockResolvedValue([{ ...B_CELLS[0], stageId: 'c2' }])
    listDeckStates.mockResolvedValue({ w1: { b1: { stageId: 'c2', note: '' } } })
    listDeckWorks.mockResolvedValue([{
      work: WORK, weight: 1, stages: [step('a1', 'A')],
      layoutStages: new Map([['LA', [step('a1', 'A')]], ['LB', [step('c2', 'C')]]]),
    }])
    renderInApp(deck, { id: 'LB', name: 'Mặt dưới', totalQty: 1000 })
    await selectAll()
    press('Delete')
    await saveDeck()
    expect(await screen.findByText(/Sơn · C$/)).toBeInTheDocument()
    expect(screen.queryByText(/không rõ/)).toBeNull()
  })

  it('names its layout in the wipe confirmation, not the deck', async () => {
    listLayoutCells.mockImplementation(byLayout)
    renderInApp(deck, layoutA)
    await selectAll()
    press('Delete')
    await saveDeck()
    expect(await screen.findByText('Xoá toàn bộ lưới ô của bản vẽ')).toBeInTheDocument()
    expect(screen.getByText('Xoá cả 2 ô hiện có của bản vẽ')).toBeInTheDocument()
  })

  it('splits the layout total equally in Chia đều, residue on the first share', async () => {
    detectBaysFromImage.mockResolvedValue([
      { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, { x: 0.4, y: 0.1, w: 0.5, h: 0.5 }, { x: 0.1, y: 0.7, w: 0.2, h: 0.2 },
    ])
    saveLayoutCells.mockResolvedValue({ inserted: 3, updated: 0, deleted: 0 })
    renderInApp(deck, { totalQty: 100, qtyMode: 'even' })
    await screen.findByTestId('canvas')
    await userEvent.click(screen.getByRole('button', { name: 'Tự động dò ô từ bản vẽ' }))
    await saveDeck()

    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    const sent = saveLayoutCells.mock.calls[0][1] as { areaM2: number }[]
    expect(sent.map((c) => c.areaM2)).toEqual([33.334, 33.333, 33.333])
  })

  it('keeps a quantity typed by hand in Theo diện tích vẽ and shares the rest by area', async () => {
    listLayoutCells.mockImplementation(byLayout)
    saveLayoutCells.mockResolvedValue({ inserted: 0, updated: 2, deleted: 0 })
    renderInApp(deck, layoutA)
    await screen.findByTestId('canvas')

    await userEvent.click(screen.getByRole('button', { name: 'chọn R1C1' }))
    // Not manual yet: the box is there, but only «Nhập tay» opens it.
    expect(screen.getByRole('spinbutton', { name: 'Khối lượng ô' })).toBeDisabled()
    await userEvent.click(screen.getByRole('switch', { name: 'Nhập tay' }))
    const box = screen.getByRole('spinbutton', { name: 'Khối lượng ô' })
    await userEvent.clear(box)
    await userEvent.type(box, '100{Enter}')

    await saveDeck()
    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    expect(saveLayoutCells.mock.calls[0][1]).toEqual([
      { code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 100, qtyManual: true },
      { code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 900, qtyManual: false },
    ])
  })

  it('types every quantity in Nhập tay, with no «Nhập tay» toggle to set', async () => {
    listLayoutCells.mockImplementation(byLayout)
    saveLayoutCells.mockResolvedValue({ inserted: 0, updated: 2, deleted: 0 })
    renderInApp(deck, { ...layoutA, qtyMode: 'manual' })
    await screen.findByTestId('canvas')

    await userEvent.click(screen.getByRole('button', { name: 'chọn R1C2' }))
    expect(screen.queryByRole('switch', { name: 'Nhập tay' })).toBeNull()
    const box = screen.getByRole('spinbutton', { name: 'Khối lượng ô' })
    await userEvent.clear(box)
    await userEvent.type(box, '12,5{Enter}')

    await saveDeck()
    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    // A typed value is a typed bay in every mode, as the server records it.
    expect((saveLayoutCells.mock.calls[0][1] as { areaM2: number; qtyManual: boolean }[])
      .map((c) => [c.areaM2, c.qtyManual])).toEqual([[500, false], [12.5, true]])
  })

  describe('merging re-shares the layout total', () => {
    const ROW = [
      { id: 'a1', layoutId: 'LA', code: 'R1C1', x: 0, y: 0, w: 0.25, h: 1, areaM2: 30, qtyManual: false, stageId: null },
      { id: 'a2', layoutId: 'LA', code: 'R1C2', x: 0.25, y: 0, w: 0.25, h: 1, areaM2: 30, qtyManual: false, stageId: null },
      { id: 'a3', layoutId: 'LA', code: 'R1C3', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 30, qtyManual: false, stageId: null },
    ]
    const mergeFirstTwo = async () => {
      await arm()
      await userEvent.click(screen.getByRole('button', { name: 'chọn R1C1' }))
      await userEvent.click(screen.getByRole('button', { name: 'chọn R1C2' }))
      press('m')
      await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
      return (saveLayoutCells.mock.calls[0][1] as { code: string; areaM2: number; qtyManual: boolean }[])
        .map((c) => [c.code, c.areaM2, c.qtyManual])
    }

    it('in Chia đều: two bays left share the total equally', async () => {
      listLayoutCells.mockResolvedValue(ROW)
      saveLayoutCells.mockResolvedValue({ inserted: 0, updated: 2, deleted: 1 })
      renderInApp(deck, { id: 'LA', totalQty: 90, qtyMode: 'even' })
      await screen.findByTestId('canvas')
      expect(await mergeFirstTwo()).toEqual([['R1C3', 45, false], ['R1C1', 45, false]])
    })

    it('a typed bay merged with a shared one takes a share: typed only when every source was', async () => {
      listLayoutCells.mockResolvedValue([{ ...ROW[0], areaM2: 10, qtyManual: true }, ROW[1], ROW[2]])
      saveLayoutCells.mockResolvedValue({ inserted: 0, updated: 2, deleted: 1 })
      renderInApp(deck, { id: 'LA', totalQty: 100, qtyMode: 'area' })
      await screen.findByTestId('canvas')
      expect(await mergeFirstTwo()).toEqual([['R1C3', 50, false], ['R1C1', 50, false]])
    })

    it('two typed bays merge into one typed bay holding their sum', async () => {
      listLayoutCells.mockResolvedValue([{ ...ROW[0], areaM2: 10, qtyManual: true }, { ...ROW[1], areaM2: 15, qtyManual: true }, ROW[2]])
      saveLayoutCells.mockResolvedValue({ inserted: 0, updated: 2, deleted: 1 })
      renderInApp(deck, { id: 'LA', totalQty: 100, qtyMode: 'area' })
      await screen.findByTestId('canvas')
      expect(await mergeFirstTwo()).toEqual([['R1C3', 75, false], ['R1C1', 25, true]])
    })
  })

  it('reports unsaved bays to the screen, and clears them once saved', async () => {
    listLayoutCells.mockImplementation(byLayout)
    saveLayoutCells.mockResolvedValue({ inserted: 0, updated: 1, deleted: 1 })
    const onDirtyChange = vi.fn()
    renderInApp(deck, layoutA, { onDirtyChange })
    await screen.findByTestId('canvas')
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false))
    await arm()
    await userEvent.click(screen.getByRole('button', { name: 'chọn R1C2' }))
    press('Delete')
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true))
    await saveDeck()
    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false))
  })

  it('shows a drawing re-uploaded to the same path: new size, new URL (no stale signed image)', async () => {
    listLayoutCells.mockImplementation(byLayout)
    getDrawingUrl.mockResolvedValue('https://signed/p1/d1.png?token=t')
    const view = renderInApp(deck, layoutA)
    await waitFor(() => expect(screen.getByTestId('image')).toHaveTextContent('https://signed/p1/d1.png?token=t&v=0 2000x1600'))
    const again = (layout: Partial<DeckLayout>, imageVersion: number) => view.rerender(
      <AntApp>
        <input aria-label="ô nhập bên cạnh" />
        <DeckEditor deck={deck} layout={layoutOf(deck, { ...layoutA, ...layout })} imageVersion={imageVersion} />
      </AntApp>,
    )
    // Same path, a new page of another size.
    again({ imageW: 3000, imageH: 2000, drawingPage: 2 }, 1)
    await waitFor(() => expect(screen.getByTestId('image')).toHaveTextContent('https://signed/p1/d1.png?token=t&v=1 3000x2000'))
    // Same path and size, a new file: the screen's write counter alone busts the cache.
    again({ imageW: 3000, imageH: 2000, drawingPage: 2 }, 2)
    await waitFor(() => expect(screen.getByTestId('image')).toHaveTextContent('&v=2 3000x2000'))
    expect(getDrawingUrl).toHaveBeenCalledTimes(3)
    expect(listLayoutCells).toHaveBeenCalledTimes(1)
  })

  it('re-reads its bays when the layout\'s total or split changes (the server re-split them)', async () => {
    listLayoutCells.mockImplementation(byLayout)
    const view = renderInApp(deck, layoutA)
    await screen.findByTestId('canvas')
    view.rerender(
      <AntApp>
        <input aria-label="ô nhập bên cạnh" />
        <DeckEditor deck={deck} layout={layoutOf(deck, { ...layoutA, totalQty: 1200 })} />
      </AntApp>,
    )
    await waitFor(() => expect(listLayoutCells).toHaveBeenCalledTimes(2))
    view.rerender(
      <AntApp>
        <input aria-label="ô nhập bên cạnh" />
        <DeckEditor deck={deck} layout={layoutOf(deck, { ...layoutA, totalQty: 1200, qtyMode: 'even' })} />
      </AntApp>,
    )
    await waitFor(() => expect(listLayoutCells).toHaveBeenCalledTimes(3))
  })

  it('keeps unsaved bays when only the layout\'s image changes', async () => {
    listLayoutCells.mockImplementation(byLayout)
    const view = renderInApp(deck, layoutA)
    await screen.findByTestId('canvas')
    await arm()
    await userEvent.click(screen.getByRole('button', { name: 'chọn R1C2' }))
    press('Delete')
    await waitFor(() => expect(keyFactTexts()).toEqual(['1 ô đã dựng']))
    view.rerender(
      <AntApp>
        <input aria-label="ô nhập bên cạnh" />
        <DeckEditor deck={deck} layout={layoutOf(deck, { ...layoutA, imagePath: 'p1/d1/LA.png' })} />
      </AntApp>,
    )
    await waitFor(() => expect(getDrawingUrl).toHaveBeenLastCalledWith('p1/d1/LA.png'))
    expect(keyFactTexts()).toEqual(['1 ô đã dựng'])
    expect(listLayoutCells).toHaveBeenCalledTimes(1)
  })

  it('refuses to save typed quantities above the layout total, in the server\'s words', async () => {
    listLayoutCells.mockImplementation(() => Promise.resolve([
      { ...A_CELLS[0], areaM2: 800, qtyManual: true },
      { ...A_CELLS[1], areaM2: 700, qtyManual: true },
    ]))
    renderInApp(deck, layoutA)
    await screen.findByTestId('canvas')
    await saveDeck()
    expect(await screen.findAllByText('Tổng khối lượng nhập tay (1.500) vượt tổng khối lượng bản vẽ (1.000)'))
      .not.toHaveLength(0)
    expect(saveLayoutCells).not.toHaveBeenCalled()
  })

  it('puts the layout chooser it is given in its header', async () => {
    renderInApp(deck, layoutA, { layoutSelect: <span>chọn bản vẽ</span> })
    expect(await screen.findByText('chọn bản vẽ')).toBeInTheDocument()
  })

  describe('mode="gs" on a layout the GS draws (R8-SAN-5)', () => {
    const gsLayout = { id: 'LA', name: 'Mặt trên', gsEdit: true, gsCeilingQty: 1200, totalQty: 0 }

    it('will not delete or merge a bay that has progress', async () => {
      listLayoutCells.mockImplementation(() => Promise.resolve([
        { ...A_CELLS[0], qtyManual: true, stageId: 'coat1' }, { ...A_CELLS[1], qtyManual: true },
      ]))
      stagesOfTheWork.mockResolvedValue([{ id: 'coat1', seq: 1, name: 'Coat 1', color: '#1677ff', weight: 1 }])
      renderInApp(deck, gsLayout, { mode: 'gs' })
      await arm()
      await userEvent.click(screen.getByRole('button', { name: 'chọn R1C1' }))
      press('Delete')
      await waitFor(() => expect(toastText()).toContain('Ô đã có tiến độ'))
      expect(keyFactTexts()).toEqual(['2 ô đã dựng'])

      press('a', { metaKey: true })
      press('m')
      await waitFor(() => expect(screen.getAllByText(/Ô đã có tiến độ/).length).toBeGreaterThan(0))
      expect(saveLayoutCells).not.toHaveBeenCalled()
    })

    it('offers no detection and no wipe, and marks every bay it draws as typed by hand', async () => {
      listLayoutCells.mockImplementation(() => Promise.resolve([{ ...A_CELLS[0], qtyManual: true }]))
      saveLayoutCells.mockResolvedValue({ inserted: 1, updated: 1, deleted: 0 })
      renderInApp(deck, gsLayout, { mode: 'gs' })
      await arm()
      expect(screen.queryByRole('button', { name: 'Tự động dò ô từ bản vẽ' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Xoá toàn bộ lưới ô' })).toBeNull()

      press('i')
      await userEvent.click(screen.getByRole('button', { name: 'vẽ ô vào chỗ trống' }))
      await saveDeck()
      await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
      const sent = saveLayoutCells.mock.calls[0][1] as { code: string; areaM2: number; qtyManual: boolean }[]
      // Nothing re-split: the GS types each bay's quantity.
      expect(sent.map((c) => [c.code, c.areaM2, c.qtyManual])).toEqual([['R1C1', 500, true], ['X1', 0, true]])
      // Never a layout total or mode from the GS.
      expect(saveLayoutCells.mock.calls[0][2]).toEqual({ inheritFrom: {} })
    })

    it('refuses bays that add up to more than the ceiling', async () => {
      listLayoutCells.mockImplementation(() => Promise.resolve([
        { ...A_CELLS[0], areaM2: 700, qtyManual: true }, { ...A_CELLS[1], areaM2: 600, qtyManual: true },
      ]))
      renderInApp(deck, gsLayout, { mode: 'gs' })
      await screen.findByTestId('canvas')
      await saveDeck()
      expect(await screen.findAllByText('Tổng khối lượng các ô (1.300) vượt khối lượng trần (1.200)')).not.toHaveLength(0)
      expect(saveLayoutCells).not.toHaveBeenCalled()
    })
  })
})

describe('DeckEditor: a GS drawing that shares its ceiling by area (R9B-SHAPE «GS area split»)', () => {
  const split = { id: 'LA', name: 'Mặt trên', gsEdit: true, gsAreaSplit: true, gsCeilingQty: 1000, totalQty: 0, qtyMode: 'manual' as const }
  const bay = (code: string, x: number, areaM2: number, over: object = {}) =>
    ({ id: code, layoutId: 'LA', code, x, y: 0, w: 0.25, h: 0.4, areaM2, qtyManual: false, stageId: null, ...over })
  const COAT = { id: 'coat1', seq: 1, name: 'Coat 1', color: '#1677ff', weight: 1 }
  const sent = () => (saveLayoutCells.mock.calls[0][1] as { code: string; areaM2: number; qtyManual: boolean }[])
    .map((c) => [c.code, c.areaM2, c.qtyManual])

  beforeEach(() => {
    saveLayoutCells.mockResolvedValue({ inserted: 1, updated: 1, deleted: 0 })
    stagesOfTheWork.mockResolvedValue([COAT])
  })

  it('GS adds a bay beside bays with progress: saved at once, quantities shared again, Σ = the ceiling (Review Focus 5)', async () => {
    listLayoutCells.mockResolvedValue([bay('X1', 0, 500, { stageId: 'coat1' }), bay('X2', 0.25, 500)])
    renderInApp(deck, split, { mode: 'gs' })
    await arm()
    press('i')
    await userEvent.click(screen.getByRole('button', { name: 'vẽ ô vào chỗ trống' }))
    await saveDeck()
    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    // 0,1 · 0,1 · 0,04 of the drawing, the residue on X1. Its share moved, its ground did not: nothing is asked.
    expect(sent()).toEqual([['X1', 416.666, false], ['X2', 416.667, false], ['X3', 166.667, false]])
    expect(screen.queryByRole('button', { name: 'Vẫn lưu' })).toBeNull()
  })

  it('GS sees a bay\'s quantity and cannot type it', async () => {
    listLayoutCells.mockResolvedValue([bay('X1', 0, 300, { qtyManual: true }), bay('X2', 0.25, 700)])
    renderInApp(deck, split, { mode: 'gs' })
    await screen.findByTestId('canvas')
    for (const code of ['X1', 'X2']) {
      await userEvent.click(screen.getByRole('button', { name: `chọn ${code}` }))
      expect(screen.getByRole('spinbutton', { name: 'Khối lượng ô' })).toBeDisabled()
      expect(screen.queryByRole('switch', { name: 'Nhập tay' })).toBeNull()
      await userEvent.click(screen.getByRole('button', { name: `chọn ${code}` }))
    }
  })

  it('GS merges: the merged bay is what the server keeps for its code, the stored typed quantity', async () => {
    // R1C1 was typed by the admin at 300: save_layout_cells reads flag and quantity from its stored row.
    listLayoutCells.mockResolvedValue([bay('R1C1', 0, 300, { qtyManual: true }), bay('R1C2', 0.25, 350), bay('R1C3', 0.5, 350)])
    renderInApp(deck, split, { mode: 'gs' })
    await arm()
    await userEvent.click(screen.getByRole('button', { name: 'chọn R1C1' }))
    await userEvent.click(screen.getByRole('button', { name: 'chọn R1C2' }))
    press('m')
    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    expect(sent()).toEqual([['R1C3', 700, false], ['R1C1', 300, true]])
  })

  it('admin types a bay: it keeps its quantity, the others share the rest', async () => {
    listLayoutCells.mockResolvedValue([bay('X1', 0, 333.334), bay('X2', 0.25, 333.333), bay('X3', 0.5, 333.333)])
    renderInApp(deck, split)
    await screen.findByTestId('canvas')
    await userEvent.click(screen.getByRole('button', { name: 'chọn X2' }))
    await userEvent.click(screen.getByRole('switch', { name: 'Nhập tay' }))
    const box = screen.getByRole('spinbutton', { name: 'Khối lượng ô' })
    await userEvent.clear(box)
    await userEvent.type(box, '100{Enter}')
    await saveDeck()
    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    expect(sent()).toEqual([['X1', 450, false], ['X2', 100, true], ['X3', 450, false]])
  })

  it('refuses typed bays above the total, in the server\'s words', async () => {
    listLayoutCells.mockResolvedValue([bay('X1', 0, 1200, { qtyManual: true }), bay('X2', 0.25, 0)])
    renderInApp(deck, split)
    await screen.findByTestId('canvas')
    await saveDeck()
    expect(await screen.findAllByText('Tổng khối lượng nhập tay (1.200) vượt tổng khối lượng bản vẽ (1.000)')).not.toHaveLength(0)
    expect(saveLayoutCells).not.toHaveBeenCalled()
  })

  it('re-reads its bays when the mode is switched or the shared total changes, not for a plain ceiling', async () => {
    listLayoutCells.mockResolvedValue([bay('X1', 0, 1000)])
    const view = renderInApp(deck, { ...split, gsAreaSplit: false })
    const show = (over: Partial<DeckLayout>) => view.rerender(
      <AntApp><input aria-label="ô nhập bên cạnh" /><DeckEditor deck={deck} layout={layoutOf(deck, { ...split, ...over })} /></AntApp>,
    )
    await waitFor(() => expect(listLayoutCells).toHaveBeenCalledTimes(1))
    show({ gsAreaSplit: false, gsCeilingQty: 1100 })
    await screen.findByTestId('canvas')
    expect(listLayoutCells).toHaveBeenCalledTimes(1)
    show({ gsCeilingQty: 1100 })
    await waitFor(() => expect(listLayoutCells).toHaveBeenCalledTimes(2))
    show({ gsCeilingQty: 1200 })
    await waitFor(() => expect(listLayoutCells).toHaveBeenCalledTimes(3))
  })
})

/** A promise the test settles itself. */
function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: Error) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('DeckEditor: no edit is lost to a save or a reload', () => {
  const CELLS = [
    { id: 'c1', code: 'R1C1', x: 0, y: 0, w: 0.25, h: 0.5, areaM2: 100, qtyManual: true, stageId: null },
    { id: 'c2', code: 'R1C2', x: 0.25, y: 0, w: 0.25, h: 0.5, areaM2: 100, qtyManual: true, stageId: null },
  ]
  const TRIANGLE: [number, number][] = [[0.6, 0.6], [0.8, 0.6], [0.8, 0.9]]
  const BUSY = 'Đang lưu ô, thử lại sau khi lưu xong'
  const drawShape = () => {
    let taken: boolean | undefined
    act(() => { taken = canvas.onShapeDraw!(TRIANGLE) })
    return taken
  }
  const codes = () => screen.getByTestId('cell-geometry').textContent!.split(' ').map((c) => c.split(':')[0])
  const isGs = (mode: string) => (mode === 'gs' ? { gsEdit: true, gsCeilingQty: 1000 } : { qtyMode: 'manual' as const })
  const saveButton = () => screen.getByRole('button', { name: /Lưu hình học ô/ })
  /** Opens the editor, draws a shape, then starts a save whose first read is left hanging. */
  const saveHanging = async (mode: 'admin' | 'gs' = 'admin') => {
    const read = deferred<typeof CELLS>()
    listLayoutCells.mockReset().mockResolvedValueOnce(CELLS).mockReturnValueOnce(read.promise).mockResolvedValue(CELLS)
    const view = renderInApp(deck, isGs(mode), { mode })
    await arm()
    await userEvent.click(await screen.findByRole('button', { name: 'chọn R1C2' }))
    press('p')
    await userEvent.click(saveButton())
    await waitFor(() => expect(listLayoutCells).toHaveBeenCalledTimes(2))
    return { read, view }
  }

  beforeEach(() => {
    sessionStorage.clear()
    saveLayoutCells.mockResolvedValue({ inserted: 0, updated: 2, deleted: 0 })
  })

  it.each(['admin', 'gs'] as const)('refuses every edit from the moment a save starts reading, and says why (%s)', async (mode) => {
    const { read } = await saveHanging(mode)
    expect(drawShape()).toBe(false)
    press('Delete')
    press('m')
    press('z', { metaKey: true })
    expect(codes()).toEqual(['R1C1', 'R1C2'])
    expect(toastText()).toContain(BUSY)
    expect(screen.getByRole('spinbutton', { name: 'Khối lượng ô' })).toBeDisabled()
    // A second press starts no second save.
    press('s', { metaKey: true })
    await act(async () => read.resolve(CELLS))
    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/Đã lưu hình học ô · 2 ô/)).toBeInTheDocument()
    await waitFor(() => expect(drawShape()).toBe(true))
    expect(codes()).toEqual(['R1C1', 'R1C2', 'X1'])
  })

  it('takes edits again after the first read fails', async () => {
    const { read } = await saveHanging()
    await act(async () => read.reject(new Error('read failed')))
    await waitFor(() => expect(toastText()).toContain('read failed'))
    expect(drawShape()).toBe(true)
    expect(saveLayoutCells).not.toHaveBeenCalled()
  })

  it('stays shut while the disclosure is open, and opens again when it is cancelled', async () => {
    zoneImpactOf.mockResolvedValue([{ zoneId: 'z1', zoneName: 'Zone 1', cellCodes: ['R9C9'] }])
    const { read } = await saveHanging()
    await act(async () => read.resolve(CELLS))
    const cancel = await screen.findByRole('button', { name: 'Huỷ' })
    expect(drawShape()).toBe(false)
    await userEvent.click(cancel)
    expect(drawShape()).toBe(true)
    expect(saveLayoutCells).not.toHaveBeenCalled()
    zoneImpactOf.mockResolvedValue([])
  })

  it('drops a detection that finishes during a save, and says so', async () => {
    const bays = deferred<object[]>()
    detectBaysFromImage.mockReturnValue(bays.promise)
    const read = deferred<typeof CELLS>()
    listLayoutCells.mockReset().mockResolvedValueOnce(CELLS).mockReturnValueOnce(read.promise).mockResolvedValue(CELLS)
    renderInApp(deck, isGs('admin'))
    await screen.findByRole('button', { name: 'chọn R1C1' })
    await userEvent.click(screen.getByRole('button', { name: 'Tự động dò ô từ bản vẽ' }))
    await userEvent.click(saveButton())
    await act(async () => bays.resolve([{ x: 0, y: 0, w: 1, h: 1 }]))
    await waitFor(() => expect(toastText()).toContain(BUSY))
    expect(codes()).toEqual(['R1C1', 'R1C2'])
    read.resolve(CELLS)
  })

  it('saves a quantity still being typed when Cmd+S is pressed in its box', async () => {
    listLayoutCells.mockReset().mockResolvedValue(CELLS)
    renderInApp(deck, isGs('admin'))
    await arm()
    await userEvent.click(await screen.findByRole('button', { name: 'chọn R1C2' }))
    const box = screen.getByRole('spinbutton', { name: 'Khối lượng ô' })
    await userEvent.clear(box)
    await userEvent.type(box, '70')
    fireEvent.keyDown(box, { key: 's', metaKey: true })
    await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    expect(saveLayoutCells.mock.calls[0][1]).toEqual([
      expect.objectContaining({ code: 'R1C1', areaM2: 100 }), expect.objectContaining({ code: 'R1C2', areaM2: 70 }),
    ])
  })

  describe('a reload', () => {
    const at = (total: number, over: Partial<DeckLayout> = {}) => (
      <AntApp><input aria-label="ô nhập bên cạnh" />
        <DeckEditor deck={deck} layout={layoutOf(deck, { qtyMode: 'manual', totalQty: total, ...over })} />
      </AntApp>
    )

    it('keeps the edits made since the save that caused it', async () => {
      const reload = deferred<typeof CELLS>()
      listLayoutCells.mockReset().mockResolvedValueOnce(CELLS).mockReturnValueOnce(reload.promise)
      const view = renderInApp(deck, { qtyMode: 'manual', totalQty: 200 })
      await arm()
      await screen.findByRole('button', { name: 'chọn R1C1' })
      press('p')
      view.rerender(at(250))
      await waitFor(() => expect(listLayoutCells).toHaveBeenCalledTimes(2))
      expect(drawShape()).toBe(true)
      await act(async () => reload.resolve(CELLS))
      expect(codes()).toEqual(['R1C1', 'R1C2', 'X1'])
    })

    it('shares the kept edits out of the new total', async () => {
      const cells = [{ ...CELLS[0], qtyManual: false }]
      listLayoutCells.mockReset().mockResolvedValue(cells)
      const view = renderInApp(deck, { qtyMode: 'even', totalQty: 100 })
      await arm()
      await screen.findByRole('button', { name: 'chọn R1C1' })
      press('p')
      drawShape()
      view.rerender(at(300, { qtyMode: 'even' }))
      await waitFor(() => expect(screen.getByText('300,00')).toBeInTheDocument())
      expect(codes()).toEqual(['R1C1', 'X1'])
    })

    it.each(['even', 'area'] as const)('reads again before a save pressed while the total has just changed (%s)', async (qtyMode) => {
      const half = [{ ...CELLS[0], w: 0.2, h: 0.2, areaM2: 50, qtyManual: false }, { ...CELLS[1], w: 0.2, h: 0.2, areaM2: 50, qtyManual: false }]
      listLayoutCells.mockReset().mockResolvedValueOnce(half).mockReturnValueOnce(deferred<typeof half>().promise)
        .mockResolvedValue(half.map((c) => ({ ...c, areaM2: 100 })))
      const view = renderInApp(deck, { qtyMode, totalQty: 100 })
      await screen.findByRole('button', { name: 'chọn R1C1' })
      view.rerender(at(200, { qtyMode }))
      await waitFor(() => expect(listLayoutCells).toHaveBeenCalledTimes(2))
      await userEvent.click(saveButton())
      await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
      expect(saveLayoutCells.mock.calls[0][1].map((c: { areaM2: number }) => c.areaM2)).toEqual([100, 100])
    })

    it('does not write what a dialog opened before the total changed holds', async () => {
      const bay = (areaM2: number) => [{ ...CELLS[0], w: 0.2, h: 0.2, areaM2, qtyManual: false }]
      zoneImpactOf.mockResolvedValue([{ zoneId: 'z1', zoneName: 'Zone 1', cellCodes: ['R9C9'] }])
      listLayoutCells.mockReset().mockResolvedValue(bay(100))
      const view = renderInApp(deck, { qtyMode: 'area', totalQty: 100 })
      await screen.findByRole('button', { name: 'chọn R1C1' })
      await userEvent.click(saveButton())
      const confirm = await screen.findByRole('button', { name: 'Vẫn lưu' })
      listLayoutCells.mockResolvedValue(bay(300))
      view.rerender(at(300, { qtyMode: 'area' }))
      await userEvent.click(confirm)
      await waitFor(() => expect(toastText()).toMatch(/vừa thay đổi nên chưa lưu/))
      expect(saveLayoutCells).not.toHaveBeenCalled()
      zoneImpactOf.mockResolvedValue([])
      await waitFor(() => expect(saveButton()).toBeEnabled())
      await userEvent.click(saveButton())
      await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
      expect(saveLayoutCells.mock.calls[0][1].map((c: { areaM2: number }) => c.areaM2)).toEqual([300])
    })

    it('does not write what was worked out before a total that changed during the save', async () => {
      const half = (areaM2: number) => [{ ...CELLS[0], w: 0.2, h: 0.2, areaM2, qtyManual: false }]
      const zones = deferred<object[]>()
      zoneImpactOf.mockReturnValueOnce(zones.promise)
      listLayoutCells.mockReset().mockResolvedValue(half(100))
      const view = renderInApp(deck, { qtyMode: 'area', totalQty: 100 })
      await screen.findByRole('button', { name: 'chọn R1C1' })
      await userEvent.click(saveButton())
      await waitFor(() => expect(zoneImpactOf).toHaveBeenCalled())
      view.rerender(at(300, { qtyMode: 'area' }))
      await act(async () => zones.resolve([]))
      await waitFor(() => expect(toastText()).toMatch(/vừa thay đổi nên chưa lưu/))
      expect(saveLayoutCells).not.toHaveBeenCalled()
      await waitFor(() => expect(saveButton()).toBeEnabled())
    })

    it('brings back no shares of the old total with redo', async () => {
      const bay = (areaM2: number) => [{ ...CELLS[0], w: 0.2, h: 0.2, areaM2, qtyManual: false }]
      listLayoutCells.mockReset().mockResolvedValueOnce(bay(100)).mockResolvedValue(bay(300))
      const view = renderInApp(deck, { qtyMode: 'even', totalQty: 100 })
      await arm()
      await screen.findByRole('button', { name: 'chọn R1C1' })
      press('p')
      drawShape()
      press('z', { metaKey: true })
      expect(codes()).toEqual(['R1C1'])
      view.rerender(at(300, { qtyMode: 'even' }))
      await waitFor(() => expect(listLayoutCells).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(screen.getByText('300,00')).toBeInTheDocument())
      press('z', { metaKey: true, shiftKey: true })
      expect(codes()).toEqual(['R1C1'])
    })

    // Bays drawn before the drawings had shares (0063) need not add up to the total: a save alone does not move them.
    it('leaves the stored quantities alone when nothing changed', async () => {
      const old = [{ ...CELLS[0], w: 0.2, h: 0.2, areaM2: 48, qtyManual: false }, { ...CELLS[1], w: 0.2, h: 0.2, areaM2: 48, qtyManual: false }]
      listLayoutCells.mockReset().mockResolvedValue(old)
      renderInApp(deck, { qtyMode: 'area', totalQty: 100 })
      await screen.findByRole('button', { name: 'chọn R1C1' })
      await userEvent.click(saveButton())
      await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
      expect(saveLayoutCells.mock.calls[0][1].map((c: { areaM2: number }) => c.areaM2)).toEqual([48, 48])
    })

    it('still takes the database\'s set when nothing is unsaved', async () => {
      listLayoutCells.mockReset().mockResolvedValueOnce(CELLS).mockResolvedValue([CELLS[0]])
      const view = renderInApp(deck, { qtyMode: 'manual', totalQty: 200 })
      await screen.findByRole('button', { name: 'chọn R1C2' })
      view.rerender(at(100))
      await waitFor(() => expect(codes()).toEqual(['R1C1']))
    })

    it('that was read before a save does not put the old set back after it', async () => {
      const stale = deferred<typeof CELLS>()
      const X1 = { id: 'x', code: 'X1', x: 0.6, y: 0.6, w: 0.2, h: 0.3, poly: TRIANGLE, areaM2: 0, qtyManual: true, stageId: null }
      listLayoutCells.mockReset().mockResolvedValueOnce(CELLS).mockReturnValueOnce(stale.promise)
        .mockResolvedValueOnce(CELLS).mockResolvedValue([...CELLS, X1])
      const view = renderInApp(deck, { qtyMode: 'manual', totalQty: 200 })
      await arm()
      await screen.findByRole('button', { name: 'chọn R1C1' })
      press('p')
      view.rerender(at(250))
      await waitFor(() => expect(listLayoutCells).toHaveBeenCalledTimes(2))
      drawShape()
      await userEvent.click(saveButton())
      await screen.findByText(/Đã lưu hình học ô · 3 ô/)
      await act(async () => stale.resolve(CELLS))
      await waitFor(() => expect(listLayoutCells).toHaveBeenCalledTimes(4))
      expect(codes()).toEqual(['R1C1', 'R1C2', 'X1'])
    })
  })

  describe('a re-read that fails after a good one', () => {
    const EVEN = [{ ...CELLS[0], qtyManual: false }]
    const at = (total: number, over: Partial<DeckLayout> = {}) => (
      <AntApp><DeckEditor deck={deck} layout={layoutOf(deck, { qtyMode: 'even', totalQty: total, ...over })} /></AntApp>
    )
    const STALE = /Chưa đọc lại được dữ liệu mới nhất của bản vẽ/
    const sent = () => saveLayoutCells.mock.calls[0][1].map((c: { code: string; areaM2: number }) => [c.code, c.areaM2])
    /** A shape drawn on a layout of 100, whose total then becomes 300 while the read of it fails. */
    const drawnThenLost = async ({ shape = true } = {}) => {
      listLayoutCells.mockReset().mockResolvedValueOnce(EVEN).mockRejectedValueOnce(new Error('Failed to fetch'))
        .mockResolvedValue(EVEN)
      const view = render(at(100))
      await arm()
      await screen.findByRole('button', { name: 'chọn R1C1' })
      press('p')
      if (shape) drawShape()
      view.rerender(at(300))
      expect(await screen.findByText(STALE)).toBeInTheDocument()
      return view
    }

    it('keeps the bays, and the next save reads again before it writes', async () => {
      await drawnThenLost()
      expect(codes()).toEqual(['R1C1', 'X1'])
      await userEvent.click(saveButton())
      await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
      // On the total read now, not on the 100 the shape was drawn under.
      expect(sent()).toEqual([['R1C1', 150], ['X1', 150]])
      expect(codes()).toEqual(['R1C1', 'X1'])
      await waitFor(() => expect(screen.queryByText(STALE)).toBeNull())
    })

    it('writes nothing while the read keeps failing, and still does not lock', async () => {
      await drawnThenLost()
      listLayoutCells.mockRejectedValueOnce(new Error('Failed to fetch'))
      await userEvent.click(saveButton())
      await waitFor(() => expect(toastText()).toMatch(STALE))
      expect(saveLayoutCells).not.toHaveBeenCalled()
      expect(codes()).toEqual(['R1C1', 'X1'])
      await userEvent.click(saveButton())
      await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
      expect(sent()).toEqual([['R1C1', 150], ['X1', 150]])
    })

    it('saves the set read now, not the old one on screen, when nothing was edited', async () => {
      await drawnThenLost({ shape: false })
      listLayoutCells.mockReset().mockResolvedValue([{ ...EVEN[0], code: 'N1', areaM2: 300 }])
      await userEvent.click(saveButton())
      await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
      expect(sent()).toEqual([['N1', 300]])
    })

    it('merges on what was read now: progress recorded meanwhile is disclosed', async () => {
      const two = CELLS.map((c) => ({ ...c, qtyManual: false }))
      listLayoutCells.mockReset().mockResolvedValueOnce(two).mockRejectedValueOnce(new Error('Failed to fetch'))
        .mockResolvedValue([two[0], { ...two[1], stageId: 'coat1' }])
      stagesOfTheWork.mockResolvedValue([{ id: 'coat1', seq: 1, name: 'Coat 1', color: '#1677ff', weight: 1 }])
      const view = render(at(100))
      await screen.findByRole('button', { name: 'chọn R1C1' })
      view.rerender(at(300))
      await screen.findByText(STALE)
      await selectAll()
      press('m')
      expect(await screen.findByRole('button', { name: 'Huỷ' })).toBeInTheDocument()
      expect(saveLayoutCells).not.toHaveBeenCalled()
    })

    it('does not write what an open disclosure holds: it was worked out before', async () => {
      zoneImpactOf.mockResolvedValue([{ zoneId: 'z1', zoneName: 'Zone 1', cellCodes: ['R9C9'] }])
      listLayoutCells.mockReset().mockResolvedValueOnce(EVEN).mockResolvedValueOnce(EVEN)
        .mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValue(EVEN)
      const view = render(at(100))
      await arm()
      await screen.findByRole('button', { name: 'chọn R1C1' })
      press('p')
      drawShape()
      await userEvent.click(saveButton())
      const confirm = await screen.findByRole('button', { name: 'Vẫn lưu' })
      view.rerender(at(300))
      await screen.findByText(STALE)
      await userEvent.click(confirm)
      await waitFor(() => expect(toastText()).toMatch(STALE))
      expect(saveLayoutCells).not.toHaveBeenCalled()
      expect(codes()).toEqual(['R1C1', 'X1'])
      zoneImpactOf.mockResolvedValue([])
      await waitFor(() => expect(saveButton()).toBeEnabled())
      await userEvent.click(saveButton())
      await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
    })

    it('is no lock after a refused save either', async () => {
      listLayoutCells.mockReset().mockResolvedValueOnce(EVEN).mockResolvedValueOnce(EVEN)
        .mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValue(EVEN)
      saveLayoutCells.mockRejectedValueOnce(new Error('Failed to fetch'))
      render(at(100))
      await arm()
      await screen.findByRole('button', { name: 'chọn R1C1' })
      press('p')
      drawShape()
      await userEvent.click(saveButton())
      await waitFor(() => expect(listLayoutCells).toHaveBeenCalledTimes(3))
      expect(codes()).toEqual(['R1C1', 'X1'])
      await userEvent.click(saveButton())
      await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(2))
      expect(await screen.findByText(/Đã lưu hình học ô · 2 ô/)).toBeInTheDocument()
    })
  })

  describe('the admin switches «Cho Giám sát tự vẽ ô» off under the GS\'s dialog', () => {
    const OFF = /Admin đã tắt «Cho Giám sát tự vẽ ô»/
    const at = (gsEdit: boolean) => (
      <AntApp>
        <DeckEditor deck={deck} mode="gs" layout={layoutOf(deck, { gsEdit, gsCeilingQty: 1000, qtyMode: 'manual' })} />
      </AntApp>
    )

    it('says so and saves nothing, keeps what is drawn, and saves again once it is back on', async () => {
      listLayoutCells.mockReset().mockResolvedValue(CELLS)
      const view = render(at(true))
      await arm()
      await screen.findByRole('button', { name: 'chọn R1C1' })
      press('p')
      drawShape()
      expect(screen.queryByText(OFF)).toBeNull()
      view.rerender(at(false))
      expect(await screen.findByText(OFF)).toBeInTheDocument()
      await waitFor(() => expect(listLayoutCells).toHaveBeenCalledTimes(2))
      expect(saveButton()).toBeDisabled()
      press('s', { metaKey: true })
      await waitFor(() => expect(toastText()).toMatch(OFF))
      expect(saveLayoutCells).not.toHaveBeenCalled()
      expect(codes()).toEqual(['R1C1', 'R1C2', 'X1'])
      view.rerender(at(true))
      await waitFor(() => expect(saveButton()).toBeEnabled())
      // The toast of the refused key press may still be there; the notice is not.
      await waitFor(() => expect(document.querySelector('.ant-alert')).toBeNull())
      await userEvent.click(saveButton())
      await waitFor(() => expect(saveLayoutCells).toHaveBeenCalledTimes(1))
      expect(saveLayoutCells.mock.calls[0][1]).toHaveLength(3)
    })

    it('keeps what is drawn when the save is what finds out, and tells the screen', async () => {
      const onRefused = vi.fn()
      listLayoutCells.mockReset().mockResolvedValue(CELLS)
      saveLayoutCells.mockRejectedValueOnce(new Error('Bạn không có quyền vẽ ô trên bản vẽ này'))
      renderInApp(deck, isGs('gs'), { mode: 'gs', onRefused })
      await arm()
      await screen.findByRole('button', { name: 'chọn R1C1' })
      press('p')
      drawShape()
      await userEvent.click(saveButton())
      await waitFor(() => expect(onRefused).toHaveBeenCalledTimes(1))
      expect(codes()).toEqual(['R1C1', 'R1C2', 'X1'])
    })

    // Drawings are not on realtime: on a tablet that never leaves the page nothing else asks again.
    it('asks the screen again from the notice, and says when that read failed', async () => {
      const onRefused = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false)
      listLayoutCells.mockReset().mockResolvedValue(CELLS)
      renderInApp(deck, layoutOf(deck, { gsEdit: false, qtyMode: 'manual' }), { mode: 'gs', onRefused })
      const again = await screen.findByRole('button', { name: 'Kiểm tra lại' })
      await userEvent.click(again)
      expect(onRefused).toHaveBeenCalledTimes(1)
      expect(toastText()).not.toMatch(/Chưa kiểm tra lại được/)
      await waitFor(() => expect(again).not.toHaveClass('ant-btn-loading'))
      await userEvent.click(again)
      await waitFor(() => expect(toastText()).toMatch(/Chưa kiểm tra lại được/))
      expect(onRefused).toHaveBeenCalledTimes(2)
    })
  })

  it.each([['gs', true], ['admin', false]] as const)(
    'counts points not closed yet as unsaved for the GS, whose dialog a tap beside it closes (%s)', async (mode, asks) => {
      const onDirtyChange = vi.fn()
      listLayoutCells.mockReset().mockResolvedValue(CELLS)
      renderInApp(deck, isGs(mode), { mode, onDirtyChange })
      await screen.findByRole('button', { name: 'chọn R1C1' })
      act(() => canvas.onPointsPending?.(true))
      expect(onDirtyChange).toHaveBeenLastCalledWith(asks)
      act(() => canvas.onPointsPending?.(false))
      expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    })
})

describe('DeckEditor: the quantity and unit of the deck\'s works (RV6-36)', () => {
  it('sums the bays under the quantity and unit it is given', async () => {
    renderInApp(deck, {}, { quantityLabel: 'Khối lượng', unit: 'tấn' })
    expect(await screen.findByText('Σ Khối lượng ô (tấn)')).toBeInTheDocument()
  })

  it('sums under Số lượng with no unit when the works disagree', async () => {
    renderInApp(deck, {}, { quantityLabel: 'Số lượng', unit: null })
    expect(await screen.findByText('Σ Số lượng ô')).toBeInTheDocument()
  })

  it('keeps Σ Diện tích ô (m²) when told nothing', async () => {
    renderInApp(deck)
    expect(await screen.findByText('Σ Diện tích ô (m²)')).toBeInTheDocument()
  })
})
