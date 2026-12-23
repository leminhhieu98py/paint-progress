import { Alert, App, Segmented, Select, Spin } from 'antd'
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { DrawingCanvas } from '../../../canvas/DrawingCanvas'
import { fromBays, mergeSelection, toggleSelection, withDrawn, withDrawnShape, withoutCodes } from '../../../canvas/meshOps'
import { detectBaysFromImage } from '../../../canvas/rgbFromImage'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { nameBays } from '../../../domain/bayDetect'
import { cellsInBox } from '../../../domain/geometry'
import { drawingColors } from '../../../domain/goithau/bands'
import { zoneToMeshCell } from '../../../domain/goithau/mapping'
import { GT_MSG } from '../../../domain/goithau/messages'
import { planOverlay } from '../../../domain/goithau/planZones'
import { zoneColorMap } from '../../../domain/lens'
import { itemLabel, leafNodes } from '../../../domain/goithau/tree'
import type { GtDrawing, GtEditorZone, GtPackageData, GtPlanZone } from '../../../domain/goithau/types'
import { normalizeText, textLength } from '../../../domain/goithau/validation'
import { prorateItemZones } from '../../../domain/goithau/zoneAreas'
import { nextZoneCode, renumberCodes } from '../../../domain/goithau/zoneCodes'
import { polyOf } from '../../../domain/shape'
import type { MeshCell, Point } from '../../../domain/types'
import { loadPlanSlice } from '../../../lib/goithauApi/plans'
import { saveZones } from '../../../lib/goithauApi/zones'
import { formatAreaM2 } from '../../../lib/format'
import { categoricalColor, palette, space, type } from '../../../theme'
import { MeshShortcutsLegend } from '../../admin/MeshShortcutsLegend'
import { drawErrorInVietnamese, saveErrorInVietnamese } from '../../admin/meshErrors'
import { DrawTools } from '../../admin/DrawTools'
import { useDrawTool } from '../../admin/useDrawTool'
import { useMeshHistory } from '../../admin/useMeshHistory'
import { useMeshShortcuts } from '../../admin/useMeshShortcuts'
import { GtNotFound } from '../GtGate'
import { GtPage } from '../components/GtPage'
import { GT_HREF } from '../gtSections'
import { useGtSlice } from '../package/useGtSlice'
import { useGtPackage } from '../package/usePackageData'
import { SetActualModal } from '../plan/SetActualModal'
import { AssignItemPopover, type AssignOption } from './AssignItemPopover'
import { PlanZoneModal } from './PlanZoneModal'
import { PlanZonePanel } from './PlanZonePanel'
import { RenameCodesModal } from './RenameCodesModal'
import { ZoneSidePanel, type EditorItemRow } from './ZoneSidePanel'

/** gt_code_list's shape: the first 20 codes, comma-separated, then ', …'. */
const codeList = (codes: string[]): string => codes.slice(0, 20).join(', ') + (codes.length > 20 ? ', …' : '')

/** The editor's own refusals (contract §6.6, R-MERGE). */
const DETECT_LOCKED = 'Bản vẽ có zone đã có tiến độ, không dò lại được'
const DETECT_FAILED = 'Không tự động dò được zone từ bản vẽ này. Kiểm tra lại bản vẽ đã tải lên.'
const MERGE_MIXED = 'Chỉ gộp được các zone cùng hạng mục hoặc cùng chưa gán'
const mergeLocked = (codes: string[]) => `Zone đã có tiến độ, không gộp được: ${codeList(codes)}`
const deleteLocked = (codes: string[]) => `Zone đã có tiến độ, không xoá được: ${codeList(codes)}`
const ASSIGN_LOCKED = 'Zone đã có tiến độ, không đổi hạng mục được'
const RELOAD_FAILED = 'Không tải lại được bản vẽ, hãy tải lại trang trước khi lưu tiếp'
const SAVE_BUSY = 'Đang lưu zone, thử lại sau khi lưu xong'
/** The Kế hoạch mode's refusals (contract-p23 §5.4). */
const SAVE_FIRST = 'Lưu zone trước khi chuyển sang Kế hoạch'
const OTHER_ITEM = 'Chỉ chọn zone của hạng mục đang chọn'
const NO_ZONES_ITEM = 'Bản vẽ chưa có hạng mục theo zone'
/** The fill of another item's zones in the Kế hoạch mode. */
const DIMMED = 0.25
/** `?che-do=ke-hoach`: the editor's Kế hoạch mode (GT-PLAN-3). */
const MODE_PARAM = 'che-do'
const PLAN_MODE = 'ke-hoach'
type EditorMode = 'zones' | 'plan'

/** The count of a selection, beside the drawing's tools. */
function SelectionPill({ count }: { count: number }) {
  if (count === 0) return null
  return (
    <span
      style={{
        display: 'inline-flex', alignItems: 'center', gap: space.sm, ...type.micro,
        color: palette.accent, background: palette.accentTint, padding: '7px 12px', borderRadius: 999,
      }}
    >
      <span aria-hidden style={{ width: 6, height: 6, borderRadius: '50%', background: palette.accent }} />
      {`${count} zone đang chọn`}
    </span>
  )
}

/**
 * The geometry's refusals (merge, draw) in zone words. The deck editor's
 * mapping of a merge (meshErrors) says «ô»; the markers are the same.
 */
function meshErrorInZoneWords(error: Error): string {
  const { message } = error
  if (message.includes('solid rectangle')) {
    return 'Các zone đã chọn phải ghép thành một hình chữ nhật kín. Bỏ chọn zone lẻ, hoặc chọn thêm zone để bù chỗ trống.'
  }
  if (message.includes('overlapping cells')) return 'Các zone đã chọn bị trùng nhau nên không gộp được.'
  if (message.includes('at least two cells')) return 'Cần chọn ít nhất hai zone để gộp.'
  if (message.includes('same cell more than once')) return 'Danh sách zone chọn có zone bị lặp lại. Bỏ chọn rồi chọn lại.'
  if (message.includes('not a rectangle')) return 'Chỉ gộp được các zone hình chữ nhật'
  return drawErrorInVietnamese(error, 'zone')
}

/** A zone's area follows nothing but what is typed or shared for it (R-MERGE): no re-share after an edit. */
const asIs = (zones: GtEditorZone[]) => zones

/** A zone that has just appeared on the drawing: new, unassigned, at the area it came with (0 m²). */
const fresh = (cell: MeshCell): GtEditorZone => ({ ...cell, id: null, itemId: null, areaManual: false, locked: false })

/** The drawing's zones as the editor holds them; a zone with any event, undone ones included, is locked (CR-16). */
function editorZonesOf(data: GtPackageData, drawingId: string): GtEditorZone[] {
  const progressed = new Set(data.zoneEvents.map((e) => e.zoneId))
  return data.zones
    .filter((z) => z.drawingId === drawingId)
    .map((z) => ({
      code: z.code, x: z.x, y: z.y, w: z.w, h: z.h, ...polyOf(z), areaM2: z.areaM2,
      id: z.id, itemId: z.itemId, areaManual: z.areaManual, locked: progressed.has(z.id),
    }))
}

/**
 * `/goi-thau/:packageId/cau-hinh/ban-ve/:drawingId` (GT-DRW-1..6, contract
 * §6.6), admin only (GtGate), desktop only: the drawing's zones, edited the
 * way the deck editor edits bays -- detect, draw (I), merge (M), box select,
 * undo, the same keys -- then assigned to leaf items, coded and given their
 * m². Nothing is written until «Lưu zone». Its «Kế hoạch» mode
 * (`?che-do=ke-hoach`, GT-PLAN-3, CR3-21) groups saved zones into plan zones,
 * with no mesh tool; it is refused while zone changes are unsaved.
 */
export function GtZoneEditor() {
  const { drawingId = '' } = useParams()
  const { data } = useGtPackage()
  const drawing = data.drawings.find((d) => d.id === drawingId)
  if (drawing === undefined) return <GtNotFound />
  return <DrawingZoneEditor key={drawing.id} drawing={drawing} />
}

function DrawingZoneEditor({ drawing }: { drawing: GtDrawing }) {
  const { message } = App.useApp()
  const navigate = useNavigate()
  const { data, urls, nodes, reload } = useGtPackage()
  const { pkg } = data
  const [params, setParams] = useSearchParams()
  const planMode = params.get(MODE_PARAM) === PLAN_MODE
  const [initial] = useState(() => editorZonesOf(data, drawing.id))
  const { cells, commit: record, reset, undo, redo, clearHistory } = useMeshHistory<GtEditorZone>(initial)
  const [selected, setSelected] = useState<string[]>([])
  // A new read of the package (after a save) is the new floor: taken in as it renders, not an edit.
  const [loadedFrom, setLoadedFrom] = useState(data)
  /**
   * Saved, but the package has not been read back since (the reload failed:
   * the provider says so and keeps the old rows). Zones drawn before that save
   * still carry no id here, so saving again would insert them twice.
   */
  const [stale, setStale] = useState(false)
  /** A commit since the last load or save: the Kế hoạch mode works on saved zones only. */
  const [dirty, setDirty] = useState(false)
  if (loadedFrom !== data) {
    setLoadedFrom(data)
    reset(editorZonesOf(data, drawing.id))
    setSelected([])
    setStale(false)
    setDirty(false)
  }
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  /** Every edit goes through here and is refused while a save is in flight: the reload after it would drop it. */
  const commit = (next: GtEditorZone[]): boolean => {
    if (saving.current) return false
    record(next)
    setDirty(true)
    return true
  }
  const [detecting, setDetecting] = useState(false)
  /** What a press on the drawing adds: a dragged rectangle (I), a shape point by point (P), nothing. */
  const draw = useDrawTool()
  /** Whether the window's keys belong to this screen; off until asked for, as on the deck editor. */
  const [shortcuts, setShortcuts] = useState(false)
  // A new key per opening: the dialog starts from its defaults each time.
  const [renaming, setRenaming] = useState<number | null>(null)
  const opened = useRef(0)

  /** A refusal both ways: the Alert stays at the top, the toast reaches the admin beside the drawing. */
  const fail = (msg: string) => {
    setError(msg)
    message.error(msg)
  }

  const leaves = useMemo(() => leafNodes(nodes), [nodes])
  const colorOf = useMemo(() => new Map(leaves.map((n, i) => [n.item.id, categoricalColor(i)])), [leaves])
  const itemLabels = useMemo(() => new Map(leaves.map((n) => [n.item.id, itemLabel(n)])), [leaves])
  const cellColors = useMemo(() => {
    const colors: Record<string, string> = {}
    for (const c of cells) {
      const color = c.itemId === null ? undefined : colorOf.get(c.itemId)
      if (color !== undefined) colors[c.code] = color
    }
    return colors
  }, [cells, colorOf])
  const hatchedCodes = useMemo(() => cells.filter((c) => c.itemId === null).map((c) => c.code), [cells])
  const sumOf = (zones: GtEditorZone[]) => Math.round(zones.reduce((s, z) => s + z.areaM2, 0) * 100) / 100

  // The leaves this drawing's zones may go to: attached to it, or to no drawing yet (GT-DRW-3/4).
  const assignOptions: AssignOption[] = leaves
    .filter((n) => n.item.drawingId === null || n.item.drawingId === drawing.id)
    .map((n) => ({ itemId: n.item.id, label: itemLabel(n) }))
  // The leaves on the drawing: attached to it, or holding one of its zones.
  const itemRows: EditorItemRow[] = leaves
    .filter((n) => n.item.drawingId === drawing.id || cells.some((c) => c.itemId === n.item.id))
    .map((n) => {
      const mine = cells.filter((c) => c.itemId === n.item.id)
      return {
        itemId: n.item.id, label: itemLabel(n), color: colorOf.get(n.item.id) as string,
        sumM2: sumOf(mine), zoneCount: mine.length, allManual: mine.length > 0 && mine.every((c) => c.areaManual),
      }
    })

  const lockedOf = (codes: string[]) => cells.filter((c) => c.locked && codes.includes(c.code)).map((c) => c.code)
  const selectionLocked = lockedOf(selected).length > 0

  const deleteSelected = () => {
    if (selected.length === 0) return
    const locked = lockedOf(selected)
    if (locked.length > 0) {
      fail(deleteLocked(locked))
      return
    }
    if (commit(withoutCodes(cells, selected, asIs))) setSelected([])
    setError(null)
  }

  const asDrawn = (drawn: MeshCell) => fresh({ ...drawn, code: nextZoneCode(cells) })
  const onCellDraw = (rect: { x: number; y: number; w: number; h: number }, snap: boolean) => {
    addDrawn(() => withDrawn(cells, rect, asIs, asDrawn, snap ? undefined : 0))
  }
  /** The same for a shape drawn point by point; false leaves its points on the drawing. */
  const onShapeDraw = (points: Point[]): boolean => addDrawn(() => withDrawnShape(cells, points, asIs, asDrawn))
  const addDrawn = (added: () => GtEditorZone[]): boolean => {
    try {
      if (!commit(added())) {
        message.warning(SAVE_BUSY)
        return false
      }
      setError(null)
      return true
    } catch (e) {
      fail(meshErrorInZoneWords(e as Error))
      return false
    }
  }

  const url = urls[drawing.id] as string | undefined
  /** Replaces every zone with the drawing's detected bays, coded Z1..Zn in reading order. */
  const detect = async () => {
    if (cells.some((c) => c.locked)) {
      fail(DETECT_LOCKED)
      return
    }
    if (url === undefined) return
    setDetecting(true)
    setError(null)
    try {
      const named = nameBays(await detectBaysFromImage(url))
      if (commit(renumberCodes(fromBays(named, asIs, fresh), named.map((b) => b.code), 'Z'))) setSelected([])
      // Finished while a save was running: not taken, and said so.
      else message.warning(SAVE_BUSY)
    } catch {
      fail(DETECT_FAILED)
    } finally {
      setDetecting(false)
    }
  }

  /** R-MERGE: zones of one item, or all unassigned, none with progress; the survivor keeps its id and item. */
  const merge = () => {
    const sources = cells.filter((c) => selected.includes(c.code))
    if (sources.length === 0) return
    if (new Set(sources.map((c) => c.itemId)).size > 1) {
      fail(MERGE_MIXED)
      return
    }
    const locked = lockedOf(selected)
    if (locked.length > 0) {
      fail(mergeLocked(locked))
      return
    }
    try {
      const { next } = mergeSelection(cells, selected, (merged, from) => ({
        ...merged,
        areaM2: Math.round(merged.areaM2 * 100) / 100,
        id: from.find((c) => c.code === merged.code)?.id ?? null,
        itemId: from[0].itemId,
        areaManual: from.some((c) => c.areaManual),
        locked: false,
      }))
      if (commit(next)) setSelected([])
      setError(null)
    } catch (e) {
      fail(meshErrorInZoneWords(e as Error))
    }
  }

  const assign = (itemId: string | null) => {
    if (selected.length === 0 || selectionLocked) return
    commit(cells.map((c) => (selected.includes(c.code) ? { ...c, itemId } : c)))
    setError(null)
  }

  /** The selection, or every zone when none is selected, renumbered; the refusal is the dialog's to show. */
  const renumber = (prefix: string): string | null => {
    const chosen = selected.length > 0 ? selected : cells.map((c) => c.code)
    try {
      const next = renumberCodes(cells, chosen, prefix)
      if (!commit(next)) {
        message.warning(SAVE_BUSY)
        return SAVE_BUSY
      }
      setSelected([])
      return null
    } catch (e) {
      return (e as Error).message
    }
  }

  const rename = (code: string, typed: string): boolean => {
    // Checked as the server reads it (btrim(normalize(x, NFC)), length in code points).
    const next = normalizeText(typed)
    if (next === code) return true
    const refusal = next === ''
      ? GT_MSG.zoneCodeRequired
      : textLength(next) > 30
        ? GT_MSG.zoneCodeTooLong
        : cells.some((c) => c.code !== code && normalizeText(c.code).toLowerCase() === next.toLowerCase())
          ? GT_MSG.zoneCodeDuplicate(next)
          : null
    if (refusal !== null) {
      fail(refusal)
      return false
    }
    if (!commit(cells.map((c) => (c.code === code ? { ...c, code: next } : c)))) return false
    setSelected((prev) => prev.map((s) => (s === code ? next : s)))
    setError(null)
    return true
  }

  /** A typed m² is the zone's own: «Chia theo diện tích vẽ» leaves it (GT-DRW-6). */
  const setArea = (code: string, areaM2: number) => {
    commit(cells.map((c) => (c.code === code ? { ...c, areaM2, areaManual: true } : c)))
  }

  const share = (itemId: string, totalM2: number) => {
    try {
      const next = prorateItemZones(cells, itemId, totalM2)
      if (next !== cells) commit(next)
      setError(null)
    } catch (e) {
      fail((e as Error).message)
    }
  }

  /** The drawing's complete zone set, keyed by id (CR-9); the server refuses it whole or takes it whole. */
  const save = async () => {
    if (saving.current) return
    if (stale) {
      fail(RELOAD_FAILED)
      return
    }
    saving.current = true
    setBusy(true)
    setError(null)
    try {
      await saveZones(drawing.id, cells)
      clearHistory()
      setDirty(false)
      setSelected([])
      message.success('Đã lưu zone')
      // Cleared when the package read back arrives (above); a failed reload leaves it set.
      setStale(true)
      await reload()
    } catch (e) {
      fail(saveErrorInVietnamese((e as Error).message))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  // The save as of the latest render: a blurred field's draft and a failed reload are both in its closure.
  const latestSave = useRef(save)
  useLayoutEffect(() => {
    latestSave.current = save
  })
  const queued = useRef(false)

  /**
   * Leaves the field being typed in first, so its draft (a code, an m²)
   * commits, then saves on the next tick, when the set holds it.
   */
  const requestSave = () => {
    if (saving.current || queued.current) return
    queued.current = true
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
    setTimeout(() => {
      queued.current = false
      void latestSave.current()
    }, 0)
  }

  const switchMode = (next: EditorMode) => {
    if (next === 'plan') {
      if (dirty || saving.current) {
        message.warning(SAVE_FIRST)
        return
      }
      // Saved but not read back: the zones on the server are not the ones the mode would show.
      if (stale) {
        message.warning(RELOAD_FAILED)
        return
      }
      setShortcuts(false)
      draw.putAway()
      setSelected([])
      setError(null)
    }
    setParams((p) => {
      const q = new URLSearchParams(p)
      if (next === 'plan') q.set(MODE_PARAM, PLAN_MODE)
      else q.delete(MODE_PARAM)
      return q
    }, { replace: true })
  }
  const modeSwitch = (
    // A view toggle, not a filter (FLT-07).
    <Segmented<EditorMode>
      aria-label="Chế độ"
      value={planMode ? 'plan' : 'zones'}
      onChange={switchMode}
      options={[{ value: 'zones', label: 'Phân zone' }, { value: 'plan', label: 'Kế hoạch' }]}
    />
  )

  useMeshShortcuts(shortcuts && !planMode, {
    onSave: requestSave,
    onClear: () => setSelected([]),
    onSelectAll: () => setSelected(cells.map((c) => c.code)),
    onUndo: () => !saving.current && undo(),
    onRedo: () => !saving.current && redo(),
    onMerge: merge,
    onToggleDraw: () => draw.toggle('rect'),
    onToggleFreeDraw: () => draw.toggle('shape'),
    onDelete: deleteSelected,
    busy,
  })

  const toolbar = (
    <div style={{ display: 'flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
      {modeSwitch}
      <SelectionPill count={selected.length} />
      <IconAction
        verb="detect"
        label="Tự động dò zone từ bản vẽ"
        tooltip="Tự động dò zone từ bản vẽ và thay toàn bộ zone đang có."
        loading={detecting}
        disabled={url === undefined || shortcuts || busy}
        onClick={() => void detect()}
      />
      <IconAction
        verb="editMode"
        label={shortcuts ? 'Thoát hiệu chỉnh zone' : 'Hiệu chỉnh zone'}
        tooltip={shortcuts ? 'Đang hiệu chỉnh — bấm để thoát' : 'Hiệu chỉnh zone: gộp / xoá / vẽ zone bằng phím tắt'}
        type={shortcuts ? 'primary' : 'default'}
        onClick={() => setShortcuts((on) => !on)}
      />
      <DrawTools draw={draw} noun="zone" disabled={url === undefined || busy} />
      <AssignItemPopover
        options={assignOptions}
        disabled={selected.length === 0 || selectionLocked || busy}
        reason={selectionLocked ? ASSIGN_LOCKED : undefined}
        onAssign={assign}
      />
      <IconAction
        verb="orderCodes"
        label="Đặt mã theo thứ tự"
        disabled={cells.length === 0 || busy}
        onClick={() => {
          opened.current += 1
          setRenaming(opened.current)
        }}
      />
      <IconAction
        verb="delete"
        label="Xoá zone đã chọn"
        danger
        disabled={selected.length === 0 || busy}
        onClick={deleteSelected}
      />
      <IconAction verb="save" label="Lưu zone" type="primary" loading={busy} onClick={requestSave} />
    </div>
  )

  let canvas
  if (drawing.imagePath === null || drawing.imageW === null || drawing.imageH === null) {
    canvas = <EmptyState title="Bản vẽ chưa có ảnh" />
  } else if (url === undefined) {
    canvas = <EmptyState tone="error" title="Không tải được bản vẽ" />
  } else {
    canvas = (
      <DrawingCanvas
        imageUrl={url}
        imageW={drawing.imageW}
        imageH={drawing.imageH}
        cells={cells}
        selectedCodes={selected}
        cellColors={cellColors}
        hatchedCodes={hatchedCodes}
        panZoom
        onCellDraw={draw.tool === 'rect' && !busy ? onCellDraw : undefined}
        // Stays on during a save, which refuses the shape and keeps its points.
        onShapeDraw={draw.tool === 'shape' ? onShapeDraw : undefined}
        snapEdges={draw.snapEdges}
        // The Shift-band belongs to the same opt-in as the keys, as on the deck editor.
        onSelectDraw={shortcuts ? (rect) => setSelected(cellsInBox(cells, rect)) : undefined}
        onCellClick={(code, additive) => setSelected((prev) => toggleSelection(prev, code, additive))}
      />
    )
  }

  return (
    <GtPage
      title={`Bản vẽ ${drawing.name}`}
      breadcrumbs={[
        { label: 'Gói thầu', onClick: () => navigate(GT_HREF) },
        { label: pkg.code, onClick: () => navigate(`${GT_HREF}/${pkg.id}/cau-hinh`) },
      ]}
    >
      {planMode ? <PlanZoneEditor drawing={drawing} modeSwitch={modeSwitch} /> : (
      /* Side by side on a wide desktop; the panel goes under the drawing where both would be cramped. */
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: space.xl, alignItems: 'flex-start', minWidth: 0 }}>
        <div style={{ flex: '3 1 560px', minWidth: 0 }}>
          <SectionCard
            title="Phân zone"
            facts={[{ value: cells.length, label: 'zone' }, { value: formatAreaM2(sumOf(cells)), label: 'm²' }]}
            extra={toolbar}
            bodyPadding={0}
          >
            {(error !== null || shortcuts || draw.tool === 'rect') && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: space.md, padding: '16px 20px' }}>
                {error !== null && <Alert type="error" message={error} closable onClose={() => setError(null)} />}
                {shortcuts && <MeshShortcutsLegend noun="zone" saveLabel="Lưu zone" />}
                {/* What the rectangle tool waits for; «Vẽ tự do» says its own beside its buttons. */}
                {draw.tool === 'rect' && (
                  <span style={{ ...type.caption, color: palette.textTertiary }}>Kéo một khung vào chỗ còn thiếu zone.</span>
                )}
              </div>
            )}
            {canvas}
          </SectionCard>
        </div>
        <div style={{ flex: '1 1 440px', minWidth: 0 }}>
          <ZoneSidePanel
            items={itemRows}
            unassignedM2={sumOf(cells.filter((c) => c.itemId === null))}
            zones={cells}
            itemLabels={itemLabels}
            disabled={busy}
            onShare={share}
            onRename={rename}
            onArea={setArea}
          />
        </div>
      </div>
      )}
      {renaming !== null && (
        <RenameCodesModal
          key={renaming}
          count={selected.length > 0 ? selected.length : cells.length}
          busy={busy}
          onApply={renumber}
          onClose={() => setRenaming(null)}
        />
      )}
    </GtPage>
  )
}

/**
 * The editor's «Kế hoạch» mode (GT-PLAN-3, contract-p23 §5.4): the drawing's
 * saved zones, those of the chosen zones item filled by their current step
 * and the others dimmed, the plan zones outlined and named. A tap toggles a
 * zone of the chosen item (a Shift-drag adds the item's zones under it);
 * «Gộp thành zone kế hoạch» makes the selection a plan zone. The panel lists
 * the item's plan zones to edit, raise to their step or delete. The plan
 * zones are this mode's own read (R3-LOAD).
 */
function PlanZoneEditor({ drawing, modeSwitch }: { drawing: GtDrawing; modeSwitch: ReactNode }) {
  const { message } = App.useApp()
  const fullOptions = useFullOptionsProps()
  const { data, urls, nodes, reload: reloadPackage } = useGtPackage()
  const { data: slice, error, reload } = useGtSlice(loadPlanSlice)
  const zones = useMemo(() => data.zones.filter((z) => z.drawingId === drawing.id), [data.zones, drawing.id])
  const cells = useMemo(() => zones.map(zoneToMeshCell), [zones])
  // The zones leaves with a zone on this drawing; the first is chosen until another is.
  const leaves = useMemo(
    () => leafNodes(nodes).filter((n) => n.item.mode === 'zones' && zones.some((z) => z.itemId === n.item.id)),
    [nodes, zones],
  )
  const [picked, setPicked] = useState<string | null>(null)
  const node = leaves.find((n) => n.item.id === picked) ?? leaves[0]
  const itemId = node?.item.id ?? null
  // Zone ids of the chosen item, in the order picked.
  const [selection, setSelection] = useState<string[]>([])
  const opened = useRef(0)
  const [dialog, setDialog] = useState<{ key: number; initial: GtPlanZone | null } | null>(null)
  const [raising, setRaising] = useState<GtPlanZone | null>(null)

  const planZones = useMemo(
    () => (slice === null ? [] : slice.planZones.filter((pz) => pz.drawingId === drawing.id)),
    [slice, drawing.id],
  )
  const paint = useMemo(
    () => drawingColors(zones, data.states, data.items, data.steps, data.pcts),
    [zones, data.states, data.items, data.steps, data.pcts],
  )
  const overlay = useMemo(
    () => planOverlay({ planZones, zones, steps: data.steps, items: data.items, itemId, stepId: null }),
    [planZones, zones, data.steps, data.items, itemId],
  )
  // No zones item to choose: every zone is another item's.
  const opacities = Object.fromEntries(
    zones.filter((z) => itemId === null || z.itemId !== itemId).map((z) => [z.code, DIMMED]),
  )
  // The colours the drawing's plan zones wear, every item's: a new one starts on a free one.
  const planColors = useMemo(() => {
    const items = new Set(planZones.map((pz) => pz.itemId))
    return zoneColorMap(planZones, data.steps.filter((s) => items.has(s.itemId)).map((s) => s.color))
  }, [planZones, data.steps])
  const zoneByCode = new Map(zones.map((z) => [z.code, z]))
  const codeOf = new Map(zones.map((z) => [z.id, z.code]))
  const selectedCodes = selection.flatMap((id) => {
    const code = codeOf.get(id)
    return code === undefined ? [] : [code]
  })

  const tap = (code: string) => {
    if (itemId === null) {
      message.warning(NO_ZONES_ITEM)
      return
    }
    const zone = zoneByCode.get(code)
    if (!zone) return
    if (zone.itemId !== itemId) {
      message.warning(OTHER_ITEM)
      return
    }
    setSelection((prev) => (prev.includes(zone.id) ? prev.filter((id) => id !== zone.id) : [...prev, zone.id]))
  }
  const box = (rect: { x: number; y: number; w: number; h: number }) => {
    if (itemId === null) {
      message.warning(NO_ZONES_ITEM)
      return
    }
    const codes = new Set(cellsInBox(cells, rect))
    const mine = zones.filter((z) => codes.has(z.code) && z.itemId === itemId).map((z) => z.id)
    setSelection((prev) => [...prev, ...mine.filter((id) => !prev.includes(id))])
  }
  const open = (initial: GtPlanZone | null) => {
    opened.current += 1
    setDialog({ key: opened.current, initial })
  }

  const toolbar = (
    <div style={{ display: 'flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
      {modeSwitch}
      <SelectionPill count={selection.length} />
      <Select<string>
        aria-label="Hạng mục"
        {...searchSelectProps}
        {...fullOptions}
        value={itemId ?? undefined}
        onChange={(id) => {
          setPicked(id)
          setSelection([])
        }}
        options={leaves.map((n) => ({ value: n.item.id, label: itemLabel(n) }))}
        style={{ width: 220 }}
      />
      <IconAction verb="deselect" label="Bỏ chọn" disabled={selection.length === 0} onClick={() => setSelection([])} />
      <IconAction
        verb="mergeZone"
        label="Gộp thành zone kế hoạch"
        type="primary"
        disabled={selection.length === 0 || node === undefined}
        onClick={() => open(null)}
      />
    </div>
  )

  const url = urls[drawing.id] as string | undefined
  let canvas
  if (drawing.imagePath === null || drawing.imageW === null || drawing.imageH === null) {
    canvas = <EmptyState title="Bản vẽ chưa có ảnh" />
  } else if (url === undefined) {
    canvas = <EmptyState tone="error" title="Không tải được bản vẽ" />
  } else {
    canvas = (
      <DrawingCanvas
        imageUrl={url}
        imageW={drawing.imageW}
        imageH={drawing.imageH}
        cells={cells}
        selectedCodes={selectedCodes}
        cellColors={paint.cellColors}
        hatchedCodes={paint.hatchedCodes}
        cellOpacities={opacities}
        outlineColors={overlay.outlineColors}
        zoneLabels={overlay.labels}
        panZoom
        onSelectDraw={box}
        onCellClick={tap}
      />
    )
  }

  let panel
  if (error !== null) {
    panel = (
      <SectionCard title="Zone kế hoạch">
        <EmptyState tone="error" title="Không tải được dữ liệu" description={error} />
      </SectionCard>
    )
  } else if (slice === null) {
    panel = (
      <SectionCard title="Zone kế hoạch">
        <Spin style={{ display: 'block', margin: `${space.xl}px auto` }} />
      </SectionCard>
    )
  } else {
    panel = (
      <PlanZonePanel
        planZones={planZones}
        itemId={itemId}
        zones={data.zones}
        steps={data.steps}
        nodes={nodes}
        onEdit={open}
        onSetActual={setRaising}
        onDelete={() => void reload()}
      />
    )
  }

  const dialogNode = dialog === null
    ? undefined
    : dialog.initial === null ? node : leaves.find((n) => n.item.id === dialog.initial?.itemId)
  const raisingNode = raising === null ? undefined : leafNodes(nodes).find((n) => n.item.id === raising.itemId)

  return (
    <>
      {/* Side by side on a wide desktop; the panel goes under the drawing where both would be cramped. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: space.xl, alignItems: 'flex-start', minWidth: 0 }}>
        <div style={{ flex: '3 1 560px', minWidth: 0 }}>
          <SectionCard
            title="Zone kế hoạch"
            facts={[{ value: planZones.length, label: 'zone kế hoạch' }]}
            extra={toolbar}
            bodyPadding={0}
          >
            {canvas}
          </SectionCard>
        </div>
        <div style={{ flex: '1 1 440px', minWidth: 0 }}>{panel}</div>
      </div>
      {dialog !== null && dialogNode !== undefined && (
        <PlanZoneModal
          key={dialog.key}
          open
          mode={dialog.initial === null ? 'create' : 'edit'}
          drawingId={drawing.id}
          item={dialogNode.item}
          steps={data.steps}
          initial={dialog.initial}
          selectedZoneIds={selection}
          zones={zones}
          usedColors={planZones.filter((pz) => pz.id !== dialog.initial?.id).map((pz) => planColors[pz.id])}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null)
            setSelection([])
            void reload()
          }}
        />
      )}
      {raising !== null && raisingNode !== undefined && (
        <SetActualModal
          key={raising.id}
          open
          planZone={raising}
          item={raisingNode.item}
          steps={data.steps}
          zones={data.zones}
          states={data.states}
          zoneEvents={data.zoneEvents}
          pkg={data.pkg}
          refresh={reloadPackage}
          onClose={() => setRaising(null)}
          onDone={() => void reloadPackage()}
        />
      )}
    </>
  )
}
