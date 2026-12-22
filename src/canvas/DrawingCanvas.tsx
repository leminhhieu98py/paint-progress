import { ExpandOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons'
import { Button, Space } from 'antd'
import Konva from 'konva'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import { Group, Image as KonvaImage, Layer, Line, Rect, Stage, Text } from 'react-konva'
import useImage from 'use-image'
import type { MeshCell, Point } from '../domain/types'
import { spreadLabelBoxes, type ZoneLabel } from '../domain/plan'
import {
  clampStagePan, clampZoom, boxFromDrag, fitLabelFontSize, stepZoom,
  FIT_ZOOM, MIN_LABEL_FONT_SIZE, WHEEL_ZOOM_STEP,
} from './canvasView'
import { createHatchPattern } from './hatchPattern'
import { bandStrips, noteFlag, tracePoly } from './shapePath'
import { usePointTool } from './usePointTool'

/** The card behind a zone's name: opaque enough to lift the text off a busy
 *  drawing, light enough that the bays under it still read. */
const ZONE_LABEL_FILL = '#FFFFFFE0'
const ZONE_LABEL_STROKE = '#16202B33'

const PLAIN_FILL = '#0000000A'
/**
 * Cells are filled at this opacity so the beams and grid labels underneath stay
 * readable — the drawing is what the operator recognises, not our overlay.
 */
const STAGE_FILL_OPACITY = 0.45
/**
 * Selection is drawn as a translucent overlay on its own layer above every
 * cell, not by swapping the cell's own fill: Phase 4 groups cells into zones
 * partly on how far along each one is, so hiding a cell's stage colour on
 * selection would remove the information that grouping decision is made
 * from. A stroke alone was rejected too — every cell already carries an
 * always-on red border, so a selection stroke would compete with the grid's
 * own boundary on a dense mesh; a large-area fill cue reads faster.
 *
 * The cue is the app's accent teal at 14% over a solid accent stroke. Selection
 * only ever happens in the geometry editor, where cells carry no stage colour
 * at all, so it has nothing to compete with; a saturated out-of-palette colour
 * was louder than the job needs. The stroke is what identifies the selection —
 * the fill only groups a run of cells so a band reads as one shape.
 */
const SELECTION_OVERLAY_FILL = '#0A817524'
const SELECTION_STROKE = '#0A8175'

/**
 * The crop box's stroke — antd cyan-7. It is outside the stage palette (yellow
 * #fadb14, grey #bfbfbf, green #52c41a, blue #1677ff, purple #722ed1), away
 * from the cell grid's red border, and cool enough against the accent-teal
 * selection to stay distinct from it. The crop is drawn over a sheet that may
 * already carry all of those at once.
 */
const CROP_STROKE = '#08979c'

/**
 * The shortest side a drawn bay's drag may describe, as a fraction of the
 * drawing. Well under a bay, so the floor only ever rejects a click or a
 * twitch; whether the result is a usable bay is `drawnCell`'s to say.
 */
const MIN_DRAWN_FRACTION = 0.004
/** How far, in px, a press may move while placing points and still be a click. */
const POINT_DRAG_DISTANCE = 8

/**
 * The corner flag on a bay that carries a note.
 *
 * antd's orange-6, and the only place it appears on a drawing. The five stage
 * colours, the zone palette, the red bay border and the magenta selection cue
 * all sit elsewhere in the wheel, so a flag cannot be mistaken for a coat.
 */
const NOTE_MARKER_FILL = '#F97316'

/**
 * Width used until the container has been measured.
 *
 * The stage used to be a hard 900 px, which overflowed a 636 px container in the
 * browser instead of scaling — tolerable for an admin on a laptop, wrong for the
 * GS on a tablet, which is what Phase 3 builds. The width now follows the
 * container; this is what it renders at before the first measurement, and in
 * jsdom, which reports clientWidth 0 for everything and implements no
 * ResizeObserver.
 */
export const FALLBACK_STAGE_WIDTH = 900

/**
 * One cell's extent on a stage of `width` × `height`: a Rect, or a closed
 * Line for a cell drawn free. Konva hits a closed Line by its fill, so a tap
 * in the notch of an L is not a tap on the L. A function, not a component: a
 * drawing holds up to 5000 rectangles, and they cost what a Rect costs.
 */
function cellNode(
  cell: MeshCell, width: number, height: number, key: string,
  props: Omit<ComponentProps<typeof Rect>, 'x' | 'y' | 'width' | 'height' | 'key' | 'ref'>,
) {
  if (cell.poly) {
    return (
      <Line
        key={key}
        points={cell.poly.flatMap(([x, y]) => [x * width, y * height])}
        closed
        lineJoin="round"
        {...props}
      />
    )
  }
  return (
    <Rect
      key={key}
      x={cell.x * width}
      y={cell.y * height}
      width={cell.w * width}
      height={cell.h * height}
      {...props}
    />
  )
}

export function DrawingCanvas({
  imageUrl,
  imageW,
  imageH,
  cells,
  selectedCodes,
  cellColors,
  hatchedCodes,
  markedCodes,
  zoneLabels,
  outlineColors,
  cellOpacities,
  cellBands,
  panZoom = false,
  zoom: zoomProp,
  onZoomChange,
  showZoomControls = true,
  onCellClick,
  onCellHover,
  onCellDraw,
  onShapeDraw,
  onPointsPending,
  snapEdges = true,
  onSelectDraw,
}: {
  imageUrl: string
  imageW: number
  imageH: number
  cells: MeshCell[]
  selectedCodes: string[]
  /** Colour per cell code; a code absent from the map renders unfilled. */
  cellColors?: Record<string, string>
  /**
   * Cell codes drawn with a diagonal hatch over their fill.
   *
   * The second channel for "not done yet". Once bays are coloured by ZONE
   * rather than by coat, done and not-done are the same fill and the drawing
   * stops answering the question it exists for. Solid means the bay has
   * reached the coat being looked at; hatched means it has not.
   *
   * Kept separate from `cellColors` rather than encoded into it, because the
   * two are independent: any colour can be hatched or not, and a lens that
   * merged them would need a colour per (zone × state) pair.
   */
  hatchedCodes?: string[]
  /**
   * Cell codes that get a small corner flag.
   *
   * One meaning only, and it is "there is something written here": a bay whose
   * foreman left a note. Deliberately not a second colour channel -- the fill
   * is already carrying the coat or the zone, and the hatch is carrying done
   * versus not -- so this is a shape, in the one colour nothing else on the
   * drawing uses.
   */
  markedCodes?: string[]
  /**
   * The zones to NAME on the drawing (Feedback Rv3, item 4), each with the box
   * its bays occupy. Drawn as one card per zone -- the zone's name over its
   * planned dates -- centred in that box.
   *
   * One label per zone, not one per bay: repeating a date range on forty bays
   * printed the same characters forty times and still left the reader to find
   * where one zone ended, which is what the source drawings annotate by hand.
   * A zone whose box is too small for the text still gets its card (Rv7 item
   * 4), at the smallest legible size and overhanging its box -- see zoneCard.
   */
  zoneLabels?: ZoneLabel[]
  /**
   * Dashed outline colour per cell CODE (Feedback Rv2, item 5).
   *
   * The frame a PLANNED bay wears before it reaches the coat being looked at,
   * in its zone's colour, so a plan drawn on untouched bays is visible on the
   * screen it was drawn on. Its own layer above the fills and below the
   * selection: a frame must not hide the fill it explains, and a selected bay
   * must still read as selected. Absent code, no frame.
   */
  outlineColors?: Record<string, string>
  /**
   * Fill opacity per cell CODE, overriding `STAGE_FILL_OPACITY` for that bay.
   *
   * Used with `outlineColors` to draw the same planned-not-reached bay faint,
   * so it cannot be confused with a bay that HAS reached the coat and wears the
   * same zone colour solid. A code absent here keeps the default.
   */
  cellOpacities?: Record<string, number>
  /**
   * Coloured bands per cell CODE, laid left to right across the bay, each
   * `fraction` of its area (the fractions sum to at most 1).
   *
   * How a zone recorded in per-coat percentages (Gói thầu) shows how far each
   * coat has got on one bay. Its own non-listening layer right above the fills,
   * so a tap still lands on the bay; the caller leaves banded codes out of
   * `cellColors`, so the bay underneath stays plain. Absent, the layer is not
   * mounted at all and the drawing is what it always was.
   */
  cellBands?: Record<string, { color: string; fraction: number }[]>
  /**
   * Pan by dragging, zoom by the buttons or the wheel. Off by default: the
   * admin editor has never had (or wanted) a viewport of its own. Spec §8.1
   * requires it for the GS screen, where the drawing is bigger than the
   * tablet.
   */
  panZoom?: boolean
  /**
   * The zoom, when the screen above owns it.
   *
   * Uncontrolled by default, which is what every single-canvas screen wants.
   * The split view in A3.4 is the case that needs it: two canvases free to sit
   * at different scales are not a comparison of one coat against another.
   */
  zoom?: number
  /** Fired with the clamped value whenever a gesture or a button changes it. */
  onZoomChange?: (zoom: number) => void
  /**
   * The floating -- / % / + / fit group over the top-right of the canvas.
   *
   * Turned off by a parent that renders the same controls itself, which is what
   * a shared zoom across two canvases has to do: one control, not one per
   * canvas each claiming to be the zoom.
   */
  showZoomControls?: boolean
  /**
   * Present = draw-a-bay mode: the same drag, reported as one bay rather than
   * as the region to detect in. Mutually exclusive with `onCropDraw` -- the
   * screen above offers one mode or the other, never both -- and it uses a much
   * smaller floor, because a bay is a fraction of the size of a deck.
   */
  onCellClick?: (code: string, additive: boolean) => void
  /**
   * The bay under the mouse, or null once it leaves one (Feedback Rv2, item
   * 7). Mouse only: Konva emits no mouseenter for a touch, so a tablet never
   * fires this and its screen falls back to the bay dialog instead.
   */
  onCellHover?: (code: string | null) => void
  /** `snap`: whether its edges are to be drawn to their neighbours' (`snapEdges`, turned round by Alt). */
  onCellDraw?: (rect: { x: number; y: number; w: number; h: number }, snap: boolean) => void
  /**
   * Present = a shape is drawn point by point (R9B-SHAPE), exclusive with
   * `onCellDraw`. Given the points once they close, snapped already; returns
   * false to refuse them, and they stay on the drawing to be put right.
   */
  onShapeDraw?: (points: Point[]) => boolean
  /** Told when the first point of a shape goes down and when none is left (closed, taken back, tool put away). */
  onPointsPending?: (pending: boolean) => void
  /** «Hút cạnh»: what is drawn snaps to the cells already there. Alt inverts it while held. */
  snapEdges?: boolean
  /**
   * Present = a drag started with Shift held reports the band it swept, so the
   * screen above can select what is under it.
   *
   * Not a mode, unlike the two above: it is armed by the modifier, gesture by
   * gesture, so it costs the admin nothing when they are not using it and takes
   * nothing away from whichever mode they are in.
   */
  onSelectDraw?: (rect: { x: number; y: number; w: number; h: number }) => void
}) {
  const [image] = useImage(imageUrl)
  const containerRef = useRef<HTMLDivElement>(null)
  const [measuredWidth, setMeasuredWidth] = useState(0)
  const stageRef = useRef<Konva.Stage>(null)
  const [ownZoom, setOwnZoom] = useState(FIT_ZOOM)
  const zoom = zoomProp ?? ownZoom
  /**
   * Whether Shift is down right now, so the stage can stop advertising a pan it
   * will refuse. Window-level and cleared on blur: a Shift held while the window
   * loses focus never sends its keyup, and the canvas would be stuck refusing to
   * pan until the next press.
   */
  const [shiftHeld, setShiftHeld] = useState(false)
  useEffect(() => {
    if (!panZoom || !onSelectDraw) return
    const down = (e: KeyboardEvent) => { if (e.key === 'Shift') setShiftHeld(true) }
    const up = (e: KeyboardEvent) => { if (e.key === 'Shift') setShiftHeld(false) }
    const clear = () => setShiftHeld(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', clear)
    }
  }, [panZoom, onSelectDraw])
  /**
   * The crop gesture in progress, in stage px. `null` between gestures.
   *
   * Held in a ref, with state only mirroring it so the rubber band can render.
   * The handlers below must not read the gesture out of state: a mousedown and
   * mouseup that land in the same React commit -- a fast flick, or any automated
   * drag -- leave the mouseup's closure looking at the state from before the
   * mousedown, so the gesture is silently dropped. Found by driving the real
   * app, where an automated drag lost its crop about half the time.
   */
  const dragRef = useRef<{ from: Konva.Vector2d; to: Konva.Vector2d } | null>(null)
  /** Which of the three gestures the live drag is, fixed at its mousedown. */
  const gestureRef = useRef<'cell' | 'select' | null>(null)
  /**
   * Set for as long as the click that follows a finished drag takes to arrive.
   *
   * The browser fires `click` after every `mouseup`, and Konva hands it to the
   * shape under the pointer. Without this, a Shift-band that ended over a bay
   * was immediately overwritten by that bay being clicked -- the band selected
   * a block and the trailing click collapsed it to one. Measured on the real
   * app: mousedown, mousemove x3, mouseup, click.
   */
  /*
    Built once per mount, not per bay: this is one 8x8 tile shared by every
    hatched Rect on the drawing, and a deck has up to a couple of hundred.
  */
  const hatchPattern = useMemo(() => createHatchPattern(), [])
  const hatched = useMemo(() => new Set(hatchedCodes ?? []), [hatchedCodes])
  const marked = useMemo(() => new Set(markedCodes ?? []), [markedCodes])

  const swallowClickRef = useRef(false)
  const [drag, setDrag] = useState<
    { from: Konva.Vector2d; to: Konva.Vector2d; kind: 'cell' | 'select' } | null
  >(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const apply = () => setMeasuredWidth(el.clientWidth)
    apply()
    // Guarded rather than polyfilled: jsdom implements no ResizeObserver, and
    // the fallback width keeps the component renderable without one. The
    // observer exists for a tablet rotation, which no unit test can produce.
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(apply)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const drawingCell = Boolean(onCellDraw)
  const drawingAny = drawingCell || Boolean(onShapeDraw)
  // One gesture, two meanings. Drawing a bay takes the drawing out of
  // selection; a Shift-band does not, because it IS selection.
  const banding = drawingCell || Boolean(onSelectDraw)
  const width = measuredWidth > 0 ? measuredWidth : FALLBACK_STAGE_WIDTH
  const scale = width / imageW
  const height = imageH * scale
  const selected = new Set(selectedCodes)
  /**
   * Zoom is React state, pan is Konva's own.
   *
   * Changing the zoom can leave an existing pan outside the new bounds, and
   * Konva does not re-run dragBoundFunc on a scale change, so the position is
   * re-clamped by hand. In an effect on the zoom itself rather than in
   * applyZoom, because a parent that owns the zoom changes it from its own
   * buttons without going through here -- and below fit the re-clamp is what
   * centres the drawing (Rv7 item 5). A layout effect, so the frame with the
   * new scale is never painted at the old position. stageRef is null under
   * the mocked react-konva, so this has no unit coverage -- it is in the
   * browser checklist.
   */
  useLayoutEffect(() => {
    const stage = stageRef.current
    if (stage) {
      stage.position(clampStagePan({ x: stage.x(), y: stage.y() }, width, height, zoom))
    }
  }, [zoom, width, height])
  const applyZoom = (next: number) => {
    const clamped = clampZoom(next)
    // Written locally whether or not a parent owns the value: a controlled
    // parent that ignores the callback would otherwise leave the canvas frozen
    // with no sign why, and when it does honour it the two agree anyway.
    setOwnZoom(clamped)
    onZoomChange?.(clamped)
  }

  /**
   * The rubber-band, read in the STAGE's own coordinates.
   *
   * `getPointerPosition` reports screen px relative to the stage element and
   * divides out neither the zoom nor the pan. That was fine while the only
   * banding canvas was the deck editor, which never zooms -- and it broke the
   * moment the progress panel put a band on a pan-and-zoom canvas: the admin
   * recorded a selection landing a hand's width up and left of the cursor,
   * because the band is drawn in stage coordinates while the pointer was being
   * read in screen ones.
   *
   * `getRelativePointerPosition` applies the stage's inverse transform, so the
   * two agree again at any zoom and any pan. The comment this replaces predicted
   * exactly this failure; it is here now.
   */
  const pointerIn = (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) =>
    e.target.getStage()?.getRelativePointerPosition() ?? null

  /**
   * The card drawn for one zone: its size, and the font that fits inside it.
   *
   * Two lines of text, so the height each line may take is half the box's, and
   * the width is measured against the LONGER line.
   *
   * When nothing legible fits -- a narrow zone, or a 40-bay deck whose zones
   * are a few pixels tall at 100% -- the card is still drawn, at
   * MIN_LABEL_FONT_SIZE and sized to its text, overhanging the box (Rv7 item
   * 4). It used to be dropped, and zooming never brought it back because the
   * fit is sized unzoomed: Zone 3 on A3.4 was simply missing from the drawing.
   */
  const zoneCard = (label: ZoneLabel) => {
    const boxW = label.w * width
    const boxH = label.h * height
    const longest = label.range.length > label.name.length ? label.range : label.name
    const lines = label.range === '' ? 1 : 2
    const fitted = fitLabelFontSize(longest, boxW * 0.9, (boxH * 0.9) / lines)
    const font = fitted ?? MIN_LABEL_FONT_SIZE
    const textW = Math.max(font * longest.length * 0.62, font * 4) + font
    const textH = font * 1.25 * lines
    return {
      font,
      textH,
      cardW: fitted === null ? textW : Math.min(boxW, textW),
      cardH: textH + font * 0.6,
    }
  }

  /**
   * Every zone's card, sized and placed, then moved apart so none covers
   * another (QA F7): two zones over overlapping bays put both cards at nearly
   * the same centre. The pass runs in pixels, after the fit, because only
   * here is a card's real size known; a 2px gap keeps the borders from
   * touching. Memoised on what decides it, so a pan or a hover does not
   * re-lay the cards.
   *
   * Each card is centred on its zone and then kept inside the drawing: a card
   * that overhangs a zone on the drawing's edge would otherwise be cut off by
   * the stage. A fitted card overhangs its box by at most a few px
   * vertically, so the clamp only nudges one that sits on the drawing's top
   * or bottom edge.
   */
  const zoneCards = useMemo(() => {
    const sized = (zoneLabels ?? []).map((label) => {
      const card = zoneCard(label)
      const cx = (label.x + label.w / 2) * width
      const cy = (label.y + label.h / 2) * height
      const x = Math.max(0, Math.min(width - card.cardW, cx - card.cardW / 2))
      const y = Math.max(0, Math.min(height - card.cardH, cy - card.cardH / 2))
      return { label, ...card, x, y, w: card.cardW, h: card.cardH }
    })
    return spreadLabelBoxes(sized, height, 2)
    // zoneCard reads only width and height beyond its argument.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoneLabels, width, height])

  const pointTool = usePointTool({
    onShapeDraw, onPointsPending, snapEdges, cells, imageUrl, width, height, zoom, containerRef, swallowClickRef,
  })

  const dragHandlers = banding
    ? {
        onMouseDown: (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
          const point = pointerIn(e)
          if (!point) return
          // Which gesture this is, decided once at the start and carried to the
          // end. Reading the modifier again at mouseup would let a key released
          // mid-drag change what the drag meant.
          const kind = e.evt.shiftKey && onSelectDraw ? 'select' : drawingCell ? 'cell' : null
          if (!kind) return
          gestureRef.current = kind
          dragRef.current = { from: point, to: point }
          // The kind travels with the state mirror as well as with the ref: the
          // band renders from state, and a ref read during render is a value
          // React has no way to re-render for.
          setDrag({ ...dragRef.current, kind })
        },
        onMouseMove: (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
          const point = pointerIn(e)
          // Only while a gesture is live: without the guard every idle mouse
          // move over the drawing would re-render the whole stage.
          if (!point || !dragRef.current) return
          dragRef.current = { ...dragRef.current, to: point }
          setDrag((live) => (live ? { ...live, to: point } : live))
        },
        onMouseUp: (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
          const drag = dragRef.current
          const point = pointerIn(e) ?? drag?.to
          dragRef.current = null
          setDrag(null)
          if (!drag || !point) return
          // A misfire (a click, or a drag too small to be a deck) reports
          // nothing rather than committing a region that would make every
          // fraction pass -- see boxFromDrag.
          const kind = gestureRef.current
          gestureRef.current = null
          const rect = boxFromDrag(drag.from, point, width, height, MIN_DRAWN_FRACTION)
          if (!rect) return
          // Before the callback, so a re-render triggered by it cannot land
          // between the flag and the click it is there to swallow.
          swallowClickRef.current = true
          setTimeout(() => { swallowClickRef.current = false }, 0)
          if (kind === 'select') onSelectDraw?.(rect)
          else onCellDraw?.(rect, snapEdges !== Boolean(e.evt.altKey))
        },
      }
    : null
  // A finger draws a bay as the mouse does: the GS works on a tablet.
  const touchHandlers = drawingCell && dragHandlers
    ? {
        onTouchStart: dragHandlers.onMouseDown, onTouchMove: dragHandlers.onMouseMove, onTouchEnd: dragHandlers.onMouseUp,
      }
    : {}
  /**
   * The pointer this mode asks for. Crop and band both sweep a rectangle;
   * drawing a bay adds one, which is what the OS's own "copy" pointer means
   * everywhere else. A shape's points are aimed, so they get the crosshair.
   */
  const cursor = drawingCell ? 'copy' : onShapeDraw ? 'crosshair' : ''

  /**
   * Makes the browser look at the pointer again after the mode changed.
   *
   * Chrome decides which pointer to draw from its last hit-test, and it only
   * runs another one when the mouse moves. The modes here are switched with a
   * key -- I turns drawing bays on and off -- and a key does not move the
   * mouse, so the old pointer stayed on screen over a canvas that had already
   * changed mode. Reported after the first fix: the + would not go away.
   *
   * Turning pointer-events off and on changes what is under the pointer, which
   * is a thing Chrome does re-hit-test for. The read in between is what stops
   * the two writes being coalesced into no change at all. It runs on a mode
   * change only, never during a gesture.
   */
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    el.style.pointerEvents = 'none'
    void el.offsetWidth
    el.style.pointerEvents = ''
  }, [cursor])

  const dragBand = drag
    ? boxFromDrag(drag.from, drag.to, width, height, MIN_DRAWN_FRACTION)
    : null

  return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        position: 'relative',
        cursor: cursor || undefined,
      }}
    >
      {panZoom && showZoomControls && (
        /*
          A compact floating group, as the prototypes have it, rather than three
          full-width text buttons sitting over the drawing they are meant to
          serve. The buttons carry no `size`: they inherit controlHeight from
          whichever theme is above them, which is 38px on the admin's laptop and
          48px on the foreman's tablet -- the one component, sized correctly for
          both surfaces without knowing which it is on.

          The labels move to aria-label. They are still the accessible names, so
          nothing that reaches these by name -- a screen reader or a test -- can
          tell the difference.
        */
        <Space
          size={4}
          style={{
            position: 'absolute',
            top: 12,
            right: 12,
            zIndex: 1,
            background: '#FFFFFFF0',
            border: '1px solid #F0F4F8',
            borderRadius: 12,
            padding: 5,
          }}
        >
          <Button aria-label="Thu nhỏ" icon={<MinusOutlined />} onClick={() => applyZoom(stepZoom(zoom, -1))} />
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              minWidth: 52,
              fontSize: 12,
              fontWeight: 600,
              color: '#4A5A6B',
            }}
          >
            {`${Math.round(zoom * 100)}%`}
          </span>
          <Button aria-label="Phóng to" icon={<PlusOutlined />} onClick={() => applyZoom(stepZoom(zoom, 1))} />
          <Button aria-label="Vừa khung" icon={<ExpandOutlined />} onClick={() => applyZoom(FIT_ZOOM)} />
        </Space>
      )}
      <Stage
        name="drawing"
        width={width}
        height={height}
        ref={stageRef}
        scaleX={zoom}
        scaleY={zoom}
        // Shift belongs to the band, never to the pan. Without this the stage's
        // own drag starts first and swallows the gesture, so band-select was
        // simply dead on any canvas with panZoom on -- which is why it worked in
        // the deck editor (panZoom off) and not on the progress screen.
        //
        // `shiftHeld` is what makes it VISIBLE: draggable=false stops the cursor
        // promising a pan the canvas is not going to perform. The onDragStart
        // stop below is what makes it CORRECT -- it reads the modifier off the
        // gesture itself, so a Shift pressed after the listener missed it (the
        // window lost focus mid-key, say) still cannot pan.
        draggable={panZoom && !drawingCell && !(shiftHeld && Boolean(onSelectDraw))}
        onDragStart={(e: Konva.KonvaEventObject<DragEvent>) => {
          if (onSelectDraw && (e.evt as unknown as MouseEvent)?.shiftKey) {
            e.target.stopDrag()
          }
        }}
        // A hand placing points shakes: further than Konva's own 3px before a click becomes a pan.
        dragDistance={pointTool.active ? POINT_DRAG_DISTANCE : undefined}
        dragBoundFunc={(pos) => clampStagePan(pos, width, height, zoom)}
        {...dragHandlers}
        {...touchHandlers}
        {...pointTool.handlers}
        onMouseMove={(e: Konva.KonvaEventObject<MouseEvent>) => {
          dragHandlers?.onMouseMove(e)
          pointTool.handlers?.onMouseMove(e)
        }}
        /*
          One event, two gestures, told apart by ctrlKey.

          Every browser reports a trackpad PINCH as a wheel event with
          ctrlKey set -- the user is not holding Ctrl, the OS synthesises it --
          and that is also what Ctrl/Cmd + wheel produces on a mouse. So one
          branch serves the pinch and the mouse user's fast zoom alike.

          A plain wheel is a SCROLL: two fingers on a trackpad, or the wheel on
          a mouse. It used to zoom, which meant an admin trying to look further
          down a drawing rescaled it instead, on every gesture. deltaX is
          honoured too, so a sideways two-finger swipe pans sideways.

          The pan is written straight onto the Konva node rather than through
          state: the position already lives there (the stage is `draggable`),
          and mirroring it into React would re-render the whole mesh on every
          wheel tick.
        */
        onWheel={(e: Konva.KonvaEventObject<WheelEvent>) => {
          if (!panZoom) return
          // A pinch always belongs to the drawing, at any zoom -- including at
          // fit, which is where zooming in starts.
          if (e.evt.ctrlKey || e.evt.metaKey) {
            e.evt.preventDefault()
            applyZoom(zoom + (e.evt.deltaY < 0 ? WHEEL_ZOOM_STEP : -WHEEL_ZOOM_STEP))
            return
          }
          // At fit or below there is nowhere to pan to, so the wheel is not
          // ours to take. Swallowing it stranded the reader: the pointer
          // crosses the drawing on the way down a long deck screen and the
          // page simply stops moving, with nothing on screen saying why. Let it
          // through and the page keeps scrolling under the cursor.
          if (zoom <= FIT_ZOOM) return
          e.evt.preventDefault()
          const stage = stageRef.current
          if (!stage) return
          stage.position(
            clampStagePan(
              { x: stage.x() - e.evt.deltaX, y: stage.y() - e.evt.deltaY },
              width,
              height,
              zoom,
            ),
          )
        }}
      >
        <Layer name="drawing-image">
          <KonvaImage name="deck-drawing" image={image} width={width} height={height} />
        </Layer>

        <Layer name="cells" listening={!drawingAny}>
          {cells.map((cell) => cellNode(cell, width, height, cell.code, {
            name: `cell-${cell.code}`,
            fill: cellColors?.[cell.code] ?? PLAIN_FILL,
            opacity: cellOpacities?.[cell.code] ?? (cellColors?.[cell.code] ? STAGE_FILL_OPACITY : 1),
            stroke: '#FF000099',
            strokeWidth: 1,
            onMouseEnter: () => onCellHover?.(cell.code),
            onMouseLeave: () => onCellHover?.(null),
            onClick: (e: Konva.KonvaEventObject<MouseEvent>) => {
              if (drawingAny || swallowClickRef.current) return
              // Shift belongs to the band, so a click carrying it is the tail
              // of one, not a selection. Two guards rather than one: the flag
              // catches a band whose Shift was let go before the mouse, and
              // this catches a Shift-click the flag never saw.
              if (e.evt.shiftKey) return
              // Ctrl/Cmd is what adds a bay to a selection one at a time.
              onCellClick?.(cell.code, e.evt.metaKey || e.evt.ctrlKey)
            },
            onTap: () => {
              if (drawingAny) return
              onCellClick?.(cell.code, false)
            },
          }))}
        </Layer>

        {cellBands && (
          <Layer name="bands" listening={false}>
            {cells
              .filter((cell) => cellBands[cell.code])
              .flatMap((cell) => {
                const bands = bandStrips(cell, cellBands[cell.code]).map((band, i) => (
                  <Rect
                    key={`${cell.code}-${i}`}
                    name={`band-${cell.code}-${i}`}
                    x={band.x * width}
                    y={cell.y * height}
                    width={band.w * width}
                    height={cell.h * height}
                    fill={band.color}
                    opacity={STAGE_FILL_OPACITY}
                  />
                ))
                const { poly } = cell
                if (!poly) return bands
                // Strips of the box, cut to the shape.
                return (
                  <Group
                    key={cell.code}
                    name={`bands-${cell.code}`}
                    clipFunc={(ctx) => tracePoly(ctx, poly, width, height)}
                  >
                    {bands}
                  </Group>
                )
              })}
          </Layer>
        )}

        {/*
          Hatching is its own layer above the fills and below the selection
          overlay. On the cells layer it would have to be a sibling Rect per
          bay, which doubles that layer's hit graph for something nobody can
          click; `listening={false}` here keeps every tap landing on the bay
          underneath.
        */}
        <Layer name="hatch" listening={false}>
          {hatchPattern !== null &&
            cells
              .filter((cell) => hatched.has(cell.code))
              .map((cell) => cellNode(cell, width, height, cell.code, {
                name: `hatch-${cell.code}`,
                /*
                  Konva types this as HTMLImageElement, but at runtime it goes
                  straight to ctx.createPattern, which takes any
                  CanvasImageSource -- a canvas among them. Generating a real
                  <img> from toDataURL instead would make the pattern load
                  asynchronously, and Konva does not redraw on image load, so
                  the first paint of every deck would come up unhatched.
                */
                fillPatternImage: hatchPattern as unknown as HTMLImageElement,
                fillPatternRepeat: 'repeat',
              }))}
        </Layer>

        {/* Its own layer, above the hatch and below the selection overlay, and
            non-listening so the flag never swallows the tap that opens it. */}
        <Layer name="markers" listening={false}>
          {cells
            .filter((cell) => marked.has(cell.code))
            .map((cell) => {
              const right = (cell.x + cell.w) * width
              const top = cell.y * height
              // Sized against the bay, not fixed: a 7px flag is invisible on a
              // large bay and covers a small one.
              const size = Math.max(5, Math.min(10, cell.w * width * 0.28))
              return (
                <Line
                  key={cell.code}
                  name={`note-${cell.code}`}
                  points={cell.poly
                    ? noteFlag(cell.poly, width, height, size)
                    : [right - size, top, right, top, right, top + size]}
                  closed
                  fill={NOTE_MARKER_FILL}
                />
              )
            })}
        </Layer>

        {/*
          The plan's frames on bays the work has not reached yet. Above the
          fills so the frame is not painted over, below the selection so a
          selected planned bay still reads as selected. Out of the hit graph
          like every other overlay: a tap belongs to the bay underneath.
        */}
        <Layer name="outlines" listening={false}>
          {cells
            .filter((cell) => outlineColors?.[cell.code] !== undefined)
            .map((cell) => cellNode(cell, width, height, `outline-${cell.code}`, {
              name: `outline-${cell.code}`,
              stroke: outlineColors?.[cell.code],
              strokeWidth: 2,
              dash: [6, 4],
            }))}
        </Layer>

        <Layer name="selection" listening={false}>
          {cells
            .filter((cell) => selected.has(cell.code))
            .map((cell) => cellNode(cell, width, height, cell.code, {
              name: `selection-${cell.code}`,
              fill: SELECTION_OVERLAY_FILL,
              stroke: SELECTION_STROKE,
              strokeWidth: 3,
            }))}
        </Layer>

        {/*
          The zones, named where they are. A white card behind the text rather
          than bare letters: this sits over a scanned drawing full of beam
          lines and bay numbers, and black text alone was unreadable on half
          the deck.
        */}
        <Layer name="plan" listening={false}>
          {zoneCards.map(({ label, ...card }) => (
            <Group key={`zone-label-${label.id}`} name={`zone-label-${label.id}`}>
              <Rect
                x={card.x}
                y={card.y}
                width={card.w}
                height={card.h}
                fill={ZONE_LABEL_FILL}
                stroke={ZONE_LABEL_STROKE}
                strokeWidth={1}
                cornerRadius={3}
              />
              <Text
                x={card.x}
                y={card.y + (card.h - card.textH) / 2}
                width={card.w}
                align="center"
                lineHeight={1.25}
                text={label.range === '' ? label.name : `${label.name}\n${label.range}`}
                fontSize={card.font}
                fontStyle="600"
                fill="#16202B"
              />
            </Group>
          ))}
        </Layer>


        {/*
          Above every other layer and out of the hit graph: it is a cue, not a
          target, and the gesture that draws it is handled on the stage itself.
        */}
        <Layer name="drag-band-layer" listening={false}>
          {dragBand && (
            <Rect
              name="drag-band"
              x={dragBand.x * width}
              y={dragBand.y * height}
              width={dragBand.w * width}
              height={dragBand.h * height}
              stroke={CROP_STROKE}
              strokeWidth={2}
              dash={[4, 4]}
            />
          )}
          {pointTool.preview}
        </Layer>
      </Stage>
      {pointTool.bar}
    </div>
  )
}
