import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DrawingCanvas } from './DrawingCanvas'
import { MIN_LABEL_FONT_SIZE } from './canvasView'
import type { Point } from '../domain/types'

// Simulates the one piece of Konva node state that the drag-clamp reset
// exists to guard: a dragged node's `.x()`/`.y()` report its position
// relative to where it was last explicitly set via `.position()` — Konva
// never reverts this on its own once a drag ends. `dragOffsets` tracks that
// leftover per node by name, so a second drag's `clientX`/`clientY` (the
// pointer's movement *during that gesture*) lands on top of whatever the
// previous drag left behind, exactly as real Konva would report it, unless
// the component calls `.position({ x: 0, y: 0 })` to clear it — which is
// what `positionSpy` lets the tests assert on directly, and what resetting
// `dragOffsets` models. This is a deliberately narrow, hand-built state
// model of one specific Konva behavior, not a claim of general Konva
// fidelity — see the task report for what it does and does not establish.
const { positionSpy, dragOffsets, STAGE_TRANSFORM } = vi.hoisted(() => ({
  positionSpy: vi.fn(),
  dragOffsets: new Map<string, { x: number; y: number }>(),
  // The stage's own pan and zoom, as the two pointer reads see it. Identity by
  // default so every existing test is unaffected; the band tests set it.
  STAGE_TRANSFORM: { x: 0, y: 0, scale: 1 },
}))

// `react-konva` renders to a canvas, which jsdom does not implement, so every
// Konva node is replaced by a plain `div` carrying its props as data
// attributes. `onClick` and `onDblClick` are wired to fire with the same
// event shape the real `Konva.KonvaEventObject` exposes — `{ evt }` holding
// the native mouse event for clicks, `{ target: { getStage() } }` for the
// stage's double-click — which is the only part of each event the component
// reads. Without the `{ evt }` wrapping the component's own `e.evt.shiftKey`
// read throws against a bare DOM event; see the RED run in the task report.
// A guide's drag end is wired to `onMouseUp` rather than the real `onDragEnd`:
// this jsdom version has no `DragEvent` constructor at all (confirmed via a
// standalone jsdom probe), so `fireEvent.dragEnd`'s `clientX`/`clientY` are
// silently dropped and the handler reads NaN. `mouseup` is not what Konva
// actually fires — Konva's own drag system runs on canvas pointer tracking,
// not HTML5 drag-and-drop, so nothing here is standing in for a jsdom gap
// Konva itself has — it is only the delivery vehicle this test uses to invoke
// the component's onDragEnd callback with test-controlled coordinates.
vi.mock('react-konva', () => {
  // The one shape of Konva event the component's pointer handlers read: a
  // target that can reach the stage's current pointer position. The crop
  // rubber-band and the guide-adding double-click both go through this.
  //
  // Both pointer reads are modelled, and they DISAGREE, which is the whole
  // point. Konva's `getPointerPosition` is the pointer in screen px relative to
  // the stage element; `getRelativePointerPosition` divides out the stage's own
  // transform. On a canvas that pans and zooms those are different points, and a
  // band drawn from the first lands nowhere near the cursor -- which is what the
  // admin recorded. STAGE_TRANSFORM below is the stand-in for a stage that has
  // been zoomed 2x and dragged; a test asserting the band's corner catches the
  // wrong read because the two answers cannot be confused.
  const konvaPointer = (domEvt: { clientX: number; clientY: number }) => ({
    target: {
      getStage: () => ({
        getPointerPosition: () => ({ x: domEvt.clientX, y: domEvt.clientY }),
        getRelativePointerPosition: () => ({
          x: (domEvt.clientX - STAGE_TRANSFORM.x) / STAGE_TRANSFORM.scale,
          y: (domEvt.clientY - STAGE_TRANSFORM.y) / STAGE_TRANSFORM.scale,
        }),
      }),
    },
    // Konva always hands the native event through as `evt`, and the component
    // reads the modifier keys off it to tell one gesture from another. A
    // stand-in without it does not just lose the modifiers -- the handler
    // throws on the first one it reads, and the gesture never starts.
    evt: domEvt,
  })
  const touchPointer = (domEvt: React.TouchEvent) => konvaPointer({
    clientX: domEvt.changedTouches[0].clientX, clientY: domEvt.changedTouches[0].clientY,
  })
  const clipOf = (clip: (ctx: unknown) => void) => {
    const calls: string[] = []
    clip({
      moveTo: (x: number, y: number) => calls.push(`M${x},${y}`),
      lineTo: (x: number, y: number) => calls.push(`L${x},${y}`),
      closePath: () => calls.push('Z'),
    })
    return calls.join(' ')
  }
  const node = (name: string) => (props: Record<string, unknown>) => (
    <div
      data-testid={`${name}:${String(props.name ?? '')}`}
      data-x={String(props.x ?? '')}
      data-y={String(props.y ?? '')}
      data-fill={String(props.fill ?? '')}
      data-opacity={String(props.opacity ?? '')}
      // width/height/hitFunc are read by the container-sizing and guide-grab-area
      // tests. jsdom has no canvas, so a hitFunc can only be observed as
      // "present"; what it actually paints is asserted on guideHitProfile in
      // canvasView.test.ts, which is where the geometry lives.
      data-width={String(props.width ?? '')}
      data-height={String(props.height ?? '')}
      data-hashitfunc={String(typeof props.hitFunc === 'function')}
      data-scalex={String(props.scaleX ?? '')}
      data-draggable={String(props.draggable ?? '')}
      data-text={String(props.text ?? '')}
      data-fontsize={String(props.fontSize ?? '')}
      data-dash={String(props.dash ?? '')}
      data-stroke={String(props.stroke ?? '')}
      // A guide's drawn extent -- the crop-clipping tests read the endpoints.
      data-points={Array.isArray(props.points) ? props.points.join(',') : ''}
      data-closed={String(props.closed ?? '')}
      // The outline a clipped group cuts its children to, as the calls its
      // clipFunc makes on Konva's context.
      data-clip={typeof props.clipFunc === 'function' ? clipOf(props.clipFunc as (ctx: unknown) => void) : ''}
      // `listening` cannot be observed behaviourally here: with react-konva
      // mocked away there is no hit graph, so a layer that swallows pointer
      // events looks identical to one that does not. Exposing the prop lets a
      // test at least discriminate the regression -- see the non-listening
      // layers test below for why that particular regression matters.
      data-listening={String(props.listening ?? '')}
      // Probes the stage's own drag clamp with a position far outside any
      // sane viewport, at the CURRENT width/height/zoom the component computed
      // -- not a hardcoded stand-in for them. This is what lets the pan tests
      // below assert the real clamped boundary numbers instead of only "a
      // dragBoundFunc was passed", which would still pass if it clamped to the
      // wrong bounds or used stale zoom.
      data-dragboundx={String(
        typeof props.dragBoundFunc === 'function'
          ? (props.dragBoundFunc as (p: { x: number; y: number }) => { x: number; y: number })({
              x: -5000,
              y: -5000,
            }).x
          : '',
      )}
      data-dragboundy={String(
        typeof props.dragBoundFunc === 'function'
          ? (props.dragBoundFunc as (p: { x: number; y: number }) => { x: number; y: number })({
              x: -5000,
              y: -5000,
            }).y
          : '',
      )}
      onClick={(domEvt: React.MouseEvent) =>
        (props.onClick as ((e: unknown) => void) | undefined)?.(konvaPointer(domEvt))
      }
      // A finger: Konva reports the touch itself, then a tap once it lifts (after a real drag it does not).
      onTouchStart={(e: React.TouchEvent) =>
        (props.onTouchStart as ((e: unknown) => void) | undefined)?.(touchPointer(e))
      }
      onTouchMove={(e: React.TouchEvent) =>
        (props.onTouchMove as ((e: unknown) => void) | undefined)?.(touchPointer(e))
      }
      onTouchEnd={(e: React.TouchEvent) => {
        (props.onTouchEnd as ((e: unknown) => void) | undefined)?.(touchPointer(e))
        ;(props.onTap as ((e: unknown) => void) | undefined)?.(touchPointer(e))
      }}
      onDoubleClick={(domEvt: React.MouseEvent) =>
        (props.onDblClick as ((e: unknown) => void) | undefined)?.(konvaPointer(domEvt))
      }
      onMouseDown={(domEvt: React.MouseEvent) =>
        (props.onMouseDown as ((e: unknown) => void) | undefined)?.(konvaPointer(domEvt))
      }
      onMouseMove={(domEvt: React.MouseEvent) =>
        (props.onMouseMove as ((e: unknown) => void) | undefined)?.(konvaPointer(domEvt))
      }
      onMouseEnter={() => (props.onMouseEnter as (() => void) | undefined)?.()}
      onMouseLeave={() => (props.onMouseLeave as (() => void) | undefined)?.()}
      /*
        Konva attaches its own listener and hands the handler a real WheelEvent
        as `e.evt`, so the double hands over the same shape -- and records the
        one decision the component makes about it.

        Recorded rather than read off the DOM event, because React registers
        `onWheel` passively: preventDefault on a React-dispatched wheel is a
        no-op in the browser AND in jsdom, so `defaultPrevented` would read
        false however the component behaved. Whether the canvas CLAIMS the
        gesture is the whole contract here -- at fit it must let the page scroll
        past it -- so the double reports it directly.
      */
      onWheel={(domEvt: React.WheelEvent) => {
        const el = domEvt.currentTarget as HTMLElement
        el.setAttribute('data-wheel-claimed', 'false')
        ;(props.onWheel as ((e: unknown) => void) | undefined)?.({
          evt: {
            deltaX: domEvt.deltaX,
            deltaY: domEvt.deltaY,
            ctrlKey: domEvt.ctrlKey,
            metaKey: domEvt.metaKey,
            preventDefault: () => el.setAttribute('data-wheel-claimed', 'true'),
          },
        })
      }}
      onMouseUp={(domEvt: React.MouseEvent) => {
        const nodeName = String(props.name ?? '')
        const leftover = dragOffsets.get(nodeName) ?? { x: 0, y: 0 }
        const x = leftover.x + domEvt.clientX
        const y = leftover.y + domEvt.clientY
        dragOffsets.set(nodeName, { x, y })
        ;(props.onDragEnd as ((e: unknown) => void) | undefined)?.({
          target: {
            x: () => x,
            y: () => y,
            position: (p: { x: number; y: number }) => {
              dragOffsets.set(nodeName, p)
              positionSpy(p)
            },
          },
        })
        // Distinct from onDragEnd above: the stage carries no onDragEnd, and a
        // guide carries no onMouseUp, so each node runs exactly one of the two
        // -- the crop gesture ends here, a guide drag ends above.
        ;(props.onMouseUp as ((e: unknown) => void) | undefined)?.(konvaPointer(domEvt))
      }}
    >
      {props.children as never}
    </div>
  )
  return {
    Stage: node('stage'), Layer: node('layer'), Rect: node('rect'), Group: node('group'),
    Line: node('line'), Image: node('image'), Text: node('text'),
  }
})

vi.mock('use-image', () => ({ default: () => [undefined, 'loaded'] }))

// jsdom implements no canvas, so the real factory returns null and the hatch
// layer renders nothing at all -- which would leave every assertion below
// passing against a component that never draws a hatch. The stub stands in for
// the tile a browser produces.
vi.mock('./hatchPattern', () => ({ createHatchPattern: () => ({ width: 8, height: 8 }) }))


const cells = [
  { code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 160 },
  { code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 160 },
]

beforeEach(() => {
  positionSpy.mockClear()
  dragOffsets.clear()
})

describe('DrawingCanvas', () => {

  it('renders one rect per cell', () => {
    render(
      <DrawingCanvas imageUrl="u" imageW={2000} imageH={1600} cells={cells} selectedCodes={[]} />,
    )
    expect(screen.getByTestId('rect:cell-R1C1')).toBeInTheDocument()
    expect(screen.getByTestId('rect:cell-R1C2')).toBeInTheDocument()
  })

  it('fills a cell with its assigned colour', () => {
    render(
      <DrawingCanvas
        imageUrl="u" imageW={2000} imageH={1600} cells={cells}
        selectedCodes={[]} cellColors={{ R1C1: '#52c41a' }}
      />,
    )
    expect(screen.getByTestId('rect:cell-R1C1')).toHaveAttribute('data-fill', '#52c41a')
  })

  it('renders a coloured cell at partial opacity so the drawing stays visible underneath', () => {
    render(
      <DrawingCanvas
        imageUrl="u" imageW={2000} imageH={1600} cells={cells}
        selectedCodes={[]} cellColors={{ R1C1: '#52c41a' }}
      />,
    )
    // Cells are filled at partial opacity, not solid — the beams and grid
    // labels underneath must stay readable through the overlay.
    expect(screen.getByTestId('rect:cell-R1C1')).toHaveAttribute('data-opacity', '0.45')
  })

  it('renders an unfilled cell at full opacity', () => {
    render(
      <DrawingCanvas imageUrl="u" imageW={2000} imageH={1600} cells={cells} selectedCodes={[]} />,
    )
    expect(screen.getByTestId('rect:cell-R1C1')).toHaveAttribute('data-opacity', '1')
  })

  it('keeps a selected cell\'s own stage colour and adds a selection overlay', () => {
    render(
      <DrawingCanvas
        imageUrl="u" imageW={2000} imageH={1600} cells={cells} selectedCodes={['R1C1']}
        cellColors={{ R1C1: '#52c41a' }}
      />,
    )
    // Selection is an overlay, not a fill swap: the cell keeps its own stage
    // colour so the information Phase 4's zone grouping depends on survives
    // selection.
    expect(screen.getByTestId('rect:cell-R1C1')).toHaveAttribute('data-fill', '#52c41a')
    // A selected cell gains a dedicated overlay node; an unselected one does not.
    expect(screen.getByTestId('rect:selection-R1C1')).toBeInTheDocument()
    expect(screen.queryByTestId('rect:selection-R1C2')).not.toBeInTheDocument()
  })

  it('reports a cell click with its code', async () => {
    const onCellClick = vi.fn()
    render(
      <DrawingCanvas
        imageUrl="u" imageW={2000} imageH={1600} cells={cells}
        selectedCodes={[]} onCellClick={onCellClick}
      />,
    )
    await userEvent.click(screen.getByTestId('rect:cell-R1C2'))
    expect(onCellClick).toHaveBeenCalledWith('R1C2', false)
  })

  it.each([
    ['metaKey', { metaKey: true }],
    ['ctrlKey', { ctrlKey: true }],
  ] as const)('reports additive=true when %s is held', (_name, modifier) => {
    const onCellClick = vi.fn()
    render(
      <DrawingCanvas
        imageUrl="u" imageW={2000} imageH={1600} cells={cells}
        selectedCodes={[]} onCellClick={onCellClick}
      />,
    )
    fireEvent.click(screen.getByTestId('rect:cell-R1C2'), modifier)
    expect(onCellClick).toHaveBeenCalledWith('R1C2', true)
  })

  it('lets a Shift-click alone: it is the tail of a band, not a selection', () => {
    // The browser fires a click after every drag, and Konva hands it to the
    // shape under the pointer. A Shift-band that ended over a bay was being
    // overwritten by that bay -- the band selected a block and the click
    // collapsed it to one, which read as "Shift-drag does not work".
    const onCellClick = vi.fn()
    render(
      <DrawingCanvas
        imageUrl="u" imageW={2000} imageH={1600} cells={cells}
        selectedCodes={[]} onCellClick={onCellClick}
      />,
    )
    fireEvent.click(screen.getByTestId('rect:cell-R1C2'), { shiftKey: true })
    expect(onCellClick).not.toHaveBeenCalled()
  })

  it('scales normalized coordinates to the rendered width', () => {
    render(
      <DrawingCanvas
        imageUrl="u" imageW={2000} imageH={1600} cells={cells}
        selectedCodes={[]}
      />,
    )
    // R1C2 sits at x = 0.5 of the fallback width: jsdom reports clientWidth 0, so the component falls back to FALLBACK_STAGE_WIDTH (900).
    expect(screen.getByTestId('rect:cell-R1C2')).toHaveAttribute('data-x', '450')
  })

  it('scales normalized coordinates to the rendered height', () => {
    // Height is derived (imageH * (width / imageW)), not passed directly, so
    // this exercises a different line than the width test above — it would
    // not fail if only the x-axis scaling broke.
    const cellsWithVerticalOffset = [{ code: 'R2C1', x: 0, y: 0.5, w: 1, h: 0.5, areaM2: 320 }]
    render(
      <DrawingCanvas
        imageUrl="u" imageW={2000} imageH={1600} cells={cellsWithVerticalOffset}
        selectedCodes={[]}
      />,
    )
    // height = imageH * (width / imageW) = 1600 * (900 / 2000) = 720 at the 900px fallback width; y = 0.5 * 720 = 360.
    expect(screen.getByTestId('rect:cell-R2C1')).toHaveAttribute('data-y', '360')
  })



  describe('container sizing', () => {
    // jsdom reports clientWidth 0 for every element and implements no
    // ResizeObserver, so both have to be installed per test. Both are restored
    // by the afterEach below -- leaving a global clientWidth of 640 behind would
    // silently retune every other test in this file.
    let restoreClientWidth: (() => void) | null = null

    const stubClientWidth = (px: number) => {
      const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true,
        get: () => px,
      })
      restoreClientWidth = () => {
        if (original) Object.defineProperty(HTMLElement.prototype, 'clientWidth', original)
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth
      }
    }

    afterEach(() => {
      restoreClientWidth?.()
      restoreClientWidth = null
      delete (globalThis as unknown as Record<string, unknown>).ResizeObserver
    })

    it('sizes the stage to its container instead of a fixed width', () => {
      // The defect: a 900px stage inside a 636px container, overflowing rather
      // than scaling. 640 is not 900, so this fails against the unfixed
      // component -- which is the whole point of stubbing a width at all.
      stubClientWidth(640)
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
        />,
      )
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-width', '640')
    })

    it('derives the height from the container width and the image aspect ratio', () => {
      stubClientWidth(640)
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
        />,
      )
      // 1600 * (640 / 2000) = 512. Catches a height that keeps scaling off the
      // old constant while only the width follows the container.
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-height', '512')
    })

    it('re-measures when the container is resized', () => {
      // A tablet rotation is the case this exists for. The double enforces the
      // one constraint that matters: the callback fires only when something
      // triggers it, and only for an element that was actually observed -- a
      // stub that called back immediately and unconditionally would let a
      // measure-once implementation pass.
      const observed: Element[] = []
      let trigger: (() => void) | null = null
      class FakeResizeObserver {
        constructor(callback: () => void) { trigger = callback }
        observe(el: Element) { observed.push(el) }
        disconnect() { trigger = null }
      }
      ;(globalThis as unknown as Record<string, unknown>).ResizeObserver = FakeResizeObserver

      stubClientWidth(640)
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
        />,
      )
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-width', '640')
      expect(observed).toHaveLength(1)

      restoreClientWidth?.()
      restoreClientWidth = null
      stubClientWidth(320)
      act(() => { trigger?.() })

      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-width', '320')
    })

    it('falls back to a usable width when the container measures zero', () => {
      // Every other test in this file relies on this fallback, so it is pinned
      // rather than left implicit.
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
        />,
      )
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-width', '900')
    })
  })


  describe('pan and zoom', () => {
    it('is off unless asked for, so the admin editor is unchanged', () => {
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
        />,
      )
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-draggable', 'false')
      expect(screen.queryByRole('button', { name: 'Phóng to' })).not.toBeInTheDocument()
    })

    it('makes the stage draggable and offers zoom controls when enabled', () => {
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]} panZoom
        />,
      )
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-draggable', 'true')
      expect(screen.getByRole('button', { name: 'Phóng to' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Thu nhỏ' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Vừa khung' })).toBeInTheDocument()
    })

    it('scrolls the drawing instead of zooming it, so a trackpad reads as a trackpad', async () => {
      // A two-finger swipe on a Mac trackpad, and an ordinary mouse wheel, both
      // arrive as a plain wheel event. Zooming on those made the drawing jump
      // scale every time the admin tried to look further down it.
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]} panZoom
        />,
      )
      const stage = screen.getByTestId('stage:drawing')
      fireEvent.click(screen.getByRole('button', { name: 'Phóng to' }))
      expect(screen.getByText('150%')).toBeInTheDocument()

      fireEvent.wheel(stage, { deltaY: 120, deltaX: 0 })
      // Still 150%: the gesture moved the viewport, it did not rescale it.
      expect(screen.getByText('150%')).toBeInTheDocument()
    })

    it('lets the page scroll past a drawing that is already fit to its frame', async () => {
      // At fit there is nowhere for the drawing to pan to, so swallowing the
      // wheel strands the reader: the pointer crosses the canvas on the way
      // down a long deck screen and the page simply stops moving, with nothing
      // on screen saying why.
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]} panZoom
        />,
      )
      const stage = screen.getByTestId('stage:drawing')
      fireEvent.wheel(stage, { deltaY: 120 })
      expect(stage).toHaveAttribute('data-wheel-claimed', 'false')
    })

    it('keeps the wheel once the drawing has somewhere to pan to', async () => {
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]} panZoom
        />,
      )
      fireEvent.click(screen.getByRole('button', { name: 'Phóng to' }))
      const stage = screen.getByTestId('stage:drawing')
      fireEvent.wheel(stage, { deltaY: 120 })
      expect(stage).toHaveAttribute('data-wheel-claimed', 'true')
    })

    it('zooms on a pinch, which is a wheel event carrying ctrlKey', async () => {
      // Every browser reports a trackpad pinch as wheel + ctrlKey. The same
      // event is what Ctrl/Cmd + wheel produces on a mouse, so one branch
      // serves both and the mouse user keeps a fast way to zoom.
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]} panZoom
        />,
      )
      const stage = screen.getByTestId('stage:drawing')
      fireEvent.wheel(stage, { deltaY: -120, ctrlKey: true })
      expect(screen.getByText('125%')).toBeInTheDocument()
    })

    it('lets the screen above own the zoom, so two lenses can share one', async () => {
      // Split view compares one coat against another. Two canvases free to sit
      // at different scales are not a comparison.
      const onZoomChange = vi.fn()
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]} panZoom zoom={2} onZoomChange={onZoomChange} showZoomControls={false}
        />,
      )
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-scalex', '2')
      // The controls are the parent's to render when it owns the value.
      expect(screen.queryByRole('button', { name: 'Phóng to' })).not.toBeInTheDocument()

      fireEvent.wheel(screen.getByTestId('stage:drawing'), { deltaY: -120, ctrlKey: true })
      expect(onZoomChange).toHaveBeenCalled()
    })

    it('zooms in by one step per press and caps at the maximum', async () => {
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]} panZoom
        />,
      )
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-scalex', '1')

      await userEvent.click(screen.getByRole('button', { name: 'Phóng to' }))
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-scalex', '1.5')

      // Seven more presses would reach 5 unclamped; MAX_ZOOM is 4.
      for (let i = 0; i < 7; i += 1) {
        await userEvent.click(screen.getByRole('button', { name: 'Phóng to' }))
      }
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-scalex', '4')
    })

    it('zooms out below fit-to-container by quarters, down to 25% (Rv7 item 5)', async () => {
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]} panZoom
        />,
      )
      const zoomOut = screen.getByRole('button', { name: 'Thu nhỏ' })
      const stage = screen.getByTestId('stage:drawing')
      await userEvent.click(zoomOut)
      expect(stage).toHaveAttribute('data-scalex', '0.75')
      expect(screen.getByText('75%')).toBeInTheDocument()
      await userEvent.click(zoomOut)
      expect(screen.getByText('50%')).toBeInTheDocument()
      await userEvent.click(zoomOut)
      expect(stage).toHaveAttribute('data-scalex', '0.25')
      expect(screen.getByText('25%')).toBeInTheDocument()
      // MIN_ZOOM: a fourth press does nothing.
      await userEvent.click(zoomOut)
      expect(stage).toHaveAttribute('data-scalex', '0.25')
    })

    it('centres the drawing below fit and locks the pan there', async () => {
      // At 50% the 450 x 360 drawing sits centred in its 900 x 720 frame; even
      // a drag target far off to the top-left lands it back in the centre.
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]} panZoom
        />,
      )
      await userEvent.click(screen.getByRole('button', { name: 'Thu nhỏ' }))
      await userEvent.click(screen.getByRole('button', { name: 'Thu nhỏ' }))
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-dragboundx', '225')
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-dragboundy', '180')
    })

    it('lets the page scroll past a drawing zoomed out below fit', async () => {
      // Smaller than its frame there is still nowhere to pan to.
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]} panZoom
        />,
      )
      await userEvent.click(screen.getByRole('button', { name: 'Thu nhỏ' }))
      const stage = screen.getByTestId('stage:drawing')
      fireEvent.wheel(stage, { deltaY: 120 })
      expect(stage).toHaveAttribute('data-wheel-claimed', 'false')
      expect(stage).toHaveAttribute('data-scalex', '0.75')
    })

    it('returns to fit-to-container', async () => {
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]} panZoom
        />,
      )
      await userEvent.click(screen.getByRole('button', { name: 'Phóng to' }))
      await userEvent.click(screen.getByRole('button', { name: 'Phóng to' }))
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-scalex', '2')

      await userEvent.click(screen.getByRole('button', { name: 'Vừa khung' }))
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-scalex', '1')

      // From below fit too: fit is 100%, not the minimum.
      await userEvent.click(screen.getByRole('button', { name: 'Thu nhỏ' }))
      await userEvent.click(screen.getByRole('button', { name: 'Vừa khung' }))
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-scalex', '1')
    })

    it('wires the current viewport size and zoom into the stage drag clamp, not stale or hardcoded ones', async () => {
      // jsdom reports clientWidth 0, so width falls back to 900 and height to
      // 1600 * (900 / 2000) = 720 -- the same numbers clampStagePan's own unit
      // tests use, so the boundary below is directly comparable to them.
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]} panZoom
        />,
      )
      // At fit-to-container zoom there is nothing off-screen, so even a wildly
      // out-of-range drag target ({-5000, -5000}) must clamp back to {0, 0}.
      // A test that only checked "a dragBoundFunc prop exists" would still
      // pass if it clamped to the wrong bounds entirely.
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-dragboundx', '0')
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-dragboundy', '0')

      const zoomIn = screen.getByRole('button', { name: 'Phóng to' })
      await userEvent.click(zoomIn)
      await userEvent.click(zoomIn)
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-scalex', '2')

      // At zoom 2 the content is 1800 x 1440 in the 900 x 720 viewport, so the
      // furthest the drawing may be dragged is -900 / -720 -- exactly the
      // clampStagePan(_, 900, 720, 2) case in canvasView.test.ts. Matching
      // those literals here proves the component feeds its real measured
      // size and live zoom state into the same function, not a copy of it.
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-dragboundx', '-900')
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-dragboundy', '-720')
    })

    it('zooms in on wheel-up by the finer wheel step', () => {
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]} panZoom
        />,
      )
      fireEvent.wheel(screen.getByTestId('stage:drawing'), { deltaY: -100, ctrlKey: true })
      // WHEEL_ZOOM_STEP is 0.25, finer than a button's 0.5 -- a pinch emits many
      // events per gesture, so a coarser step would overshoot fast.
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-scalex', '1.25')
    })

    it('is a no-op on wheel-down at the minimum zoom, not a drift past it', () => {
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]} panZoom
        />,
      )
      const stage = screen.getByTestId('stage:drawing')
      expect(stage).toHaveAttribute('data-scalex', '1')
      // A pinch zooms out below fit by the wheel step (Rv7 item 5)...
      fireEvent.wheel(stage, { deltaY: 100, ctrlKey: true })
      expect(stage).toHaveAttribute('data-scalex', '0.75')
      for (let i = 0; i < 5; i += 1) fireEvent.wheel(stage, { deltaY: 100, ctrlKey: true })
      // ...and clampZoom pins it at MIN_ZOOM. Paired with the wheel-up test
      // above, this shows the SAME handler reacts to input and still cannot be
      // pushed past the boundary.
      expect(stage).toHaveAttribute('data-scalex', '0.25')
    })

    it('is a no-op on wheel-up at the maximum zoom, not a drift past it', () => {
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]} panZoom
        />,
      )
      const stage = screen.getByTestId('stage:drawing')
      for (let i = 0; i < 20; i += 1) fireEvent.wheel(stage, { deltaY: -100, ctrlKey: true })
      expect(stage).toHaveAttribute('data-scalex', '4')
      fireEvent.wheel(stage, { deltaY: -100, ctrlKey: true })
      expect(stage).toHaveAttribute('data-scalex', '4')
    })

    it('ignores the wheel entirely when pan/zoom is off, so admin scrolling is unaffected', () => {
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
        />,
      )
      fireEvent.wheel(screen.getByTestId('stage:drawing'), { deltaY: -100 })
      expect(screen.getByTestId('stage:drawing')).toHaveAttribute('data-scalex', '1')
    })
  })

  describe('zone labels on the drawing (Feedback Rv3, item 4)', () => {
    // R1C1 is x 0..0.5, y 0..0.5 of a 900x720 stage; a box that size carries
    // the two lines comfortably.
    const zone = { id: 'z1', name: 'Zone (3)', range: '06/10 – 17/10', x: 0, y: 0, w: 0.5, h: 0.5 }

    it('names the zone and its dates on two lines, once, in its own box', () => {
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
          zoneLabels={[zone]}
        />,
      )
      expect(screen.getByTestId('group:zone-label-z1')).toBeInTheDocument()
      const text = within(screen.getByTestId('group:zone-label-z1')).getByTestId('text:')
      expect(text).toHaveAttribute('data-text', 'Zone (3)\n06/10 – 17/10')
    })

    it('draws the name alone for a zone with no dates', () => {
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
          zoneLabels={[{ ...zone, range: '' }]}
        />,
      )
      const text = within(screen.getByTestId('group:zone-label-z1')).getByTestId('text:')
      expect(text).toHaveAttribute('data-text', 'Zone (3)')
    })

    /*
      Rv7 item 4: a zone too narrow for its text used to lose its card
      altogether, and zooming never brought it back because the fit is sized
      unzoomed. Zone 3 on A3.4 is this shape: about 70 x 230 px at 100%, with a
      name longer than the zone is wide.
    */
    const narrow = {
      id: 'z3', name: 'Zone 3 — Tháo giáo', range: '27/12 – 01/01',
      x: 400 / 900, y: 200 / 720, w: 70 / 900, h: 230 / 720,
    }
    const cardOf = (id: string) => {
      const group = within(screen.getByTestId(`group:zone-label-${id}`))
      const rect = group.getByTestId('rect:')
      return {
        x: Number(rect.getAttribute('data-x')),
        y: Number(rect.getAttribute('data-y')),
        w: Number(rect.getAttribute('data-width')),
        h: Number(rect.getAttribute('data-height')),
        font: Number(group.getByTestId('text:').getAttribute('data-fontsize')),
      }
    }

    it('still names a zone too narrow for its text, at the smallest legible size', () => {
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
          zoneLabels={[narrow]}
        />,
      )
      const text = within(screen.getByTestId('group:zone-label-z3')).getByTestId('text:')
      expect(text).toHaveAttribute('data-text', 'Zone 3 — Tháo giáo\n27/12 – 01/01')
      const card = cardOf('z3')
      expect(card.font).toBe(MIN_LABEL_FONT_SIZE)
      // Sized to its text, so wider than the 70 px zone it names...
      expect(card.w).toBeGreaterThan(70)
      // ...and centred on that zone's box, not pinned to its left edge.
      expect(card.x + card.w / 2).toBeCloseTo(435)
      expect(card.y + card.h / 2).toBeCloseTo(315)
    })

    it('keeps a card that overhangs its zone inside the drawing', () => {
      // The same zone against the drawing's left and bottom edges: centred, the
      // card would start left of 0 and end below the drawing.
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
          zoneLabels={[{ ...narrow, x: 0, y: 715 / 720, h: 5 / 720 }]}
        />,
      )
      const card = cardOf('z3')
      expect(card.x).toBe(0)
      expect(card.y + card.h).toBeCloseTo(720)
    })

    it('names even a zone a few pixels across, rather than dropping it', () => {
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
          zoneLabels={[{ ...zone, w: 0.01, h: 0.005 }]}
        />,
      )
      expect(screen.getByTestId('group:zone-label-z1')).toBeInTheDocument()
      expect(cardOf('z1').font).toBe(MIN_LABEL_FONT_SIZE)
    })

    it('moves apart two overhanging cards that would cover each other', () => {
      // Two narrow neighbours: each card is wider than its own zone, so they
      // overlap even though the zones do not. The spread still runs after.
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
          zoneLabels={[narrow, { ...narrow, id: 'z4', name: 'Zone 4 — Tháo giáo', x: 470 / 900 }]}
        />,
      )
      const first = cardOf('z3')
      const second = cardOf('z4')
      expect(second.y).toBeGreaterThanOrEqual(first.y + first.h)
    })

    it('draws nothing at all when no zones are supplied', () => {
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
        />,
      )
      expect(screen.queryByTestId('group:zone-label-z1')).toBeNull()
    })

    it('moves a card that would cover an earlier one below it, text and all (QA F7)', () => {
      // Two zones over the same bays put both cards at the same centre, and
      // the first zone's name was unreadable under the second's.
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
          zoneLabels={[zone, { ...zone, id: 'z2', name: 'Zone (4)' }]}
        />,
      )
      const first = within(screen.getByTestId('group:zone-label-z1'))
      const second = within(screen.getByTestId('group:zone-label-z2'))
      const firstCard = first.getByTestId('rect:')
      const secondCard = second.getByTestId('rect:')
      const firstBottom = Number(firstCard.getAttribute('data-y')) + Number(firstCard.getAttribute('data-height'))
      expect(Number(secondCard.getAttribute('data-y'))).toBeGreaterThanOrEqual(firstBottom)
      // The text rides with its card rather than staying at the old centre.
      const cardShift = Number(secondCard.getAttribute('data-y')) - Number(firstCard.getAttribute('data-y'))
      const textShift = Number(second.getByTestId('text:').getAttribute('data-y'))
        - Number(first.getByTestId('text:').getAttribute('data-y'))
      expect(textShift).toBe(cardShift)
    })
  })

  describe('zone lens layers (Feedback Rv2)', () => {
    it('outlines a listed bay in its colour, dashed, and no other', () => {
      // Item 5: a planned bay that has not reached the coat is drawn as a
      // dashed frame in the zone colour, so the plan is visible before the
      // work starts. Unlisted bays get no frame at all.
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
          outlineColors={{ R1C1: '#eb2f96' }}
        />,
      )
      const outline = screen.getByTestId('rect:outline-R1C1')
      expect(outline).toHaveAttribute('data-stroke', '#eb2f96')
      expect(outline).toHaveAttribute('data-dash', '6,4')
      expect(screen.queryByTestId('rect:outline-R1C2')).toBeNull()
    })

    it('lets a lens override one bay\'s fill opacity and leaves the rest at the default', () => {
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
          cellColors={{ R1C1: '#eb2f96', R1C2: '#eb2f96' }}
          cellOpacities={{ R1C1: 0.18 }}
        />,
      )
      expect(screen.getByTestId('rect:cell-R1C1')).toHaveAttribute('data-opacity', '0.18')
      expect(screen.getByTestId('rect:cell-R1C2')).toHaveAttribute('data-opacity', '0.45')
    })

    it('reports the bay under the mouse, and null when it leaves', () => {
      // Item 7: the GS screen shows the zone under the pointer. Mouse only --
      // Konva fires no mouseenter for a touch, so a tablet never sees this.
      const onCellHover = vi.fn()
      render(
        <DrawingCanvas
          imageUrl="u" imageW={2000} imageH={1600} cells={cells}
          selectedCodes={[]}
          onCellHover={onCellHover}
        />,
      )
      fireEvent.mouseEnter(screen.getByTestId('rect:cell-R1C1'))
      expect(onCellHover).toHaveBeenLastCalledWith('R1C1')
      fireEvent.mouseLeave(screen.getByTestId('rect:cell-R1C1'))
      expect(onCellHover).toHaveBeenLastCalledWith(null)
    })
  })

  it('keeps the selection and plan layers out of the hit graph', () => {
    // The overlays draw on top of every cell. If either one listened, it would
    // absorb the tap that records progress -- and ticking a bay is the only
    // thing the GS screen does, so an overlay in front of it removes the app's
    // entire function while looking completely normal.
    //
    // Asserted as a prop rather than by clicking through the overlay: with
    // react-konva mocked there is no hit graph to click through, so a
    // behavioural test here would pass either way. Deliberately narrow, and on
    // the browser checklist for real verification.
    render(
      <DrawingCanvas
        imageUrl="i.png"
        imageW={100}
        imageH={100}
       
        cells={[{ code: 'R1C1', x: 0, y: 0, w: 1, h: 1, areaM2: 10 }]}
        selectedCodes={['R1C1']}
        zoneLabels={[{ id: 'z1', name: 'Zone (1)', range: '', x: 0, y: 0, w: 1, h: 1 }]}
      />,
    )
    expect(screen.getByTestId('layer:selection')).toHaveAttribute('data-listening', 'false')
    expect(screen.getByTestId('layer:plan')).toHaveAttribute('data-listening', 'false')
  })


  describe('drawing a bay and sweeping a band', () => {
    // The stage is 900 wide (jsdom measures 0, so the fallback applies) and
    // 720 tall (1600 * 900/2000), so 90,72 -> 450,432 is x 0.1 y 0.1 w 0.4 h 0.5.
    const boxProps = {
      imageUrl: 'u', imageW: 2000, imageH: 1600, cells, selectedCodes: [] as string[],
    }








    it('reports a drag as one bay when the screen is drawing bays', () => {
      // The same gesture, the other meaning. 90,72 -> 180,144 is a twentieth of
      // the drawing, which is a bay -- and well under the floor a crop has to
      // clear, so a mode that shared the crop's floor would refuse every bay.
      const onCellDraw = vi.fn()
      render(<DrawingCanvas {...boxProps} onCellDraw={onCellDraw} />)
      const stage = screen.getByTestId('stage:drawing')
      fireEvent.mouseDown(stage, { clientX: 90, clientY: 72 })
      fireEvent.mouseMove(stage, { clientX: 180, clientY: 144 })
      fireEvent.mouseUp(stage, { clientX: 180, clientY: 144 })
      expect(onCellDraw).toHaveBeenCalledWith({ x: 0.1, y: 0.1, w: 0.1, h: 0.1 }, true)
    })

    it('says whether the bay\'s edges are to snap: «Hút cạnh», the other way round while Alt is held', () => {
      const onCellDraw = vi.fn()
      const dragOut = (init: object) => {
        const stage = screen.getByTestId('stage:drawing')
        fireEvent.mouseDown(stage, { clientX: 90, clientY: 72 })
        fireEvent.mouseUp(stage, { clientX: 180, clientY: 144, ...init })
        return onCellDraw.mock.lastCall![1]
      }
      const view = render(<DrawingCanvas {...boxProps} onCellDraw={onCellDraw} />)
      expect(dragOut({})).toBe(true)
      expect(dragOut({ altKey: true })).toBe(false)
      view.rerender(<DrawingCanvas {...boxProps} onCellDraw={onCellDraw} snapEdges={false} />)
      expect(dragOut({})).toBe(false)
      expect(dragOut({ altKey: true })).toBe(true)
    })

    it('draws a bay with a finger too: the GS works on a tablet', () => {
      const onCellDraw = vi.fn()
      render(<DrawingCanvas {...boxProps} onCellDraw={onCellDraw} />)
      const stage = screen.getByTestId('stage:drawing')
      const at = (clientX: number, clientY: number) => ({ changedTouches: [{ clientX, clientY }] })
      fireEvent.touchStart(stage, at(90, 72))
      fireEvent.touchMove(stage, at(120, 100))
      expect(screen.getByTestId('rect:drag-band')).toBeInTheDocument()
      fireEvent.touchEnd(stage, at(180, 144))
      expect(onCellDraw).toHaveBeenCalledWith({ x: 0.1, y: 0.1, w: 0.1, h: 0.1 }, true)
    })

    it('does not select a cell with the gesture that drew a bay', () => {
      // Bays are drawn over the same pixels the existing bays occupy, so
      // without this the drag that adds a bay also selects whatever it started
      // on -- and the next tap on "Xoá ô đã chọn" takes that one away.
      const onCellClick = vi.fn()
      render(<DrawingCanvas {...boxProps} onCellClick={onCellClick} onCellDraw={vi.fn()} />)
      fireEvent.click(screen.getByTestId('rect:cell-R1C1'))
      expect(onCellClick).not.toHaveBeenCalled()
    })

    it('reports a Shift-drag as a band to select with', () => {
      // Armed by the modifier, gesture by gesture, rather than by a mode: it
      // costs nothing when the admin is not using it and takes nothing away
      // from whichever mode they are in.
      const onSelectDraw = vi.fn()
      render(<DrawingCanvas {...boxProps} onSelectDraw={onSelectDraw} />)
      const stage = screen.getByTestId('stage:drawing')
      fireEvent.mouseDown(stage, { clientX: 90, clientY: 72, shiftKey: true })
      fireEvent.mouseMove(stage, { clientX: 450, clientY: 432, shiftKey: true })
      fireEvent.mouseUp(stage, { clientX: 450, clientY: 432, shiftKey: true })
      expect(onSelectDraw).toHaveBeenCalledWith({ x: 0.1, y: 0.1, w: 0.4, h: 0.5 })
    })

    it('bands where the cursor is, on a stage that has been panned and zoomed', () => {
      // The admin's screen recording: with the canvas zoomed and dragged, a
      // Shift-drag selected a block a hand's width up and left of the pointer.
      // The band is drawn in STAGE coordinates while the pointer was being read
      // in SCREEN ones, so the two only agreed at zoom 1 with no pan -- which is
      // every canvas except this one.
      //
      // The mock's two pointer reads disagree by exactly this transform, so a
      // read of the wrong one cannot produce these numbers.
      STAGE_TRANSFORM.x = 100
      STAGE_TRANSFORM.y = 40
      STAGE_TRANSFORM.scale = 2
      try {
        const onSelectDraw = vi.fn()
        render(<DrawingCanvas {...boxProps} onSelectDraw={onSelectDraw} />)
        const stage = screen.getByTestId('stage:drawing')
        // Screen (280, 184) -> stage (90, 72); screen (1000, 904) -> (450, 432).
        // The same band the un-transformed test above describes.
        fireEvent.mouseDown(stage, { clientX: 280, clientY: 184, shiftKey: true })
        fireEvent.mouseMove(stage, { clientX: 1000, clientY: 904, shiftKey: true })
        fireEvent.mouseUp(stage, { clientX: 1000, clientY: 904, shiftKey: true })
        expect(onSelectDraw).toHaveBeenCalledWith({ x: 0.1, y: 0.1, w: 0.4, h: 0.5 })
      } finally {
        STAGE_TRANSFORM.x = 0
        STAGE_TRANSFORM.y = 0
        STAGE_TRANSFORM.scale = 1
      }
    })

    it('keeps the gesture it started as, even if the key is let go mid-drag', () => {
      // Reading the modifier again at the end would let a finger lifted early
      // turn a band into a crop -- replacing the deck's whole cell set with
      // whatever the band happened to cover.
      const onSelectDraw = vi.fn()
      render(<DrawingCanvas {...boxProps} onSelectDraw={onSelectDraw} />)
      const stage = screen.getByTestId('stage:drawing')
      fireEvent.mouseDown(stage, { clientX: 90, clientY: 72, shiftKey: true })
      fireEvent.mouseUp(stage, { clientX: 450, clientY: 432 })
      expect(onSelectDraw).toHaveBeenCalledTimes(1)
    })

    it('swallows the click a finished band leaves behind, even without Shift', () => {
      // The modifier can be let go before the mouse is, and then the trailing
      // click carries none -- so the Shift guard alone would miss it. Measured
      // on the real app, one drag is: mousedown, mousemove x3, mouseup, click.
      const onCellClick = vi.fn()
      const onSelectDraw = vi.fn()
      render(
        <DrawingCanvas {...boxProps} onCellClick={onCellClick} onSelectDraw={onSelectDraw} />,
      )
      const stage = screen.getByTestId('stage:drawing')
      fireEvent.mouseDown(stage, { clientX: 90, clientY: 72, shiftKey: true })
      fireEvent.mouseUp(stage, { clientX: 450, clientY: 432 })
      expect(onSelectDraw).toHaveBeenCalledTimes(1)

      fireEvent.click(screen.getByTestId('rect:cell-R1C1'))
      expect(onCellClick).not.toHaveBeenCalled()
    })

    it('says which gesture the drawing is waiting for with the pointer', () => {
      // The modes look alike: the same drawing, the same drag. The pointer is
      // the only thing on screen that says which one a drag is about to be.
      const plain = render(<DrawingCanvas {...boxProps} />)
      expect((plain.container.firstChild as HTMLElement).style.cursor).toBe('')
      plain.unmount()

      const drawing = render(<DrawingCanvas {...boxProps} onCellDraw={vi.fn()} />)
      expect((drawing.container.firstChild as HTMLElement).style.cursor).toBe('copy')
    })

    it('leaves the drawing clickable after nudging the pointer', () => {
      // The nudge that makes Chrome look at the pointer again turns
      // pointer-events off and on. Left off, the drawing takes no clicks at
      // all: no selecting a bay, no crop, no band -- and nothing on screen
      // would say why.
      const view = render(<DrawingCanvas {...boxProps} />)
      const container = view.container.firstChild as HTMLElement
      expect(container.style.pointerEvents).toBe('')

      view.rerender(<DrawingCanvas {...boxProps} onCellDraw={vi.fn()} />)
      expect(container.style.pointerEvents).toBe('')

      const onCellClick = vi.fn()
      view.rerender(<DrawingCanvas {...boxProps} onCellClick={onCellClick} />)
      expect(container.style.pointerEvents).toBe('')
      fireEvent.click(screen.getByTestId('rect:cell-R1C1'))
      expect(onCellClick).toHaveBeenCalled()
    })





    it('shows the band being dragged before it is committed', () => {
      render(<DrawingCanvas {...boxProps} onCellDraw={vi.fn()} />)
      const stage = screen.getByTestId('stage:drawing')
      fireEvent.mouseDown(stage, { clientX: 90, clientY: 72 })
      fireEvent.mouseMove(stage, { clientX: 450, clientY: 432 })
      // Without this the admin drags blind and finds out what they selected
      // only from the detection result.
      const band = screen.getByTestId('rect:drag-band')
      expect(band).toHaveAttribute('data-x', '90')
      expect(band).toHaveAttribute('data-width', '360')
      fireEvent.mouseUp(stage, { clientX: 450, clientY: 432 })
      expect(screen.queryByTestId('rect:drag-band')).not.toBeInTheDocument()
    })

    it('ignores a click that never became a drag', () => {
      render(<DrawingCanvas {...boxProps} />)
      const stage = screen.getByTestId('stage:drawing')
      fireEvent.mouseDown(stage, { clientX: 300, clientY: 200 })
      fireEvent.mouseUp(stage, { clientX: 300, clientY: 200 })
    })



  })

})

describe('Shift belongs to the band, not to the pan', () => {
  const props = {
    imageUrl: 'https://x/d.png',
    imageW: 1000,
    imageH: 800,
    cells: [{ code: 'R1C1', x: 0, y: 0, w: 0.5, h: 0.5, areaM2: 10 }],
    selectedCodes: [],
  }

  it('stops advertising a pan while Shift is down on a band-capable canvas', async () => {
    // The defect this replaces: with panZoom on, Konva's own stage drag started
    // first and swallowed every Shift-drag, so band-select was dead on the
    // progress screen while working fine in the deck editor (panZoom off).
    render(<DrawingCanvas {...props} panZoom onSelectDraw={vi.fn()} />)
    const stage = await screen.findByTestId('stage:drawing')
    expect(stage).toHaveAttribute('data-draggable', 'true')

    await act(async () => {
      fireEvent.keyDown(window, { key: 'Shift' })
    })
    expect(stage).toHaveAttribute('data-draggable', 'false')

    await act(async () => {
      fireEvent.keyUp(window, { key: 'Shift' })
    })
    expect(stage).toHaveAttribute('data-draggable', 'true')
  })

  it('releases the block when the window loses focus mid-key', async () => {
    // A Shift held as the window blurs never sends its keyup, and the canvas
    // would refuse to pan until the next press and release.
    render(<DrawingCanvas {...props} panZoom onSelectDraw={vi.fn()} />)
    const stage = await screen.findByTestId('stage:drawing')

    await act(async () => {
      fireEvent.keyDown(window, { key: 'Shift' })
    })
    expect(stage).toHaveAttribute('data-draggable', 'false')

    await act(async () => {
      fireEvent.blur(window)
    })
    expect(stage).toHaveAttribute('data-draggable', 'true')
  })

  it('leaves panning alone on a canvas with no band to draw', async () => {
    // Shift means nothing here, and a canvas that stopped panning on it would
    // be broken for a reason the user could not see.
    render(<DrawingCanvas {...props} panZoom />)
    const stage = await screen.findByTestId('stage:drawing')

    await act(async () => {
      fireEvent.keyDown(window, { key: 'Shift' })
    })
    expect(stage).toHaveAttribute('data-draggable', 'true')
  })
})

describe('DrawingCanvas hatching', () => {
  const CELLS = [
    { code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 10 },
    { code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 10 },
  ]

  const renderWith = (hatchedCodes?: string[]) =>
    render(
      <DrawingCanvas
        imageUrl="x.png"
        imageW={1000}
        imageH={800}
        cells={CELLS}
        selectedCodes={[]}
        cellColors={{ R1C1: '#C2410C', R1C2: '#C2410C' }}
        hatchedCodes={hatchedCodes}
      />,
    )

  it('hatches only the bays it was given', () => {
    // Both bays carry the same zone colour. Without the hatch, the drawing
    // cannot say which of them has reached the coat being looked at -- which
    // is the entire question the zone lens is asked.
    renderWith(['R1C1'])
    expect(screen.getByTestId('rect:hatch-R1C1')).toBeInTheDocument()
    expect(screen.queryByTestId('rect:hatch-R1C2')).toBeNull()
  })

  it('leaves the bay itself clickable underneath the hatch', () => {
    renderWith(['R1C1'])
    // The hatch is decoration over a control. If it swallowed the tap, a
    // foreman could record progress on a bay that is done but not on one that
    // is pending -- exactly backwards.
    expect(screen.getByTestId('layer:hatch')).toHaveAttribute('data-listening', 'false')
  })

  it('draws no hatch at all when nothing was passed', () => {
    renderWith()
    expect(screen.queryByTestId('rect:hatch-R1C1')).toBeNull()
  })

  it('positions the hatch exactly over its bay', () => {
    // A hatch offset from its fill reads as a third state.
    renderWith(['R1C2'])
    const hatch = screen.getByTestId('rect:hatch-R1C2')
    const cell = screen.getByTestId('rect:cell-R1C2')
    for (const attr of ['data-x', 'data-y', 'data-width', 'data-height']) {
      expect(hatch.getAttribute(attr)).toBe(cell.getAttribute(attr))
    }
  })
})

describe('DrawingCanvas note markers', () => {
  const CELLS = [
    { code: 'R1C1', x: 0, y: 0, w: 0.5, h: 1, areaM2: 10 },
    { code: 'R1C2', x: 0.5, y: 0, w: 0.5, h: 1, areaM2: 10 },
  ]

  it('flags only the bays that carry a note', () => {
    render(
      <DrawingCanvas
        imageUrl="x.png"
        imageW={1000}
        imageH={800}
        cells={CELLS}
        selectedCodes={[]}
        markedCodes={['R1C2']}
      />,
    )
    expect(screen.getByTestId('line:note-R1C2')).toBeInTheDocument()
    expect(screen.queryByTestId('line:note-R1C1')).toBeNull()
  })

  it('keeps the flag out of the way of the tap that opens it', () => {
    // The flag sits over the corner of a bay a foreman or an admin is about to
    // click. A listening layer here would eat that click on exactly the bays
    // that have something to say.
    render(
      <DrawingCanvas
        imageUrl="x.png"
        imageW={1000}
        imageH={800}
        cells={CELLS}
        selectedCodes={[]}
        markedCodes={['R1C2']}
      />,
    )
    expect(screen.getByTestId('layer:markers')).toHaveAttribute('data-listening', 'false')
  })

  it('draws no marker layer content when nothing is flagged', () => {
    render(
      <DrawingCanvas imageUrl="x.png" imageW={1000} imageH={800} cells={CELLS} selectedCodes={[]} />,
    )
    expect(screen.queryByTestId('line:note-R1C1')).toBeNull()
    expect(screen.queryByTestId('line:note-R1C2')).toBeNull()
  })
})

describe('DrawingCanvas progress bands', () => {
  // x 0.2..0.6 of the drawing, y 0.25..0.75. At the 900 px fallback width and a
  // 1000 x 800 image the stage is 900 x 720, so the cell is 360 px wide at x 180.
  const CELLS = [
    { code: 'Z1', x: 0.2, y: 0.25, w: 0.4, h: 0.5, areaM2: 10 },
    { code: 'Z2', x: 0.6, y: 0, w: 0.4, h: 1, areaM2: 10 },
  ]

  const renderWith = (cellBands?: Record<string, { color: string; fraction: number }[]>) =>
    render(
      <DrawingCanvas
        imageUrl="x.png"
        imageW={1000}
        imageH={800}
        cells={CELLS}
        selectedCodes={[]}
        cellBands={cellBands}
      />,
    )

  const attrs = (testId: string) => {
    const el = screen.getByTestId(testId)
    return ['data-x', 'data-y', 'data-width', 'data-height', 'data-fill', 'data-opacity']
      .map((a) => Number.isNaN(Number(el.getAttribute(a))) ? el.getAttribute(a) : Number(el.getAttribute(a)))
  }

  it('mounts no band layer at all for a caller that passes no bands', () => {
    // Every screen that existed before bands keeps the Konva tree it had.
    renderWith()
    expect(screen.queryByTestId('layer:bands')).toBeNull()
  })

  it('lays the bands left to right across their bay, at the coat fill opacity', () => {
    renderWith({ Z1: [{ color: '#fadb14', fraction: 0.5 }, { color: '#52c41a', fraction: 0.25 }] })
    const [x0, y0, w0, h0, fill0, op0] = attrs('rect:band-Z1-0')
    expect(x0).toBeCloseTo(180, 6)
    expect(y0).toBeCloseTo(180, 6)
    expect(w0).toBeCloseTo(180, 6)
    expect(h0).toBeCloseTo(360, 6)
    expect([fill0, op0]).toEqual(['#fadb14', 0.45])
    const [x1, y1, w1, h1, fill1] = attrs('rect:band-Z1-1')
    expect(x1).toBeCloseTo(360, 6)
    expect(y1).toBeCloseTo(180, 6)
    expect(w1).toBeCloseTo(90, 6)
    expect(h1).toBeCloseTo(360, 6)
    expect(fill1).toBe('#52c41a')
    expect(screen.queryByTestId('rect:band-Z2-0')).toBeNull()
  })

  it('sits right above the bays, out of the hit graph, so a tap still opens the bay', () => {
    renderWith({ Z1: [{ color: '#fadb14', fraction: 1 }] })
    const layers = screen.getAllByTestId(/^layer:/).map((l) => l.getAttribute('data-testid'))
    expect(layers.indexOf('layer:bands')).toBe(layers.indexOf('layer:cells') + 1)
    expect(screen.getByTestId('layer:bands')).toHaveAttribute('data-listening', 'false')
    // The bay underneath keeps its own plain fill and its click.
    expect(screen.getByTestId('rect:cell-Z1')).toHaveAttribute('data-fill', '#0000000A')
  })

  it('never starts a band outside its bay, whatever the fractions add up to', () => {
    renderWith({ Z2: [{ color: '#fadb14', fraction: 1.5 }, { color: '#52c41a', fraction: 0.2 }] })
    // Cell Z2 spans x 540..900; the running start is held at its right edge.
    expect(Number(screen.getByTestId('rect:band-Z2-1').getAttribute('data-x'))).toBeCloseTo(900, 6)
  })

  it('never lets a band run past its bay\'s right edge', () => {
    // Z1 spans x 180..540 (360 px). 0.8 fills 288 px; 0.5 would reach 666 px,
    // so it is cut to the 0.2 of the bay that is left: 72 px.
    renderWith({ Z1: [{ color: '#fadb14', fraction: 0.8 }, { color: '#52c41a', fraction: 0.5 }] })
    const [x0, , w0] = attrs('rect:band-Z1-0')
    expect(x0).toBeCloseTo(180, 6)
    expect(w0).toBeCloseTo(288, 6)
    const [x1, , w1] = attrs('rect:band-Z1-1')
    expect(x1).toBeCloseTo(468, 6)
    expect(w1).toBeCloseTo(72, 6)
  })

  it('ignores bands for a code the drawing does not hold', () => {
    renderWith({ GONE: [{ color: '#fadb14', fraction: 1 }] })
    expect(screen.getByTestId('layer:bands')).toBeEmptyDOMElement()
  })
})

describe('cells drawn free (R9B-SHAPE)', () => {
  const SHAPED = [
    cells[1],
    {
      code: 'X1', x: 0.1, y: 0.1, w: 0.4, h: 0.4, areaM2: 5,
      poly: [[0.1, 0.1], [0.5, 0.1], [0.5, 0.3], [0.3, 0.3], [0.3, 0.5], [0.1, 0.5]] as [number, number][],
    },
  ]
  // 900 × 720 px.
  const OUTLINE = [90, 72, 450, 72, 450, 216, 270, 216, 270, 360, 90, 360]
  const pointsOf = (id: string) => (screen.getByTestId(id).getAttribute('data-points') ?? '').split(',').map(Number)
  const near = (expected: number[]) => expected.map((v) => expect.closeTo(v, 6) as unknown as number)
  const draw = (props: Partial<Parameters<typeof DrawingCanvas>[0]> = {}) => render(
    <DrawingCanvas imageUrl="u" imageW={2000} imageH={1600} cells={SHAPED} selectedCodes={[]} {...props} />,
  )

  it('draws a polygon as a closed outline and keeps a rectangle a Rect', () => {
    draw({ cellColors: { X1: '#1677ff' } })
    expect(screen.getByTestId('rect:cell-R1C2')).toBeInTheDocument()
    expect(screen.queryByTestId('rect:cell-X1')).toBeNull()
    const line = screen.getByTestId('line:cell-X1')
    expect(pointsOf('line:cell-X1')).toEqual(near(OUTLINE))
    expect(line).toHaveAttribute('data-closed', 'true')
    expect(line).toHaveAttribute('data-fill', '#1677ff')
    expect(line).toHaveAttribute('data-opacity', '0.45')
    expect(line).toHaveAttribute('data-stroke', '#FF000099')
  })

  it('answers a click and the mouse as any bay', () => {
    const onCellClick = vi.fn()
    const onCellHover = vi.fn()
    draw({ onCellClick, onCellHover })
    fireEvent.click(screen.getByTestId('line:cell-X1'), { ctrlKey: true })
    expect(onCellClick).toHaveBeenCalledWith('X1', true)
    fireEvent.mouseEnter(screen.getByTestId('line:cell-X1'))
    expect(onCellHover).toHaveBeenCalledWith('X1')
  })

  it('hatches, outlines and selects the shape, not its box', () => {
    draw({ hatchedCodes: ['X1', 'R1C2'], outlineColors: { X1: '#0a0a0a' }, selectedCodes: ['X1'] })
    for (const id of ['hatch-X1', 'outline-X1', 'selection-X1']) {
      expect(pointsOf(`line:${id}`)).toEqual(near(OUTLINE))
      expect(screen.queryByTestId(`rect:${id}`)).toBeNull()
    }
    expect(screen.getByTestId('rect:hatch-R1C2')).toBeInTheDocument()
    expect(screen.getByTestId('line:outline-X1')).toHaveAttribute('data-dash', '6,4')
  })

  it('cuts the bands to the shape', () => {
    draw({ cellBands: { X1: [{ color: '#fadb14', fraction: 0.5 }], R1C2: [{ color: '#fadb14', fraction: 0.5 }] } })
    const clip = screen.getByTestId('group:bands-X1')
    // Half of the L's area, not of its width: 0,06 of its 0,12, reached at 0,15 of its 0,4.
    const band = within(clip).getByTestId('rect:band-X1-0')
    expect(Number(band.getAttribute('data-width'))).toBeCloseTo(0.15 * 900, 6)
    expect(clip.getAttribute('data-clip')).toMatch(/^M90,72 L450,72 .*Z$/)
    expect(screen.queryByTestId('group:bands-R1C2')).toBeNull()
  })

  it('flags a note on the shape\'s own top right corner', () => {
    draw({ markedCodes: ['X1'] })
    // The L reaches the corner of its box, so this is the flag a rectangle gets there.
    expect(pointsOf('line:note-X1')).toEqual(near([440, 72, 450, 72, 450, 82]))
  })
})

describe('drawing a shape point by point (R9B-SHAPE)', () => {
  // 900 x 720 as above: one hundredth of the drawing is 9 px across, 7.2 px down.
  const onShapeDraw = vi.fn((_points: Point[]) => true)
  const props = {
    imageUrl: 'u', imageW: 2000, imageH: 1600, selectedCodes: [] as string[], panZoom: true, onShapeDraw,
    cells: [{ code: 'R1C1', x: 0, y: 0, w: 0.2, h: 0.2, areaM2: 160 }],
  }
  const stage = () => screen.getByTestId('stage:drawing')
  let clock = 0
  /** A click at a hundredth of the drawing, a second after the last unless told otherwise. */
  const click = (x: number, y: number, init: object = {}, after = 1000) => {
    clock += after
    vi.setSystemTime(clock)
    fireEvent.click(stage(), { clientX: x * 9, clientY: y * 7.2, ...init })
  }
  const tap = (x: number, y: number, after = 1000) => {
    clock += after
    vi.setSystemTime(clock)
    fireEvent.touchEnd(stage(), { changedTouches: [{ clientX: x * 9, clientY: y * 7.2 }] })
  }
  /** The points down, in hundredths, as the outline shows them. */
  const down = () => screen.queryAllByTestId('rect:draw-point').map((n) => [
    Math.round((Number(n.dataset.x) / 9) * 10) / 10, Math.round((Number(n.dataset.y) / 7.2) * 10) / 10,
  ])
  const drawn = () => onShapeDraw.mock.lastCall![0].map(([x, y]) => [Math.round(x * 1000) / 10, Math.round(y * 1000) / 10])
  const key = (k: string, target: Element | Window = window) => fireEvent.keyDown(target, { key: k })
  const TRIANGLE = [[40, 40], [60, 40], [60, 70]]
  const place = (points = TRIANGLE) => points.forEach(([x, y]) => click(x, y))

  beforeEach(() => {
    clock = 1_000_000
    vi.useFakeTimers({ toFake: ['Date'] })
    onShapeDraw.mockReset().mockReturnValue(true)
  })
  afterEach(() => { vi.useRealTimers() })

  it('adds a point per click and closes on the first one', () => {
    render(<DrawingCanvas {...props} />)
    place()
    expect(down()).toEqual(TRIANGLE)
    expect(onShapeDraw).not.toHaveBeenCalled()
    click(40.5, 40.5)
    expect(onShapeDraw).toHaveBeenCalledTimes(1)
    expect(drawn()).toEqual(TRIANGLE)
    expect(down()).toEqual([])
  })

  it('takes the first point within the same reach on screen at any zoom', () => {
    // 1,5 hundredths across: 13,5 px at fit, 27 px at 200%, 6,75 px at 50%.
    const view = render(<DrawingCanvas {...props} zoom={2} />)
    place()
    click(41.5, 40)
    expect(onShapeDraw).not.toHaveBeenCalled()
    expect(down()).toHaveLength(4)
    view.unmount()
    render(<DrawingCanvas {...props} zoom={0.5} />)
    place()
    click(41.5, 40)
    expect(onShapeDraw).toHaveBeenCalledTimes(1)
  })

  it('closes on a double click, whose point is added once', () => {
    render(<DrawingCanvas {...props} />)
    click(40, 40)
    click(60, 40)
    click(60, 70)
    click(60, 70, {}, 150)
    expect(onShapeDraw).toHaveBeenCalledTimes(1)
    expect(drawn()).toEqual(TRIANGLE)
    // A double click on the first point: the second click starts nothing new.
    place()
    click(40, 40)
    click(40, 40, {}, 150)
    expect(onShapeDraw).toHaveBeenCalledTimes(2)
    expect(down()).toEqual([])
  })

  it('does nothing for a double click that starts a shape, beyond its one point', () => {
    render(<DrawingCanvas {...props} />)
    click(40, 40)
    click(40, 40, {}, 150)
    expect(down()).toEqual([[40, 40]])
    expect(onShapeDraw).not.toHaveBeenCalled()
  })

  it('keeps the points of a shape the screen refuses', () => {
    onShapeDraw.mockReturnValue(false)
    render(<DrawingCanvas {...props} />)
    place()
    key('Enter')
    expect(onShapeDraw).toHaveBeenCalledTimes(1)
    expect(down()).toEqual(TRIANGLE)
  })

  it('Enter closes, Backspace takes the last point back, Esc drops them all; none reaches the page', () => {
    const page = vi.fn()
    window.addEventListener('keydown', page)
    try {
      render(<DrawingCanvas {...props} />)
      place()
      key('Backspace')
      expect(down()).toEqual(TRIANGLE.slice(0, 2))
      click(60, 70)
      key('Enter')
      expect(drawn()).toEqual(TRIANGLE)
      place()
      key('Escape')
      expect(down()).toEqual([])
      // One Backspace too many must not delete the bays that are selected.
      key('Backspace')
      expect(page).not.toHaveBeenCalled()
      // With nothing down, Esc and Enter are the page's again.
      key('Escape')
      key('Enter')
      expect(page).toHaveBeenCalledTimes(2)
    } finally {
      window.removeEventListener('keydown', page)
    }
  })

  it('leaves the keys of a field, and of a dialog over the drawing, alone', () => {
    render(
      <>
        <input aria-label="ô nhập" />
        <div role="dialog"><button>trong hộp thoại</button></div>
        <DrawingCanvas {...props} />
      </>,
    )
    place()
    for (const target of [screen.getByLabelText('ô nhập'), screen.getByText('trong hộp thoại')]) {
      expect(key('Backspace', target)).toBe(true)
      expect(key('Escape', target)).toBe(true)
      expect(key('Enter', target)).toBe(true)
    }
    expect(down()).toEqual(TRIANGLE)
  })

  it('works inside a dialog, as the GS draws', () => {
    render(<div role="dialog"><button>nút khác</button><DrawingCanvas {...props} /></div>)
    place()
    expect(key('Escape', screen.getByText('nút khác'))).toBe(false)
    expect(down()).toEqual([])
  })

  it('draws with taps and three buttons, no keyboard', async () => {
    render(<DrawingCanvas {...props} />)
    const button = (name: string) => screen.getByRole('button', { name })
    expect(screen.getByText('Bấm từng điểm, bấm lại điểm đầu để khép hình')).toBeInTheDocument()
    for (const name of ['Xong', 'Bỏ điểm cuối', 'Huỷ']) expect(button(name)).toBeDisabled()
    TRIANGLE.forEach(([x, y]) => tap(x, y))
    tap(50, 90)
    fireEvent.click(button('Bỏ điểm cuối'))
    expect(down()).toEqual(TRIANGLE)
    fireEvent.click(button('Xong'))
    expect(drawn()).toEqual(TRIANGLE)
    tap(50, 50)
    fireEvent.click(button('Huỷ'))
    expect(down()).toEqual([])
    // Enter on one of its own buttons is that button's.
    tap(50, 50)
    expect(key('Enter', button('Huỷ'))).toBe(true)
    expect(down()).toEqual([[50, 50]])
  })

  it('counts a tap once when the browser sends a mouse click after it, and reaches wider for a finger', () => {
    render(<DrawingCanvas {...props} />)
    tap(40, 40)
    click(40, 40, {}, 300)
    expect(down()).toEqual([[40, 40]])
    tap(60, 40)
    tap(60, 70)
    // 18 px off the first point: past a mouse's reach, within a finger's.
    tap(42, 40)
    expect(onShapeDraw).toHaveBeenCalledTimes(1)
  })

  it('snaps each point as it is placed: to a corner, to an edge, not at all with Alt or «Hút cạnh» off', () => {
    const view = render(<DrawingCanvas {...props} />)
    click(20.5, 19.5)
    click(20.5, 10)
    click(20.5, 5, { altKey: true })
    expect(down()).toEqual([[20, 20], [20, 10], [20.5, 5]])
    view.rerender(<DrawingCanvas {...props} snapEdges={false} />)
    click(21, 15)
    click(21, 3, { altKey: true })
    expect(down().slice(3)).toEqual([[21, 15], [20, 3]])
  })

  it('closes when a click snaps onto the first point, further from it than the closing reach', () => {
    render(<DrawingCanvas {...props} />)
    click(20, 20)
    click(40, 20)
    click(40, 40)
    // 11 px off the corner the first point is on: past the closing reach, within the snap.
    click(21.2, 20.2)
    expect(onShapeDraw).toHaveBeenCalledTimes(1)
    expect(drawn()).toEqual([[20, 20], [40, 20], [40, 40]])
  })

  it('says while there are points not closed yet', () => {
    const onPointsPending = vi.fn()
    const view = render(<DrawingCanvas {...props} onPointsPending={onPointsPending} />)
    click(40, 40)
    click(60, 40)
    expect(onPointsPending).toHaveBeenLastCalledWith(true)
    key('Escape')
    expect(onPointsPending).toHaveBeenLastCalledWith(false)
    click(40, 40)
    view.rerender(<DrawingCanvas {...props} onPointsPending={onPointsPending} onShapeDraw={undefined} />)
    expect(onPointsPending).toHaveBeenLastCalledWith(false)
  })

  it('takes only the left button, and not the click a Shift band leaves', () => {
    render(<DrawingCanvas {...props} onSelectDraw={vi.fn()} />)
    click(40, 40, { button: 2 })
    click(40, 40, { shiftKey: true })
    expect(down()).toEqual([])
  })

  it('keeps the points through a zoom, stays draggable, and lets no bay be clicked', () => {
    const onCellClick = vi.fn()
    render(<DrawingCanvas {...props} onCellClick={onCellClick} />)
    place()
    fireEvent.click(screen.getByRole('button', { name: 'Phóng to' }))
    expect(down()).toEqual(TRIANGLE)
    expect(stage()).toHaveAttribute('data-draggable', 'true')
    fireEvent.click(screen.getByTestId('rect:cell-R1C1'), { clientX: 90, clientY: 72 })
    expect(onCellClick).not.toHaveBeenCalled()
    expect(screen.getByTestId('layer:cells')).toHaveAttribute('data-listening', 'false')
  })

  it('drops the points without a word when the tool is put away or the drawing changes', () => {
    const view = render(<DrawingCanvas {...props} />)
    place()
    view.rerender(<DrawingCanvas {...props} onShapeDraw={undefined} />)
    expect(screen.queryByRole('button', { name: 'Xong' })).toBeNull()
    view.rerender(<DrawingCanvas {...props} />)
    expect(down()).toEqual([])
    place()
    view.rerender(<DrawingCanvas {...props} imageUrl="v" />)
    expect(down()).toEqual([])
    expect(onShapeDraw).not.toHaveBeenCalled()
  })

  it('shows the edge that is coming, from the last point to where a click would land', () => {
    render(<DrawingCanvas {...props} />)
    click(40, 40)
    fireEvent.mouseMove(stage(), { clientX: 20.5 * 9, clientY: 19.5 * 7.2 })
    expect(screen.getByTestId('line:draw-line').dataset.points).toBe('360,288,180,144')
    fireEvent.mouseLeave(stage())
    expect(screen.getByTestId('line:draw-line').dataset.points).toBe('360,288')
  })
})
