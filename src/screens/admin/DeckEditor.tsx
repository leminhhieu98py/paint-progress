import { Alert, App, Button, Descriptions, InputNumber, Space, Switch, Tooltip } from 'antd'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AREA_DIVERGENCE_THRESHOLD, areaDivergence, cellReshaped,
  cellsInBox, divergesBeyondThreshold, hasUndeclaredArea,
} from '../../domain/geometry'
import { nameBays, type BayOptions } from '../../domain/bayDetect'
import { formatGtQty } from '../../domain/goithau/stock'
import { everyStep } from '../../domain/layoutStages'
import { LAYOUT_MSG, fillMsg, sharesCeiling, splitLayoutQuantities } from '../../domain/layouts'
import { movedGround, polyOf } from '../../domain/shape'
import type { DeckLayout, MeshCell, Point } from '../../domain/types'
import { DEFAULT_QUANTITY_LABEL, DEFAULT_UNIT } from '../../domain/unit'
import {
  getDrawingUrl, listLayoutCells, saveLayoutCells, zoneImpactOf, type DeckRow,
} from '../../lib/decksApi'
import { viAreaInputProps } from '../../components/viNumberInput'
import {
  listDeckStates, listDeckWorks, type CellStateView, type DeckWork,
} from '../../lib/gsApi'
import { formatAreaM2, formatPercent } from '../../lib/format'
import { IconAction } from '../../components/IconAction'
import { MeshEditDialog, type EditKind, type PendingEdit } from './MeshEditDialog'
import { SectionCard } from '../../components/SectionCard'
import { InfoTip } from '../../components/InfoTip'
import { palette, type } from '../../theme'
import { DrawingCanvas } from '../../canvas/DrawingCanvas'
import {
  fromBays, mergeSelection, toggleSelection, withDrawn, withDrawnShape, withoutCodes,
} from '../../canvas/meshOps'
import { detectBaysFromImage } from '../../canvas/rgbFromImage'
import { useMeshHistory } from './useMeshHistory'
import { useMeshShortcuts } from './useMeshShortcuts'
import { MeshShortcutsLegend } from './MeshShortcutsLegend'
import { DrawTools } from './DrawTools'
import { useDrawTool } from './useDrawTool'
import {
  drawErrorInVietnamese, mergeErrorInVietnamese, saveErrorInVietnamese,
} from './meshErrors'


/**
 * The three ways the cell set can change. 'mesh' is a regenerated grid being
 * saved wholesale; it has no selection and no survivor, but it can still drop
 * a zoned or ticked cell, so it goes through the same gate as the other two.
 */

/**
 * The Main Deck's real across-chain, shown as the paste box's placeholder on
 * both axes so the admin sees the expected shape (numbers separated by
 * spaces or line breaks) rather than an empty box. Illustrative only -- it is
 * never read as a value, only displayed until something is typed.
 */
/**
 * Per axis, because the placeholder is read as guidance and a horizontal chain
 * shown above the vertical table teaches the wrong thing. Both are the real
 * Main Deck's own chains, so an admin holding that drawing recognises them.
 */


/** One work's recorded stage on a bay, as the editor names it. */
interface RecordedProgress {
  workName: string
  stageName: string
  color: string
}

/**
 * Which bays carry recorded progress, per code, in work order. A bay ticked in
 * two works is listed twice, because both ticks are what an edit here would
 * discard -- and a stage id no coat list explains is still progress, named as
 * such rather than dropped.
 */
function recordedProgressByCode(
  cells: { id: string; code: string }[],
  works: DeckWork[],
  states: Record<string, Record<string, CellStateView>>,
): Record<string, RecordedProgress[]> {
  const byCode: Record<string, RecordedProgress[]> = {}
  for (const cell of cells) {
    for (const w of works) {
      const stageId = states[w.work.id]?.[cell.id]?.stageId
      if (!stageId) continue
      const stage = everyStep(w).find((st) => st.id === stageId)
      ;(byCode[cell.code] ??= []).push({
        workName: w.work.name,
        stageName: stage?.name ?? 'không rõ',
        color: stage?.color ?? '#8C8C8C',
      })
    }
  }
  return byCode
}

/** "Sơn · Coat 1, Tháo giáo · Tháo giáo lửng" -- what a bay would lose. */
const describeProgress = (entries: RecordedProgress[] | undefined) =>
  (entries ?? []).map((e) => `${e.workName} · ${e.stageName}`).join(', ')

/**
 * A bay as the editor holds it (5.0.0): geometry, its quantity, and whether
 * that quantity was typed by hand (`qty_manual`, R8-SAN-4) -- a typed bay
 * keeps its value when the rest of the layout's total is shared out again.
 */
type EditorCell = MeshCell & { qtyManual: boolean }

/** What a save works on: the bays to save, the set last read or written, and the progress recorded on it by code. */
type BaysNow = { cells: EditorCell[]; saved: EditorCell[]; stages: Record<string, RecordedProgress[]> }

/** What the editor keeps of a stored bay: exactly what `saveLayoutCells` sends back. */
const toEditorCell = (c: MeshCell & { qtyManual?: boolean }): EditorCell => ({
  code: c.code, x: c.x, y: c.y, w: c.w, h: c.h, ...polyOf(c), areaM2: c.areaM2, qtyManual: Boolean(c.qtyManual),
})

/** Why the GS may not delete or reshape a bay (R8-SAN-5; the server refuses it too). */
const CELL_HAS_PROGRESS = 'Ô đã có tiến độ'
const SAVE_BUSY = 'Đang lưu ô, thử lại sau khi lưu xong'
const STALE_BAYS = 'Chưa đọc lại được dữ liệu mới nhất của bản vẽ. Các ô trên màn hình vẫn giữ nguyên và sẽ được đọc lại '
  + 'trước khi lưu.'
const TOTAL_CHANGED = 'Tổng khối lượng hoặc cách chia của bản vẽ vừa thay đổi nên chưa lưu. Làm lại thao tác vừa rồi.'
const CLOSED_TO_GS = 'Admin đã tắt «Cho Giám sát tự vẽ ô» của bản vẽ này nên không lưu được. Các ô đang vẽ vẫn giữ trên '
  + 'màn hình và lưu được khi admin bật lại.'

const toMilli = (x: number): number => Math.round(x * 1000)

/**
 * One bay's quantity, typed (R8-SAN-4): the box opens for a bay whose
 * quantity is typed -- every bay of a Nhập tay or GS layout, or one the admin
 * switched to «Nhập tay» -- and commits on Enter or when it loses focus, so
 * undo steps by value, not by keystroke.
 */
function CellQtyField({
  cell, typed, showToggle, locked, onQty, onToggle,
}: {
  cell: EditorCell
  typed: boolean
  showToggle: boolean
  /** A save is under way. */
  locked: boolean
  onQty: (value: number) => void
  onToggle: (manual: boolean) => void
}) {
  const [draft, setDraft] = useState<number | null>(cell.areaM2)
  const commit = () => {
    if (draft !== null && draft >= 0 && toMilli(draft) !== toMilli(cell.areaM2)) onQty(draft)
  }
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <span style={{ ...type.label, color: palette.textTertiary }}>{`Khối lượng ô ${cell.code}`}</span>
      <InputNumber
        aria-label="Khối lượng ô"
        style={{ width: 140 }}
        min={0}
        value={draft}
        disabled={!typed || locked}
        {...viAreaInputProps}
        onChange={(v) => setDraft(typeof v === 'number' ? v : null)}
        onPressEnter={commit}
        onBlur={commit}
      />
      {showToggle && (
        <>
          <Switch aria-label="Nhập tay" checked={cell.qtyManual} disabled={locked} onChange={onToggle} />
          <span style={type.body}>Nhập tay</span>
        </>
      )}
    </span>
  )
}

/**
 * The layout's bays only (`listLayoutCells`); works and states are the
 * deck's, keyed by cell id, so another layout's never match a bay here.
 */
const readBays = (layoutId: string, deckId: string) =>
  Promise.all([listLayoutCells(layoutId), listDeckWorks(deckId), listDeckStates(deckId)])

export function DeckEditor({
  deck,
  layout,
  mode = 'admin',
  editable = true,
  quantityLabel = DEFAULT_QUANTITY_LABEL,
  unit = DEFAULT_UNIT,
  layoutSelect,
  onSaved,
  onRefused,
  onDirtyChange,
  imageVersion = 0,
}: {
  /** The deck the layout belongs to: its id scopes the zone and progress reads. */
  deck: DeckRow
  /**
   * The ONE drawing this editor reads and writes (5.0.0, R8-SAN-10). Every
   * read and the one write are scoped to it: no other layout of the deck can
   * lose or re-split a bay from here (Review Focus 1).
   */
  layout: DeckLayout
  /**
   * 'gs': a GS drawing on a `gs_edit` layout (R8-SAN-5) -- every bay typed by
   * hand (or none, when the bays share the ceiling), no detection, no wipe,
   * and a bay with progress is never deleted or merged. The admin's ConsequenceModal flow is the 'admin' path.
   */
  mode?: 'admin' | 'gs'
  /** The layout chooser of a deck with several, in the card's header. */
  layoutSelect?: ReactNode
  /**
   * The deck's quantity and unit as A3.1 works them out from the deck's works
   * (RV6-36). `unit` null means the works disagree: the Σ line names the
   * quantity and prints the figures bare.
   */
  quantityLabel?: string
  unit?: string | null
  /**
   * Whether the deck screen is in Sửa.
   *
   * In Xem the mesh is still drawn -- checking that the bays sit where the
   * beams do is a reading task, and it is the first thing anyone does after a
   * drawing is replaced. Every control that could change or write it is gone.
   */
  editable?: boolean
  onSaved?: () => void
  /**
   * The server refused the GS this drawing, or the GS asks whether it is given
   * back: the screen reads the drawing again. False when it could not.
   */
  onRefused?: () => void | Promise<boolean>
  /** Whether there are bays on screen that are not saved (the screen asks before dropping them). */
  onDirtyChange?: (dirty: boolean) => void
  /** The screen's write counter: a change re-signs the picture (a re-upload keeps its path). */
  imageVersion?: number
}) {
  const { cells, commit: commitCells, reset: resetCells, undo, redo, clearHistory } = useMeshHistory<EditorCell>()
  const gs = mode === 'gs'
  /**
   * The bays share the ceiling by drawn area (R9B-SHAPE): the server works
   * the shares out again on every save, and this screen the same ones. Only
   * the admin types a bay here; the GS reads its quantity.
   */
  const areaSplit = sharesCeiling(layout)
  /**
   * Whether every bay's quantity is typed rather than shared out: the GS's
   * bays (R8-RUL-2) and a Nhập tay layout. Then nothing is re-split and the
   * layout's denominator is the sum of its bays.
   */
  const typedOnly = !areaSplit && (gs || layout.gsEdit || layout.qtyMode === 'manual')
  /** What the bays share, and how. */
  const sharedQty = areaSplit ? (layout.gsCeilingQty ?? 0) : layout.totalQty
  const splitMode = areaSplit ? 'area' as const : layout.qtyMode
  /** ` m²` after a figure, or nothing when the deck's works disagree on a unit (RV6-36). */
  const unitSuffix = unit === null ? '' : ` ${unit}`
  /**
   * Recorded progress per cell code, as last read from the database: one
   * entry per work the bay holds a stage in (0024). `MeshCell` itself carries
   * no stage, so this is the only place that information survives once
   * `cells` is trimmed down to geometry.
   *
   * Not re-derived on every local edit (delete/merge/generateMesh): it is a
   * fact about what is PERSISTED, refreshed only where `cells` is refreshed
   * from the server (load, and the error-recovery re-read in `apply`). A
   * generated mesh deliberately keeps showing a stale entry's colour when its
   * code collides with a persisted one -- that collision is exactly the
   * progress this edit is about to discard, and Task 7 / B2 exist so the
   * admin can see it before confirming.
   */
  const [cellStages, setCellStages] = useState<Record<string, RecordedProgress[]>>({})
  const [selected, setSelected] = useState<string[]>([])
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  /**
   * The layout's declared total, owned by the layout's own dialog (5.0.0;
   * the deck's total is the sum of its layouts). Read-only here because every
   * shared bay quantity is a part of it. Null where the bays ARE the total
   * (`typedOnly`): there is nothing declared to diverge from.
   */
  const totalArea = typedOnly ? null : sharedQty
  /**
   * How every local edit re-shares quantities (R8-SAN-4): the layout total
   * minus the typed bays, by drawn area or equally; typed bays keep theirs.
   * A total smaller than the typed bays leaves everything as it is, and the
   * save refuses it in the server's words.
   */
  const reshare = (c: EditorCell[], stored = savedCells): EditorCell[] =>
    typedOnly ? c : splitLayoutQuantities(splitMode, sharedQty, gs ? asStored(c, stored) : c).cells
  /**
   * A GS in the area split never sends a quantity: the server takes whether a
   * bay is typed, and at what, from the row stored under its code.
   */
  const asStored = (c: EditorCell[], stored: EditorCell[]): EditorCell[] => {
    const typed = new Map(stored.filter((s) => s.qtyManual).map((s) => [s.code, s.areaM2]))
    return c.map((cell) => ({ ...cell, qtyManual: typed.has(cell.code), areaM2: typed.get(cell.code) ?? cell.areaM2 }))
  }
  /** A bay that arrives from a drag or a detection: typed when the GS's, unless the bays share the ceiling. */
  const asNew = (c: MeshCell): EditorCell => ({ ...c, qtyManual: !areaSplit && (gs || layout.gsEdit) })
  /** A merged bay is typed only when every source was. */
  const asMerged = (c: MeshCell, sources: EditorCell[]): EditorCell => ({
    ...c, qtyManual: sources.length > 0 && sources.every((s) => s.qtyManual),
  })
  /** The refusal a set of bays would meet for its quantities, in the server's words, or null. */
  const quantityError = (next: EditorCell[]): string | null => {
    if (!typedOnly) return splitLayoutQuantities(splitMode, sharedQty, next).error
    if (layout.gsEdit && layout.gsCeilingQty !== null) {
      const sum = next.reduce((s, c) => s + toMilli(c.areaM2), 0)
      if (sum > toMilli(layout.gsCeilingQty)) {
        return fillMsg(LAYOUT_MSG.overCeiling, formatGtQty(sum / 1000), formatGtQty(layout.gsCeilingQty))
      }
    }
    return null
  }
  const [pending, setPending] = useState<PendingEdit<EditorCell> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { message } = App.useApp()

  /**
   * Raises a failure both ways: the Alert holds the detail and stays until it
   * is dismissed, the toast is what actually reaches the admin.
   *
   * The Alert alone was the defect. This screen is as tall as a drawing, the
   * Alert renders at the top of it, and every button that raises one of these
   * messages sits beside the drawing -- measured in the running app at 385px
   * above the top of the viewport while the admin was looking at the deck.
   * A refusal the admin cannot see is indistinguishable from a dead button,
   * and the cells stay on screen either way, because setCells only runs after
   * a write succeeds.
   */
  const fail = (msg: string) => {
    setError(msg)
    message.error(msg)
  }
  const [busy, setBusy] = useState(false)
  /**
   * A save is under way: from its first read, through the disclosure dialog,
   * to its end. What it writes is fixed when it starts, and the screen is set
   * to that once it is written, so an edit made meanwhile would vanish under
   * «Đã lưu». A ref, because the edit can come before the next render; `locked`
   * is the same thing for the controls.
   */
  const saving = useRef(false)
  const locked = busy || pending !== null
  /** Refuses an edit made during a save, and says why. */
  const refusedWhileSaving = (): boolean => {
    if (saving.current) message.warning(SAVE_BUSY)
    return saving.current
  }
  /**
   * Whether the last load left this screen holding an incomplete picture of the
   * deck. `load` fetches with Promise.all, so any one failure -- likely enough
   * on a site tether -- leaves `cells` at [] behind the error Alert, and saving
   * from there would write that empty set over the deck's real geometry.
   */
  const [loadFailed, setLoadFailed] = useState(false)
  /**
   * A re-read failed after a good read of this same layout. The bays on screen
   * are whole, only maybe out of date: they stay, unsaved edits included, and
   * the next save reads again before anything else (`readAgain`).
   */
  const stale = useRef(false)
  /** The admin took the drawing back while the GS had it open: nothing can be saved, nothing is dropped. */
  const closedToGs = gs && !layout.gsEdit
  /** Drawings are not on realtime, and a tablet may never leave this page: the notice has its own «Kiểm tra lại». */
  const [rechecking, setRechecking] = useState(false)
  const recheck = async () => {
    setRechecking(true)
    const read = await onRefused?.()
    setRechecking(false)
    if (read === false) message.warning('Chưa kiểm tra lại được. Kiểm tra kết nối rồi thử lại.')
  }
  /** Only for the detect button's own spinner -- distinct from `busy`, which gates the save/delete/merge round trips. */
  const [detecting, setDetecting] = useState(false)
  /** What a press on the drawing adds (a dragged rectangle, a shape point by point, nothing) and «Hút cạnh». */
  const draw = useDrawTool()
  /**
   * Whether the window's keys belong to this screen.
   *
   * Off until asked for, and that is not politeness. The editor shares its
   * window with the deck-area field -- where Cmd+A means "select this number",
   * the denominator of every percentage the project reports -- and with the
   * browser's own Cmd+S. A screen that took those from the moment it opened
   * would be taking them from an admin who never asked.
   */
  const [shortcuts, setShortcuts] = useState(false)

  /**
   * The bays as last read or written: what `cells` is compared with to tell
   * the screen there are unsaved bays (`onDirtyChange`).
   */
  const [savedCells, setSavedCells] = useState<EditorCell[]>([])
  /**
   * What the quantities on screen are shares of, now and when the bays last
   * came from the server: while they differ, a save reads the bays again first,
   * because the server stores the shares and the typed flags it is sent.
   */
  const shareOf = `${layout.id}:${typedOnly ? 'typed' : `${splitMode}:${sharedQty}`}`
  const sharedFor = useRef(shareOf)
  /** The same for the save under way: its dialog may stay open while the total changes. */
  const savingFor = useRef(shareOf)
  /** `shareOf` as of the latest render: a save under way runs in the render it was pressed in. */
  const latestShareOf = useRef(shareOf)
  /** The bays on screen are shares of the current total again. The steps back hold the old ones: dropped. */
  const markShared = () => {
    if (sharedFor.current !== shareOf) clearHistory()
    sharedFor.current = shareOf
  }
  /** The set on screen and the saved set at once: after a read or a write. */
  const settleCells = (next: EditorCell[]) => {
    settledRef.current += 1
    markShared()
    resetCells(next)
    setSavedCells(next)
  }
  /** Counts `settleCells`: a read that began before the last one is out of date. */
  const settledRef = useRef(0)

  /*
    Re-read when the layout's bays may have changed under the editor: another
    layout, or a new total / split / GS setting (the server re-split them). A
    new image alone keeps the bays on screen, unsaved edits included.

    A save does this too (it moves the total of a Nhập tay layout), and the
    admin draws on while the read is out: unsaved edits are never replaced by
    it. Two reads can be out at once; only the last one asked for counts.
  */
  const loadedLayout = useRef<string | null>(null)
  const takeInRef = useRef<(read: EditorCell[], again: boolean) => void>(() => {})
  const sharedCeiling = areaSplit ? layout.gsCeilingQty : null
  useEffect(() => {
    let superseded = false
    const load = async () => {
      try {
        let settled: number
        let answer: Awaited<ReturnType<typeof readBays>>
        do {
          // Read again when a save landed meanwhile: this answer may be older than it.
          settled = settledRef.current
          answer = await readBays(layout.id, deck.id)
          if (superseded) return
        } while (settled !== settledRef.current)
        const [c, works, states] = answer
        const read = c.map(toEditorCell)
        // The first read of a layout replaces whatever is there: that is no edit of its bays.
        takeInRef.current(read, loadedLayout.current === layout.id)
        loadedLayout.current = layout.id
        setSavedCells(read)
        setCellStages(recordedProgressByCode(c, works, states))
        stale.current = false
        setLoadFailed(false)
        setError(null)
      } catch (e) {
        if (superseded) return
        const known = loadedLayout.current === layout.id
        stale.current = known
        setLoadFailed(!known)
        setError(known ? STALE_BAYS : (e as Error).message)
      }
    }
    void load()
    return () => { superseded = true }
  }, [deck.id, layout.id, layout.totalQty, layout.qtyMode, layout.gsEdit, areaSplit, sharedCeiling])

  /*
    The picture, re-signed whenever anything about it may have changed --
    including a re-upload to the same path with the same size, which only the
    screen's write counter (`imageVersion`) can tell. The counter also goes
    on the URL, so neither the browser nor the canvas keeps the old image.
  */
  useEffect(() => {
    if (!layout.imagePath) return
    let cancelled = false
    getDrawingUrl(layout.imagePath)
      .then((url) => { if (!cancelled) setImageUrl(`${url}${url.includes('?') ? '&' : '?'}v=${imageVersion}`) })
      .catch((e: Error) => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [layout.imagePath, layout.imageW, layout.imageH, layout.drawingName, layout.drawingPage, imageVersion])

  /** Bays on screen that are not saved yet. */
  const dirty = useMemo(() => JSON.stringify(cells) !== JSON.stringify(savedCells), [cells, savedCells])
  // What a read does to the bays on screen, as of the latest render: the read outlives the one that asked for it.
  useLayoutEffect(() => {
    latestShareOf.current = shareOf
    takeInRef.current = (read, again) => {
      if (!saving.current) markShared()
      if (!again || (!dirty && !saving.current)) resetCells(read)
      // The edits stay, on the new total. A save under way settles the screen itself.
      else if (!saving.current) resetCells(reshare(cells, read))
    }
  })
  /** Points of «Vẽ tự do» not closed yet. */
  const [pointsPending, setPointsPending] = useState(false)
  // The GS draws in a dialog, which a tap beside it closes: there, points not closed yet are asked about too.
  const unsaved = dirty || (gs && pointsPending)
  useEffect(() => {
    onDirtyChange?.(unsaved)
  }, [unsaved, onDirtyChange])

  const sumCellArea = useMemo(() => cells.reduce((s, c) => s + c.areaM2, 0), [cells])
  // No cells means nothing to diverge FROM: the divergence of an empty set
  // against a declared area is 100% by arithmetic, which would put a
  // "lệch 100,0%" banner on every deck the admin has not drawn a mesh on yet.
  const diverges = totalArea !== null && cells.length > 0 && divergesBeyondThreshold(totalArea, cells)
  const divergence = totalArea === null ? 0 : areaDivergence(totalArea, cells)
  const undeclaredArea = totalArea !== null && hasUndeclaredArea(totalArea, cells)
  const cellsQuantityError = quantityError(cells)
  /** The GS may not delete or reshape a bay with progress (R8-SAN-5): refused here before the server does. */
  const lockedForGs = (codes: string[], stages = cellStages) => gs && codes.some((code) => (stages[code]?.length ?? 0) > 0)
  /** The one bay selected, whose quantity the toolbar shows. */
  const selectedCell = editable && selected.length === 1 ? cells.find((c) => c.code === selected[0]) : undefined

  /**
   * Stage colour per cell code, fed to DrawingCanvas so the admin can see
   * which cells carry recorded progress while choosing what to select --
   * Task 7 established that a cell keeps its own stage colour underneath the
   * selection overlay; this is what actually supplies it. Not cosmetic: the
   * confirmation gate in reviewEdit warns that an edit will discard recorded
   * progress, and this is the only way to see which cells that would be
   * BEFORE picking a selection, not after.
   */
  const cellColors = useMemo(() => {
    const colors: Record<string, string> = {}
    for (const cell of cells) {
      // The first work's coat, in work order: one colour per bay is all the
      // canvas can show, and the point here is "carries progress", not which.
      const first = cellStages[cell.code]?.[0]
      if (first) colors[cell.code] = first.color
    }
    return colors
  }, [cells, cellStages])



  /**
   * Replaces the cell set and remembers what it replaced, so the edit can be
   * taken back. Every local edit goes through here; the ones that come back
   * from the server do not.
   */
  /**
   * Takes the selected bays off the screen, and re-shares the deck's area over
   * what is left.
   *
   * Local, unlike the button of the same name: the admin curating 180 bays
   * deletes a dozen and saves once, and a write per keystroke would also put
   * the zone-and-progress gate in front of them a dozen times. The gate still
   * runs, at the save -- reviewEdit reads every persisted code the new set no
   * longer contains, which is exactly what these deletes took away.
   */
  const deleteSelected = () => {
    if (selected.length === 0 || refusedWhileSaving()) return
    if (lockedForGs(selected)) {
      fail(CELL_HAS_PROGRESS)
      return
    }
    commitCells(withoutCodes(cells, selected, reshare))
    setSelected([])
  }

  /** A bay's quantity typed into the box (R8-SAN-4), the rest re-shared. */
  const setCellQty = (code: string, value: number) => {
    if (refusedWhileSaving()) return
    commitCells(reshare(cells.map((c) => (c.code === code
      // Typed is typed in every mode (`qty_manual`, as the server records it).
      ? { ...c, areaM2: toMilli(value) / 1000, qtyManual: true }
      : c))))
  }

  /** «Nhập tay» on or off: on keeps the bay's quantity fixed, off gives it a share again. */
  const setCellManual = (code: string, manual: boolean) => {
    if (refusedWhileSaving()) return
    commitCells(reshare(cells.map((c) => (c.code === code ? { ...c, qtyManual: manual } : c))))
  }


  /**
   * Adds the bay the admin drew, and re-shares the layout's total across the
   * new set (`reshare`; a typed-only layout shares nothing).
   *
   * Re-sharing is not optional: every shared quantity is a part of the layout
   * total, so a bay added without it leaves the cells summing to more than the
   * layout is, and every percentage the project reports reads low.
   */
  const onCellDraw = (rect: { x: number; y: number; w: number; h: number }, snap: boolean) => {
    addDrawn(() => withDrawn(cells, rect, reshare, asNew, snap ? undefined : 0))
  }
  /** The same for a shape drawn point by point; false leaves its points on the drawing. */
  const onShapeDraw = (points: Point[]): boolean => addDrawn(() => withDrawnShape(cells, points, reshare, asNew))
  const addDrawn = (added: () => EditorCell[]): boolean => {
    if (refusedWhileSaving()) return false
    try {
      commitCells(added())
      setError(null)
      return true
    } catch (e) {
      fail(drawErrorInVietnamese(e as Error))
      return false
    }
  }

  /**
   * Reads the bays out of the drawing inside `region` and makes them the deck's
   * cells, replacing whatever was there.
   *
   * Cells, not guides: a bay is a closed region on the sheet, and the sheet's
   * bays are not the crossings of a grid -- one wide where nothing divides it,
   * three narrow where beams do. There is nothing to generate afterwards, so
   * this sets `cells` and the admin can go straight to curating them.
   *
   * Quantities are shared from the layout total (`reshare`): a detected bay
   * carries no printed dimension, so its quantity is its share of the
   * layout's pixels (Theo diện tích vẽ) or an equal share (Chia đều).
   *
   * Wrapped in its own busy flag (`detecting`), not `apply`'s `busy`: this
   * touches no persisted data and gates nothing else on screen, so tying it to
   * the same flag would needlessly disable Save/Delete/Merge while a detection
   * that has nothing to do with them is in flight.
   */
  const detectGrid = async (options: BayOptions = {}) => {
    if (!imageUrl || refusedWhileSaving()) return
    setDetecting(true)
    setError(null)
    try {
      const bays = await detectBaysFromImage(imageUrl, options)
      // Finished while a save was running: not taken, and said so.
      if (refusedWhileSaving()) return
      commitCells(fromBays(nameBays(bays), reshare, asNew))
      setSelected([])
    } catch {
      // The pixel pass and the browser Image load are the only things that can
      // fail here (a broken URL, a CORS-tainted canvas, decode failure). None of
      // that is the admin's to fix by retyping anything, so this is a plain
      // refusal, not a validation message -- and it must say something rather
      // than leave the screen exactly as it was with no sign anything happened.
      fail('Không tự động dò được ô từ bản vẽ này. Kiểm tra lại bản vẽ đã tải lên.')
    } finally {
      setDetecting(false)
    }
  }





  /**
   * Every save, from its first read to its end: `saving` shuts out edits and a
   * second save all the way, `busy` marks the round trips. `review` says
   * whether it left the disclosure dialog open; the save is then ended by the
   * dialog, cancelled (`cancelSave`) or applied. A double-tap on a tablet used
   * to fire two overlapping passes, and whichever one's `pending` landed second
   * was the proposal confirmed -- possibly not the one that was read.
   *
   * `review` works on the bays it is given, not on the render's: they are
   * newer when a failed re-read had to be made up for first.
   */
  const startSave = async (review: (now: BaysNow) => Promise<boolean>) => {
    if (saving.current) return
    saving.current = true
    savingFor.current = shareOf
    setBusy(true)
    let asking = false
    try {
      const now = stale.current || sharedFor.current !== shareOf ? await readAgain() : { cells, saved: savedCells, stages: cellStages }
      asking = now !== null && await review(now)
    } finally {
      saving.current = asking
      setBusy(false)
    }
  }
  /** The re-read that failed, at the start of a save: taken in as it would have been. Null, and said, if it fails again. */
  const readAgain = async (): Promise<BaysNow | null> => {
    // First: a newer re-read may fail while this one is out.
    stale.current = false
    try {
      const [c, works, states] = await readBays(layout.id, deck.id)
      const saved = c.map(toEditorCell)
      const now = { cells: dirty ? reshare(cells, saved) : saved, saved, stages: recordedProgressByCode(c, works, states) }
      markShared()
      resetCells(now.cells)
      setSavedCells(saved)
      setCellStages(now.stages)
      return now
    } catch {
      stale.current = true
      fail(STALE_BAYS)
      return null
    }
  }
  const cancelSave = () => {
    saving.current = false
    setPending(null)
  }

  const beginMerge = async () => {
    if (!cells.some((c) => selected.includes(c.code)) || refusedWhileSaving()) return
    setError(null)
    await startSave(async (now) => {
      if (lockedForGs(selected, now.stages)) {
        fail(CELL_HAS_PROGRESS)
        return false
      }
      let merge
      try {
        merge = mergeSelection(now.cells, selected, asMerged)
      } catch (e) {
        fail(mergeErrorInVietnamese((e as Error).message))
        return false
      }
      // The survivor is named from the merged cell itself, not from next's last
      // element: its identity is what the progress-loss warning turns on.
      // Re-shared like any other edit: the bays left share the layout total.
      const { next, inheritFrom, survivor } = merge
      // Spec 8.3: the survivor inherits every zone its sources belonged to.
      return reviewEdit('merge', reshare(next, now.saved), now.stages, { inheritFrom, survivor })
    })
  }

  /**
   * The one gate every cell-set replacement goes through: name the zones and
   * the recorded progress this edit would cost, and either apply it or hold it
   * behind the confirmation dialog.
   *
   * The warning is possible precisely BECAUSE cells are matched by code. A
   * regenerated mesh mints no ids and knows nothing about zones, but it reuses
   * R1C1, R1C2, ... -- so its codes collide with persisted cells that a zone
   * plans and a GS has ticked. Comparing the proposal's codes against the
   * persisted ones is what turns "this cell has no id yet" into "this cell is
   * about to take a zoned, ticked cell's place", which is the whole disclosure.
   * Saving a mesh without coming through here would bypass it silently.
   *
   * It is also where the two refusals live. Everything else here discloses and
   * lets the admin decide, because the admin knows things this screen does not;
   * these two are cases where no answer they could give makes the write correct.
   *
   * True when it left the dialog open.
   */
  const reviewEdit = async (
    kind: EditKind,
    next: EditorCell[],
    stages: BaysNow['stages'],
    opts: { inheritFrom?: Record<string, string[]>; survivor?: string } = {},
  ): Promise<boolean> => {
    setError(null)
    const inheritFrom = opts.inheritFrom ?? {}

    // Saving state that is known to be incomplete cannot be right, whatever the
    // admin decides, so this is a refusal and not a disclosure.
    if (loadFailed) {
      fail(
        'Không lưu được: lần tải dữ liệu gần nhất thất bại nên lưới ô trên màn hình có thể '
        + 'chưa đầy đủ. Đóng và mở lại sàn này để tải lại dữ liệu trước khi lưu.',
      )
      return false
    }
    if (closedToGs) {
      // The notice above the drawing holds the text already.
      message.error(CLOSED_TO_GS)
      return false
    }
    // Cells against a zero total: every ratio divides by the layout's total, so
    // this write cannot produce a correct number no matter what else is right.
    // Judged on `next`, not on what is currently on screen -- clearing the cell
    // set is a legitimate way out of this state.
    if (totalArea !== null && hasUndeclaredArea(totalArea, next)) {
      fail('Không lưu được: bản vẽ chưa có tổng khối lượng. Nhập tổng khối lượng ở «Sửa» bản vẽ trước khi lưu.')
      return false
    }
    // Typed bays above the layout total, or GS bays above the ceiling: the
    // server refuses both (contract §3.6 steps 5 and 7), said here first.
    const refused = quantityError(next)
    if (refused) {
      fail(refused)
      return false
    }

    try {
      const persisted = await listLayoutCells(layout.id)
      // What this edit takes away. A delete or a merge takes the selection; a
      // regenerated mesh has no selection, so it takes every persisted cell
      // whose code the new mesh no longer contains.
      //
      // A merge's survivor is NOT taken away: its code is in nextCodes, so
      // saveLayoutCells updates its row in place and it keeps its id, its zone_cells
      // links and its recorded stage. Excluding it here is what stops the gate
      // announcing "Zone 1: R1C1" -- and so crying wolf on the most common
      // authoring operation there is -- over a cell that never leaves its zone.
      const nextCodes = new Set(next.map((c) => c.code))
      const touched = kind === 'mesh'
        ? persisted.filter((p) => !nextCodes.has(p.code))
        : persisted.filter((p) => selected.includes(p.code) && p.code !== opts.survivor)
      const impact = await zoneImpactOf(deck.id, touched.map((p) => p.id))

      // Which of the touched cells carry recorded progress that this edit
      // discards. For a delete or a mesh save that is all of them; for a merge
      // the survivor is already out of `touched`, for the same reason.
      const progressLoss = touched
        .filter((p) => (stages[p.code]?.length ?? 0) > 0)
        .map((p) => ({ code: p.code, stageName: describeProgress(stages[p.code]) }))

      // Cells whose code survives this edit -- so their recorded stage
      // survives with it, untouched by saveLayoutCells -- but whose area moves by
      // more than CELL_RESHAPE_THRESHOLD, or which now lies elsewhere (deleted,
      // then drawn again under the code it freed). That stage's "completed"
      // area then quietly covers a different extent than whoever ticked it
      // inspected, with no other signal that it happened. Where the bays share
      // the ceiling every quantity moves with every bay added, as the admin was
      // told when switching it on: there only the ground counts.
      const reshaped = persisted
        .filter((p) => (stages[p.code]?.length ?? 0) > 0 && nextCodes.has(p.code))
        .flatMap((p) => {
          const match = next.find((n) => n.code === p.code)
          if (!match) return []
          const quantity = !areaSplit && cellReshaped(p.areaM2, match.areaM2)
          if (!quantity && !movedGround(p, match)) return []
          return [{
            code: p.code,
            stageName: describeProgress(stages[p.code]),
            fromAreaM2: p.areaM2,
            toAreaM2: match.areaM2,
            quantity,
          }]
        })

      // Leaving the deck with no cells at all. Counted from the persisted set,
      // so a deck that has no cells yet is not accused of losing any -- saving
      // guides and an area before the mesh exists is ordinary work, and a
      // dialog announcing "0 cells will be removed" would be noise.
      const wipes = next.length === 0 ? persisted.length : 0

      if (impact.length > 0 || progressLoss.length > 0 || reshaped.length > 0 || wipes > 0) {
        setPending({ kind, cells: next, impact, inheritFrom, progressLoss, reshaped, wipes })
        return true
      }
      await apply(next, inheritFrom)
    } catch (e) {
      fail(saveErrorInVietnamese((e as Error).message))
    }
    return false
  }

  /**
   * The one write: this layout's complete bay set, with each bay's typed flag
   * and the merge relinks, in ONE `save_layout_cells` transaction scoped to
   * the layout server-side (contract §3.6). It replaced `syncCells`, which
   * diffed the whole deck in three round trips. The layout's total and mode
   * are never sent from here: they belong to the layout's dialog (and the GS
   * may not send them at all).
   */
  const apply = async (next: EditorCell[], inheritFrom: Record<string, string[]> = {}) => {
    // A re-read failed since `next` was worked out: the next save works it out again.
    if (stale.current) {
      fail(STALE_BAYS)
      cancelSave()
      return
    }
    if (savingFor.current !== latestShareOf.current) {
      fail(TOTAL_CHANGED)
      cancelSave()
      return
    }
    setBusy(true)
    try {
      await saveLayoutCells(layout.id, next, { inheritFrom })
      settleCells(next)
      // The written set is the new floor: see useMeshHistory for why undoing
      // past a write is not offered.
      clearHistory()
      setSelected([])
      onSaved?.()
      setPending(null)
      setError(null)
      // The only signal the write landed. The canvas looks identical before and
      // after a save -- the admin drew the change, so seeing it proves nothing --
      // and the dialog closes on failure too.
      message.success(`Đã lưu hình học ô · ${next.length} ô`)
    } catch (e) {
      fail(saveErrorInVietnamese((e as Error).message))
      setPending(null)
      // Taken back by the admin meanwhile: what the GS drew stays, for when it is given again.
      if (gs && (e as Error).message === LAYOUT_MSG.gsCannotDraw) {
        stale.current = true
        onRefused?.()
        return
      }
      // The save is one transaction now, so a refusal leaves the layout as it
      // was; the re-read still matters -- another admin or the GS may have
      // saved this layout meanwhile (contract §7 risk 5: the loser re-saves
      // from fresh data), and the screen must show what the database holds.
      try {
        const [fresh, works, states] = await readBays(layout.id, deck.id)
        settleCells(fresh.map(toEditorCell))
        setCellStages(recordedProgressByCode(fresh, works, states))
      } catch {
        // Now the screen matches neither the database nor a successful read:
        // the next save reads before it writes this over the deck.
        stale.current = true
      }
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  /**
   * Saves the bays on screen, or `wipe`s them all. Never shared out again
   * here: bays from before the drawings had shares may not add up to the
   * total, and a save alone must not move them.
   */
  const saveMesh = (wipe = false) => startSave((now) => reviewEdit('mesh', wipe ? [] : now.cells, now.stages))

  // The save as of the latest render: a blurred field's draft is in its closure.
  const latestSave = useRef(() => {})
  useLayoutEffect(() => {
    latestSave.current = () => void saveMesh()
  })
  /** Cmd+S: leaves the field being typed in first, so its draft commits, then saves on the next tick. */
  const requestSave = () => {
    if (saving.current) return
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    setTimeout(() => latestSave.current(), 0)
  }

  /**
   * The window's keys, while the admin has handed them over (see
   * useMeshShortcuts for the key map and why it is re-bound every render).
   */
  useMeshShortcuts(shortcuts, {
    // Hands the keys back first: the save opens a dialog on the paths that
    // need confirming, and the dialog's own keyboard is not this screen's.
    onSave: () => {
      setShortcuts(false)
      requestSave()
    },
    onClear: () => setSelected([]),
    onSelectAll: () => setSelected(cells.map((c) => c.code)),
    onUndo: () => !refusedWhileSaving() && undo(),
    onRedo: () => !refusedWhileSaving() && redo(),
    onMerge: () => void beginMerge(),
    onToggleDraw: () => draw.toggle('rect'),
    onToggleFreeDraw: () => draw.toggle('shape'),
    onDelete: deleteSelected,
    busy: locked,
  })

  return (
    <SectionCard
      code="A3.3"
      title="Phân ô"
      facts={[cells.length > 0 ? { value: cells.length, label: 'ô đã dựng' } : { label: 'chưa dựng ô' }]}
      collapsible
      bodyPadding="16px 20px 20px"
      extra={
        editable || layoutSelect ? (
          <Space size={8}>
            {layoutSelect}
            {editable && selected.length > 0 && (
              // The GS's selection names why it cannot be deleted or merged
              // (R8-SAN-5) on hover, as a disabled action would.
              <Tooltip title={lockedForGs(selected) ? CELL_HAS_PROGRESS : undefined}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    ...type.micro,
                    color: palette.accent,
                    background: palette.accentTint,
                    padding: '7px 12px',
                    borderRadius: 999,
                  }}
                >
                  <span
                    aria-hidden
                    style={{ width: 6, height: 6, borderRadius: '50%', background: palette.accent }}
                  />
                  {`${selected.length} ô đang chọn`}
                </span>
              </Tooltip>
            )}
            {/* Icon actions (ACT-01). Wiping is the admin's alone. */}
            {editable && !gs && (
              <IconAction
                verb="clear"
                label="Xoá toàn bộ lưới ô"
                danger
                disabled={locked || cells.length === 0}
                onClick={() => void saveMesh(true)}
              />
            )}
            {editable && (
              <IconAction
                verb="save"
                label="Lưu hình học ô"
                type="primary"
                loading={busy}
                disabled={closedToGs}
                onClick={() => void saveMesh()}
              />
            )}
          </Space>
        ) : undefined
      }
    >
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      {error && <Alert type="error" message={error} closable onClose={() => setError(null)} />}

      {closedToGs && (
        <Alert
          type="warning"
          showIcon
          message={CLOSED_TO_GS}
          action={<Button loading={rechecking} onClick={() => void recheck()}>Kiểm tra lại</Button>}
        />
      )}

      {cellsQuantityError && <Alert type="error" message={cellsQuantityError} />}

      {/*
        Error level, not warning, and not closable: this is not a discrepancy to
        weigh up, it is a deck whose every reported percentage is guaranteed to
        be 0 until the field above it is filled in. The divergence banner cannot
        cover it -- areaDivergence returns 0 for a zero total to avoid dividing
        by zero, which reads as "no divergence" -- and computeProjectProgress
        gives such a deck weight 0, so it also contributes nothing to the project
        rollup. Silently, and permanently.
      */}
      {undeclaredArea && (
        <Alert
          type="error"
          message="Tiến độ của bản vẽ là 0% cho tới khi nhập tổng khối lượng."
        />
      )}

      {diverges && totalArea !== null && (
        <Alert
          type="warning"
          // areaDivergence is signed: positive means the cells under-cover the
          // declared area (thiếu = short), negative means they over-cover it
          // (vượt = exceeds). Naming the direction here means the admin does
          // not have to open the description to know which way to correct.
          message={
            <>
              {`Tổng khối lượng các ô ${divergence > 0 ? 'thiếu' : 'vượt'} ${formatPercent(Math.abs(divergence))} so với tổng khối lượng bản vẽ`}
              <InfoTip
                text={`Kiểm tra khoảng cách đường chia khi lệch quá ${formatPercent(AREA_DIVERGENCE_THRESHOLD)}, trừ khi sàn có opening hoặc E-house không phải ô.`}
              />
            </>
          }
          description={`Các ô cộng lại ${formatAreaM2(sumCellArea)}${unitSuffix}, bản vẽ khai báo ${formatAreaM2(totalArea)}${unitSuffix}.`}
        />
      )}

      <Descriptions size="small" column={2} bordered items={[
        { key: 'cells', label: 'Số ô', children: cells.length },
        { key: 'sum', label: `Σ ${quantityLabel} ô${unit === null ? '' : ` (${unit})`}`, children: formatAreaM2(sumCellArea) },
      ]} />

      {/*
        Detect first, hand-tune after: moving either slider replaces every
        guide on screen from the cached profile, so a hand-placed guide does
        not survive a later slider move. The note below says so; nothing here
        stops the admin using it anyway, the same way nothing stops them
        clicking "Sinh lưới ô" over cells they already curated -- both are
        ordinary, reversible authoring actions, not destructive-edit territory
        (see PendingEdit / reviewEdit, which gate deck-level SAVES, not local
        edits to the working guide table).
      */}
      {editable && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 9,
            flexWrap: 'wrap',
            padding: '13px 20px',
            margin: '0 -20px',
            background: palette.bgSubtle,
            borderTop: `1px solid ${palette.borderSplit}`,
            borderBottom: `1px solid ${palette.borderSplit}`,
          }}
        >
          {/* Detection replaces every bay: the admin's, never the GS's. */}
          {!gs && (
            <IconAction
              verb="detect"
              label="Tự động dò ô từ bản vẽ"
              tooltip="Tự động dò ô từ bản vẽ và thay toàn bộ ô đang có."
              loading={detecting}
              disabled={!imageUrl || shortcuts || locked}
              onClick={() => void detectGrid()}
            />
          )}
          {/*
            One button for the whole working session. Off, it is the way in; on,
            it is the way out -- and the way out is the save in the header, so
            there is no third state where the admin has been editing and has
            nowhere to put it.
          */}
          <IconAction
            verb="editMode"
            label={shortcuts ? 'Thoát hiệu chỉnh ô' : 'Hiệu chỉnh ô'}
            tooltip={shortcuts ? 'Đang hiệu chỉnh — bấm để thoát' : 'Hiệu chỉnh ô: gộp / xoá / vẽ ô bằng phím tắt'}
            type={shortcuts ? 'primary' : 'default'}
            onClick={() => setShortcuts((on) => !on)}
          />
          <DrawTools draw={draw} disabled={!imageUrl || locked} />
          {/* What the rectangle tool waits for; «Vẽ tự do» says its own beside its buttons. */}
          {draw.tool === 'rect' && (
            <span style={{ marginLeft: 'auto', ...type.caption, color: palette.textTertiary }}>
              Kéo một khung vào chỗ còn thiếu ô.
            </span>
          )}
          {/*
            One bay selected: its quantity (R8-SAN-4). The box opens for a
            typed bay; «Nhập tay» is offered where a layout shares its total
            out (Theo diện tích vẽ / Chia đều). Keyed by the bay and its value
            so a committed or undone change is what the box shows next.
          */}
          {selectedCell && (
            <CellQtyField
              key={`${selectedCell.code}:${selectedCell.areaM2}:${selectedCell.qtyManual}`}
              cell={selectedCell}
              typed={typedOnly || (selectedCell.qtyManual && !gs)}
              showToggle={!typedOnly && !gs}
              locked={locked}
              onQty={(v) => setCellQty(selectedCell.code, v)}
              onToggle={(on) => setCellManual(selectedCell.code, on)}
            />
          )}
        </div>
      )}

      {editable && shortcuts && <MeshShortcutsLegend />}

      {imageUrl && layout.imageW && layout.imageH ? (
        <DrawingCanvas
          imageUrl={imageUrl}
          imageW={layout.imageW}
          imageH={layout.imageH}
          cells={cells}
          selectedCodes={editable ? selected : []}
          cellColors={cellColors}
          // Pan and zoom in BOTH modes. Checking that the bays sit on the beams
          // is the first thing anyone does after a drawing is replaced, and at
          // fit-to-width a 200-bay deck is unreadable.
          panZoom
          onCellDraw={editable && draw.tool === 'rect' ? onCellDraw : undefined}
          onShapeDraw={editable && draw.tool === 'shape' ? onShapeDraw : undefined}
          onPointsPending={setPointsPending}
          snapEdges={draw.snapEdges}
          // Shift-drag belongs to the same opt-in as the keys: it is the
          // mouse half of the same way of working, and an admin who has not
          // asked for it should not find their drags doing something new.
          onSelectDraw={
            editable && shortcuts ? (rect) => setSelected(cellsInBox(cells, rect)) : undefined
          }
          onCellClick={
            editable
              ? (code, additive) => setSelected((prev) => toggleSelection(prev, code, additive))
              : undefined
          }
        />
      ) : (
        <Alert type="info" message="Bản vẽ này chưa có ảnh. Tải bản vẽ (PDF) lên trước khi dò ô." />
      )}

      <MeshEditDialog
        pending={pending}
        busy={busy}
        onCancel={cancelSave}
        onConfirm={() => pending && void apply(pending.cells, pending.inheritFrom)}
      />
    </Space>
    </SectionCard>
  )
}
