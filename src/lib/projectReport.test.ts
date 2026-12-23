import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlanImagePair } from '../domain/report'
import type { Cell, DeckLayout, Stage } from '../domain/types'
import { deckReportImages, planReportImages } from './projectReport'

const renderDeckDrawing = vi.hoisted(() => vi.fn())
const renderDeckPie = vi.hoisted(() => vi.fn())
const renderPlanDrawing = vi.hoisted(() => vi.fn())
const getDrawingUrl = vi.hoisted(() => vi.fn())
// jsdom has no canvas: the renderers are doubles that say what they were given.
vi.mock('../canvas/deckSnapshot', () => ({
  renderDeckDrawing: (...a: unknown[]) => renderDeckDrawing(...a),
  renderDeckPie: (...a: unknown[]) => renderDeckPie(...a),
  renderPlanDrawing: (...a: unknown[]) => renderPlanDrawing(...a),
}))
vi.mock('./decksApi', () => ({ getDrawingUrl: (p: string) => getDrawingUrl(p) }))
vi.mock('./progressApi', () => ({ listDeckEvents: vi.fn() }))
vi.mock('./zonesApi', () => ({ listDeckZones: vi.fn() }))
vi.mock('./reportXlsx', () => ({ buildReportWorkbook: vi.fn() }))

const STAGES: Stage[] = [{ id: 's1', seq: 1, name: 'Sơn', color: '#52c41a', weight: 1 }]
const STEPS = { stages: STAGES, layoutStages: undefined }
const layout = (id: string, seq: number, name: string, over: Partial<DeckLayout> = {}): DeckLayout => ({
  id, deckId: 'd1', seq, name, imagePath: `p1/d1/${id}.png`, imageW: 2000, imageH: 1000,
  drawingName: null, drawingPage: null, totalQty: 1000, qtyMode: 'area', gsEdit: false, gsCeilingQty: null, ...over,
})
const bay = (id: string, code: string, layoutId: string, areaM2: number): Cell => ({
  id, code, x: 0, y: 0, w: 0.5, h: 0.5, areaM2, stageId: 's1', layoutId,
})
// R1C1 on both faces: each picture must get its own layout's bays only.
const CELLS = [bay('a1', 'R1C1', 'L1', 400), bay('b1', 'R1C1', 'L2', 300)]

beforeEach(() => {
  renderDeckDrawing.mockReset().mockImplementation((url: string) => Promise.resolve(`DRAW:${url}`))
  renderDeckPie.mockReset().mockImplementation((total: number) => `PIE:${total}`)
  renderPlanDrawing.mockReset().mockImplementation((url: string) => Promise.resolve(`PLAN:${url}`))
  getDrawingUrl.mockReset().mockImplementation((p: string) => Promise.resolve(`https://x/${p}`))
})

describe('deckReportImages', () => {
  it('pictures each drawing of a deck of several, with its bays, its D_L and its name (R8-SAN-13)', async () => {
    const images = await deckReportImages(
      { layouts: [layout('L1', 1, 'Mặt trên'), layout('L2', 2, 'Mặt dưới', { totalQty: 600 })], imagePath: null, imageW: null, imageH: null },
      1600, CELLS, STEPS,
    )
    expect(images.drawingPng).toBeNull()
    expect(images.piePng).toBeNull()
    expect(images.layouts).toEqual([
      { layoutId: 'L1', name: 'Mặt trên', drawingPng: 'DRAW:https://x/p1/d1/L1.png', piePng: 'PIE:1000', drawingAspect: 0.5 },
      { layoutId: 'L2', name: 'Mặt dưới', drawingPng: 'DRAW:https://x/p1/d1/L2.png', piePng: 'PIE:600', drawingAspect: 0.5 },
    ])
    expect(renderDeckDrawing.mock.calls.map((c) => (c[3] as Cell[]).map((x) => x.id))).toEqual([['a1'], ['b1']])
  })

  it('draws and measures each drawing in its own steps (0065)', async () => {
    const bottom = [{ ...STAGES[0], id: 't1', color: '#722ed1' }]
    await deckReportImages(
      { layouts: [layout('L1', 1, 'Mặt trên'), layout('L2', 2, 'Mặt dưới')], imagePath: null, imageW: null, imageH: null },
      2000, CELLS, { stages: STAGES, layoutStages: new Map([['L1', STAGES], ['L2', bottom]]) },
    )
    expect(renderDeckDrawing.mock.calls.map((c) => c[4])).toEqual([STAGES, bottom])
    expect(renderDeckPie.mock.calls.map((c) => c[2])).toEqual([STAGES, bottom])
  })

  it('pictures a deck of one drawing from its layout\'s image, as one deck picture', async () => {
    // A deck created in 5.0.0 has no legacy image: its layout's is the picture.
    const images = await deckReportImages(
      { layouts: [layout('L1', 1, 'Bản vẽ 1')], imagePath: null, imageW: null, imageH: null }, 1000, [CELLS[0]], STEPS,
    )
    expect(images).toEqual({ drawingPng: 'DRAW:https://x/p1/d1/L1.png', piePng: 'PIE:1000', drawingAspect: 0.5 })
  })

  it('reads the legacy drawing of a deck read without layouts, as 4.1.0 did', async () => {
    const images = await deckReportImages({ imagePath: 'p1/d1.png', imageW: 1000, imageH: 800 }, 1000, [CELLS[0]], STEPS)
    expect(images).toEqual({ drawingPng: 'DRAW:https://x/p1/d1.png', piePng: 'PIE:1000', drawingAspect: 0.8 })
  })

  it('keeps the numbers when a drawing cannot be fetched', async () => {
    getDrawingUrl.mockRejectedValue(new Error('403'))
    const images = await deckReportImages(
      { layouts: [layout('L1', 1, 'Bản vẽ 1')], imagePath: null, imageW: null, imageH: null }, 1000, [CELLS[0]], STEPS,
    )
    expect(images.drawingPng).toBeNull()
    expect(images.piePng).toBe('PIE:1000')
  })
})

describe('planReportImages', () => {
  const pair = (over: Partial<PlanImagePair> = {}): PlanImagePair => ({
    deckId: 'd1', workId: 'w1', deckName: 'Helideck', workName: 'Sơn', lastStage: STAGES[0], stages: STAGES,
    cells: CELLS, zones: [], zoneColors: {}, ...over,
  })
  const SOURCE = { layouts: [layout('L1', 1, 'Mặt trên'), layout('L2', 2, 'Mặt dưới', { imageW: 1000, imageH: 1000 })], imagePath: null, imageW: null, imageH: null }

  it('draws a layout\'s plan on that layout\'s image and names the layout in the title deck', async () => {
    const images = await planReportImages(
      [pair({ layoutId: 'L2', layoutName: 'Mặt dưới', cells: [CELLS[1]] })], () => SOURCE,
    )
    expect(images).toEqual([{
      deckName: 'Helideck · Mặt dưới', workName: 'Sơn', lastStageName: 'Sơn', png: 'PLAN:https://x/p1/d1/L2.png', aspect: 1,
    }])
  })

  it('draws a deck of one drawing on its only layout, titled with the deck alone', async () => {
    const one = { layouts: [layout('L1', 1, 'Bản vẽ 1')], imagePath: null, imageW: null, imageH: null }
    const images = await planReportImages([pair()], () => one)
    expect(images).toEqual([{
      deckName: 'Helideck', workName: 'Sơn', lastStageName: 'Sơn', png: 'PLAN:https://x/p1/d1/L1.png', aspect: 0.5,
    }])
  })

  it('leaves out a pair whose drawing is missing or fails to render', async () => {
    renderPlanDrawing.mockResolvedValueOnce(null)
    const none = { imagePath: null, imageW: null, imageH: null }
    expect(await planReportImages([pair(), pair()], (id) => (id === 'd1' ? none : undefined))).toEqual([])
    expect(await planReportImages([pair({ layoutId: 'L1', layoutName: 'Mặt trên' })], () => SOURCE)).toEqual([])
  })
})
