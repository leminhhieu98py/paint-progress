import { Button } from 'antd'
import type Konva from 'konva'
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref, type RefObject } from 'react'
import { Line, Rect } from 'react-konva'
import { SNAP_FRACTION, snapPoint } from '../domain/shape'
import type { MeshCell, Point } from '../domain/types'
import { palette, shadowPop, space, type } from '../theme'

/**
 * «Vẽ tự do» (R9B-SHAPE): a shape drawn point by point on the drawing.
 *
 * The points are held here, as fractions of the drawing, so a pan, a zoom or a
 * resize leaves them where they were put. They live in a ref with state only
 * mirroring it, as the canvas's drags do: two clicks can land in one React
 * commit, and the second must see the first's point.
 */

/** How far apart, in px on screen, two presses may be to be one place; a finger is less exact than a mouse. */
const SAME_PLACE = { mouse: 5, touch: 20 }
/** How near the first point, in px on screen, a press closes the shape. */
const CLOSE_REACH = { mouse: 10, touch: 20 }
const DOUBLE_CLICK_MS = 400
/** A browser may send a mouse click up to this long after the tap it stands for. */
const EMULATED_CLICK_MS = 1000

type Press = Konva.KonvaEventObject<MouseEvent | TouchEvent>

const clampUnit = (v: number) => Math.min(1, Math.max(0, v))

const inField = (el: Element | null): boolean =>
  el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)

export function usePointTool({
  onShapeDraw, snapEdges, cells, imageUrl, width, height, zoom, containerRef, swallowClickRef,
}: {
  /** Present = the tool is on. Takes a finished shape; false says it was refused, and the points stay. */
  onShapeDraw?: (points: Point[]) => boolean
  snapEdges: boolean
  cells: readonly MeshCell[]
  imageUrl: string
  width: number
  height: number
  zoom: number
  containerRef: RefObject<HTMLDivElement | null>
  /** Set while the click a finished drag leaves behind is on its way. */
  swallowClickRef: RefObject<boolean>
}) {
  const active = onShapeDraw !== undefined
  const pointsRef = useRef<Point[]>([])
  const [points, setPoints] = useState<Point[]>([])
  const put = (next: Point[]) => {
    pointsRef.current = next
    setPoints(next)
  }
  /** The press before this one, in px on screen; `closed` when it finished a shape. */
  const lastRef = useRef<{ x: number; y: number; at: number; closed: boolean } | null>(null)
  const lastTapRef = useRef(Number.NEGATIVE_INFINITY)
  const barRef = useRef<HTMLDivElement>(null)
  const previewRef = useRef<{ aim: (p: Point | null) => void }>(null)

  // Putting the tool away, or another drawing, drops the points: they are no edit yet, so nothing is asked.
  useEffect(() => {
    if (!active) return
    return () => {
      pointsRef.current = []
      lastRef.current = null
      setPoints([])
    }
  }, [active, imageUrl])

  const finish = () => {
    if (pointsRef.current.length > 0 && onShapeDraw?.(pointsRef.current)) put([])
  }

  /** Where a press at the pointer puts a point: snapped, or not (Alt turns «Hút cạnh» round). */
  const landing = (e: Press): Point | null => {
    const at = e.target.getStage()?.getRelativePointerPosition()
    if (!at) return null
    const snap = snapEdges !== Boolean(e.evt.altKey)
    return snapPoint([clampUnit(at.x / width), clampUnit(at.y / height)], cells, snap ? SNAP_FRACTION : 0)
  }

  const press = (e: Press, by: 'mouse' | 'touch') => {
    const pointer = e.target.getStage()?.getRelativePointerPosition()
    const point = landing(e)
    if (!pointer || !point) return
    const here = { x: pointer.x * zoom, y: pointer.y * zoom, at: Date.now(), closed: false }
    const within = (x: number, y: number, reach: number) => Math.hypot(here.x - x, here.y - y) <= reach

    const last = lastRef.current
    lastRef.current = here
    const down = pointsRef.current
    if (last && here.at - last.at < DOUBLE_CLICK_MS && within(last.x, last.y, SAME_PLACE[by])) {
      // The second half of a double click. Its first half placed the last point, or closed the shape already.
      here.closed = true
      if (!last.closed && down.length > 1) finish()
      return
    }
    if (down.length > 1 && within(down[0][0] * width * zoom, down[0][1] * height * zoom, CLOSE_REACH[by])) {
      here.closed = true
      finish()
      return
    }
    const before = down.at(-1)
    if (before && before[0] === point[0] && before[1] === point[1]) return
    put([...down, point])
  }

  const handlers = {
    onClick: (e: Konva.KonvaEventObject<MouseEvent>) => {
      // Konva reports every button, and a Shift-band leaves a click behind it.
      if (e.evt.button !== 0 || e.evt.shiftKey || swallowClickRef.current) return
      if (Date.now() - lastTapRef.current < EMULATED_CLICK_MS) return
      press(e, 'mouse')
    },
    onTap: (e: Konva.KonvaEventObject<TouchEvent>) => {
      lastTapRef.current = Date.now()
      press(e, 'touch')
    },
    onMouseMove: (e: Konva.KonvaEventObject<MouseEvent>) => previewRef.current?.aim(landing(e)),
    onMouseLeave: () => previewRef.current?.aim(null),
  }

  // The next press is then the first of its own, not the second half of a double click.
  const takeBack = (left: Point[]) => {
    lastRef.current = null
    put(left)
  }
  const undoPoint = () => takeBack(pointsRef.current.slice(0, -1))
  const cancel = () => takeBack([])

  // The keys as of the latest render; the listener below is bound once per use of the tool.
  const onKeyRef = useRef<(e: KeyboardEvent) => void>(() => {})
  useLayoutEffect(() => {
    onKeyRef.current = (e) => {
      const target = e.target instanceof Element ? e.target : null
      if (inField(target)) return
      const dialog = target?.closest('[role="dialog"]')
      if (dialog && !dialog.contains(containerRef.current)) return
      const any = pointsRef.current.length > 0
      if (e.key === 'Backspace') {
        // Taken with no point down too: one press too many must not delete the selected cells.
        if (any) undoPoint()
      } else if (e.key === 'Escape' && any) cancel()
      else if (e.key === 'Enter' && any && !barRef.current?.contains(target)) finish()
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  })
  // Captured, ahead of the editor's own keys and of a dialog the drawing stands in (Esc would close it).
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => onKeyRef.current(e)
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active])

  return {
    active,
    /** For the Stage, over its own; null while the tool is off. */
    handlers: active ? handlers : null,
    preview: active && points.length > 0
      ? <PointPreview ref={previewRef} points={points} width={width} height={height} zoom={zoom} />
      : null,
    /*
      Fixed to the window, not under the drawing: a drawing is taller than a
      tablet, and the way to finish a shape has to be in reach from any part
      of it.
    */
    bar: active ? (
      <div
        ref={barRef}
        style={{
          position: 'fixed', bottom: space.lg, left: '50%', transform: 'translateX(-50%)', zIndex: 2,
          display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: space.sm,
          width: 'max-content', maxWidth: 'calc(100vw - 32px)', padding: '10px 14px',
          background: palette.bgContainer, border: `1px solid ${palette.borderSplit}`, borderRadius: 12,
          boxShadow: shadowPop,
        }}
      >
        <span style={{ ...type.caption, color: palette.textSecondary }}>
          Bấm từng điểm, bấm lại điểm đầu để khép hình
        </span>
        <Button type="primary" disabled={points.length === 0} onClick={finish}>Xong</Button>
        <Button disabled={points.length === 0} onClick={undoPoint}>Bỏ điểm cuối</Button>
        <Button disabled={points.length === 0} onClick={cancel}>Huỷ</Button>
      </div>
    ) : null,
  }
}

const POINT_SIZE = 7
const FIRST_POINT_SIZE = 12

/**
 * The outline so far, and the edge the next click would add. The pointer's
 * place is this component's own state: a move re-renders these few nodes, not
 * the drawing's cells.
 */
function PointPreview({ ref, points, width, height, zoom }: {
  ref: Ref<{ aim: (p: Point | null) => void }>
  points: Point[]
  width: number
  height: number
  zoom: number
}) {
  const [aimed, setAimed] = useState<Point | null>(null)
  useImperativeHandle(ref, () => ({ aim: setAimed }), [])
  const line = aimed ? [...points, aimed] : points
  return (
    <>
      <Line
        name="draw-line"
        points={line.flatMap(([x, y]) => [x * width, y * height])}
        stroke={palette.accent}
        strokeWidth={2 / zoom}
        dash={[6 / zoom, 4 / zoom]}
        lineJoin="round"
      />
      {points.map(([x, y], i) => {
        // The first is the one to come back to.
        const size = (i === 0 ? FIRST_POINT_SIZE : POINT_SIZE) / zoom
        return (
          <Rect
            key={i}
            name="draw-point"
            x={x * width}
            y={y * height}
            offsetX={size / 2}
            offsetY={size / 2}
            width={size}
            height={size}
            fill="#FFFFFF"
            stroke={palette.accent}
            strokeWidth={2 / zoom}
          />
        )
      })}
    </>
  )
}
