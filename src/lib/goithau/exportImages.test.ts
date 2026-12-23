import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP } from '../../domain/goithau/__fixtures__/dailyRp'
import { buildItemTree } from '../../domain/goithau/tree'
import type { GtDrawing, GtPackageData, GtZone } from '../../domain/goithau/types'
import { DRAWING_NO_IMAGE, DRAWING_UNPAINTABLE, exportDrawings, gtDrawingImages } from './exportImages'

const NODES = buildItemTree(DAILY_RP.items)
const URLS = { 'dr-1': 'https://storage.test/dr-1.png' }

/** A fillRect or strokeRect as the context saw it: its style and alpha at the time. */
interface Op { op: 'fill' | 'stroke'; style: unknown; alpha: number; rect: number[]; path?: number[][]; join?: string }

/*
  jsdom has no canvas and never loads an image: both are stubbed. The context
  records every rectangle with the style and alpha it was painted in, so the
  picture's colours are asserted without a real canvas.
*/
let ops: Op[]
let drawn: unknown[][]
let clips: unknown[]
let dataUrl: () => string
let failing: Set<string>
/** URLs whose image never answers (neither load nor error). */
let hanging: Set<string>
let encode: ReturnType<typeof vi.fn<(...a: unknown[]) => void>>
const PATTERN = { pattern: 'hatch' }

class FakeImage {
  crossOrigin: string | null = null
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  set src(url: string) {
    if (hanging.has(url)) return
    queueMicrotask(() => (failing.has(url) ? this.onerror?.() : this.onload?.()))
  }
}

beforeEach(() => {
  ops = []
  drawn = []
  clips = []
  failing = new Set()
  hanging = new Set()
  dataUrl = () => 'data:image/jpeg;base64,SlBH'
  vi.stubGlobal('Image', FakeImage)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function () {
    let path: number[][] = []
    let closed = false
    const ctx = {
      fillStyle: '' as unknown,
      strokeStyle: '' as unknown,
      globalAlpha: 1,
      lineWidth: 1,
      lineJoin: 'miter',
      fillRect: (...rect: number[]) => ops.push({ op: 'fill', style: ctx.fillStyle, alpha: ctx.globalAlpha, rect }),
      strokeRect: (...rect: number[]) => ops.push({ op: 'stroke', style: ctx.strokeStyle, alpha: ctx.globalAlpha, rect }),
      drawImage: (...a: unknown[]) => drawn.push(a),
      createPattern: () => PATTERN,
      beginPath: () => {
        path = []
        closed = false
      },
      moveTo: (...p: number[]) => { path.push(p) },
      lineTo: (...p: number[]) => { path.push(p) },
      closePath: () => { closed = true },
      fill: () => ops.push({ op: 'fill', style: ctx.fillStyle, alpha: ctx.globalAlpha, rect: [], path }),
      // The hatch tile strokes open lines on a canvas of its own: not the picture's.
      stroke: () => { if (closed) ops.push({ op: 'stroke', style: ctx.strokeStyle, alpha: ctx.globalAlpha, rect: [], path, join: ctx.lineJoin }) },
      clip: () => clips.push(path),
      save: () => {},
      restore: () => clips.push('restore'),
    }
    return ctx
  } as unknown as HTMLCanvasElement['getContext'])
  encode = vi.fn<(...a: unknown[]) => void>()
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation((...a: unknown[]) => {
    encode(...a)
    return dataUrl()
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const drawing = (over: Partial<GtDrawing>): GtDrawing => ({ ...DAILY_RP.drawings[0], ...over })
const zoneOn = (drawingId: string, code: string, itemId: string | null): GtZone => ({
  ...DAILY_RP.zones[0], id: `z-${drawingId}-${code}`, drawingId, code, itemId,
})

describe('exportDrawings (R8-XLS-2)', () => {
  it('lists each drawing holding a zones-mode item, titled «<tên bản vẽ> — <hạng mục>»', () => {
    expect(exportDrawings(DAILY_RP, NODES).map((d) => [d.drawing.id, d.title])).toEqual([
      ['dr-1', 'Mặt bằng tầng 1 — 1.1.1 Structure, 1.1.2 Truss Row'],
    ])
  })

  it('leaves out a drawing of percent items only, and keeps the drawings in their order', () => {
    const data: GtPackageData = {
      ...DAILY_RP,
      drawings: [
        drawing({ id: 'dr-3', seq: 3, name: 'Sàn tầng 3' }),
        ...DAILY_RP.drawings,
        drawing({ id: 'dr-0', seq: 0, name: 'Mái' }),
      ],
      items: DAILY_RP.items.map((i) => (i.id === 'it-truss' ? { ...i, drawingId: 'dr-0' } : i)),
      zones: [
        ...DAILY_RP.zones.filter((z) => z.itemId !== 'it-truss'),
        zoneOn('dr-0', 'T1', 'it-truss'),
        zoneOn('dr-3', 'F9', 'it-floor'),
      ],
    }
    expect(exportDrawings(data, buildItemTree(data.items)).map((d) => d.title)).toEqual([
      'Mái — 1.1.2 Truss Row',
      'Mặt bằng tầng 1 — 1.1.1 Structure',
    ])
  })
})

describe('gtDrawingImages (R8-XLS-2)', () => {
  it('paints the drawing as the Tiến độ canvas: step colours, percent bands, hatched unassigned zones', async () => {
    const [image] = await gtDrawingImages(DAILY_RP, NODES, URLS)
    expect(image).toEqual({
      title: 'Mặt bằng tầng 1 — 1.1.1 Structure, 1.1.2 Truss Row', jpeg: 'SlBH', aspect: 0.5,
    })
    // A JPEG on its white ground: a fraction of a PNG's size for a scanned drawing.
    expect(encode).toHaveBeenCalledWith('image/jpeg', 0.85)
    // White ground, then the drawing over the whole 1400 × 700 picture.
    expect(ops[0]).toEqual({ op: 'fill', style: '#ffffff', alpha: 1, rect: [0, 0, 1400, 700] })
    expect(drawn).toEqual([[expect.any(FakeImage), 0, 0, 1400, 700]])
    const fillOf = (x: number, y: number) => ops.slice(1).find((o) => o.op === 'fill' && o.rect[0] === x && o.rect[1] === y)
    // S1 reached Final (violet), at 45 % as the canvas fills a step.
    expect(fillOf(0, 0)).toEqual({ op: 'fill', style: '#722ed1', alpha: 0.45, rect: [0, 0, 140, 70] })
    // S4 has not started: the canvas's plain fill, opaque.
    expect(fillOf(420, 0)).toEqual({ op: 'fill', style: '#0000000A', alpha: 1, rect: [420, 0, 140, 70] })
    // Every zone keeps the canvas's red outline.
    expect(ops.filter((o) => o.op === 'stroke')).toHaveLength(8)
    expect(ops.find((o) => o.op === 'stroke')).toMatchObject({ style: '#FF000099', rect: [0, 0, 140, 70] })
    // F1 (Floor CD 80/60/40/20 %): four bands of a fifth of the zone, the most advanced step first.
    const near = (a: number, b: number) => Math.abs(a - b) < 1e-9
    const bands = ops.filter((o) => o.op === 'fill' && near(o.rect[1], 280) && near(o.rect[2], 28))
    expect(bands.map((o) => [o.style, o.alpha, o.rect[0]])).toEqual([
      ['#1677ff', 0.45, 0], ['#52c41a', 0.45, expect.closeTo(28, 9)], ['#bfbfbf', 0.45, expect.closeTo(56, 9)],
      ['#fadb14', 0.45, expect.closeTo(84, 9)],
    ])
    // U1 (no item) is hatched.
    expect(ops.filter((o) => o.style === PATTERN).map((o) => o.rect)).toEqual([[700, 350, 140, 70]])
  })

  it('paints a zone drawn free by its shape: fill, outline, hatch, and bands cut to it (R9B-SHAPE)', async () => {
    const poly: [number, number][] = [[0, 0], [0.1, 0], [0, 0.1]]
    const outline = [[0, 0], [expect.closeTo(140, 9), 0], [0, expect.closeTo(70, 9)]]
    const only = (code: string) => ({
      ...DAILY_RP, zones: DAILY_RP.zones.map((z) => (z.code === code ? { ...z, x: 0, y: 0, w: 0.1, h: 0.1, poly } : z)),
    })
    await gtDrawingImages(only('U1'), NODES, URLS)
    expect(ops.filter((o) => o.path)).toEqual([
      { op: 'fill', style: '#0000000A', alpha: 1, rect: [], path: outline },
      { op: 'stroke', style: '#FF000099', alpha: 1, rect: [], path: outline, join: 'round' },
      { op: 'fill', style: PATTERN, alpha: 1, rect: [], path: outline },
    ])
    expect(clips).toEqual([])
    ops = []
    await gtDrawingImages(only('F1'), NODES, URLS)
    expect(clips).toEqual([outline, 'restore'])
    // F1's four fifths, each a fifth of the triangle's area: the last one ends where a fifth is left.
    const strips = ops.filter((o) => o.op === 'fill' && o.alpha === 0.45 && ['#1677ff', '#52c41a', '#bfbfbf', '#fadb14'].includes(String(o.style)) && o.rect[1] === 0 && o.rect[3] === 70)
    const ends = [0.2, 0.4, 0.6, 0.8].map((part) => 140 * (1 - Math.sqrt(1 - part)))
    expect(strips.slice(-4).map((o) => o.rect[0] + o.rect[2])).toEqual(ends.map((x) => expect.closeTo(x, 6)))
  })

  it('a drawing the browser cannot load or read back (CORS) has no picture, «Không tải được bản vẽ»', async () => {
    failing.add(URLS['dr-1'])
    expect(await gtDrawingImages(DAILY_RP, NODES, URLS)).toEqual([{
      title: 'Mặt bằng tầng 1 — 1.1.1 Structure, 1.1.2 Truss Row', jpeg: null, note: DRAWING_UNPAINTABLE,
    }])
    failing.clear()
    dataUrl = () => { throw new DOMException('Tainted canvases may not be exported.', 'SecurityError') }
    expect((await gtDrawingImages(DAILY_RP, NODES, URLS))[0]).toMatchObject({ jpeg: null, note: 'Không tải được bản vẽ' })
    // A canvas too big for the browser encodes to an empty data URL.
    dataUrl = () => 'data:,'
    expect((await gtDrawingImages(DAILY_RP, NODES, URLS))[0]).toMatchObject({ jpeg: null, note: DRAWING_UNPAINTABLE })
  })

  it('a drawing without a signed URL is not painted either', async () => {
    expect((await gtDrawingImages(DAILY_RP, NODES, {}))[0]).toMatchObject({ jpeg: null, note: DRAWING_UNPAINTABLE })
    expect(drawn).toEqual([])
  })

  it('a drawing without an image says so, as the Tổng quan tile', async () => {
    const data = { ...DAILY_RP, drawings: [drawing({ imagePath: null, imageW: null, imageH: null })] }
    expect(await gtDrawingImages(data, NODES, URLS)).toEqual([{
      title: 'Mặt bằng tầng 1 — 1.1.1 Structure, 1.1.2 Truss Row', jpeg: null, note: DRAWING_NO_IMAGE,
    }])
    expect(DRAWING_NO_IMAGE).toBe('Bản vẽ chưa có ảnh')
  })

  it('gives up on an image that has not loaded after 15 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      hanging.add(URLS['dr-1'])
      let result: unknown = null
      void gtDrawingImages(DAILY_RP, NODES, URLS).then((r) => { result = r })
      await vi.advanceTimersByTimeAsync(14_999)
      expect(result).toBeNull()
      await vi.advanceTimersByTimeAsync(1)
      expect(result).toEqual([{
        title: 'Mặt bằng tầng 1 — 1.1.1 Structure, 1.1.2 Truss Row', jpeg: null, note: DRAWING_UNPAINTABLE,
      }])
      expect(drawn).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('draws a very tall drawing narrower, so the canvas stays under 16 million pixels', async () => {
    // 1 000 × 20 000: at 1 400 px wide the canvas would be 1 400 × 28 000 (39,2 M px).
    const data = { ...DAILY_RP, drawings: [drawing({ imageW: 1000, imageH: 20000 })] }
    const [image] = await gtDrawingImages(data, NODES, URLS)
    expect(drawn).toEqual([[expect.any(FakeImage), 0, 0, 894, 17880]])
    expect(894 * 17880).toBeLessThanOrEqual(16e6)
    expect(image).toMatchObject({ jpeg: 'SlBH', aspect: 20 })
  })
})
