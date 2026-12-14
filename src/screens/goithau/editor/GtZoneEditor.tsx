import { Alert, App } from 'antd'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { DrawingCanvas } from '../../../canvas/DrawingCanvas'
import { fromBays, mergeSelection, toggleSelection, withDrawn, withoutCodes } from '../../../canvas/meshOps'
import { detectBaysFromImage } from '../../../canvas/rgbFromImage'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { APP_BASE_PATH } from '../../../config'
import { nameBays } from '../../../domain/bayDetect'
import { cellsInBox } from '../../../domain/geometry'
import { GT_MSG } from '../../../domain/goithau/messages'
import { itemLabel, leafNodes } from '../../../domain/goithau/tree'
import type { GtDrawing, GtEditorZone, GtPackageData } from '../../../domain/goithau/types'
import { normalizeText, textLength } from '../../../domain/goithau/validation'
import { prorateItemZones } from '../../../domain/goithau/zoneAreas'
import { nextZoneCode, renumberCodes } from '../../../domain/goithau/zoneCodes'
import type { MeshCell } from '../../../domain/types'
import { saveZones } from '../../../lib/goithauApi/zones'
import { formatAreaM2 } from '../../../lib/format'
import { categoricalColor, palette, space, type } from '../../../theme'
import { MeshShortcutsLegend } from '../../admin/MeshShortcutsLegend'
import { saveErrorInVietnamese } from '../../admin/meshErrors'
import { useMeshHistory } from '../../admin/useMeshHistory'
import { useMeshShortcuts } from '../../admin/useMeshShortcuts'
import { GtNotFound } from '../GtGate'
import { GtPage } from '../components/GtPage'
import { useGtPackage } from '../package/usePackageData'
import { AssignItemPopover, type AssignOption } from './AssignItemPopover'
import { RenameCodesModal } from './RenameCodesModal'
import { ZoneSidePanel, type EditorItemRow } from './ZoneSidePanel'

const GT_HREF = `${APP_BASE_PATH}/goi-thau`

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

/**
 * The geometry's refusals (merge, draw) in zone words. The deck editor's
 * mapping (meshErrors) says «ô»; the markers are the same.
 */
function meshErrorInZoneWords(message: string): string {
  if (message.includes('solid rectangle')) {
    return 'Các zone đã chọn phải ghép thành một hình chữ nhật kín. Bỏ chọn zone lẻ, hoặc chọn thêm zone để bù chỗ trống.'
  }
  if (message.includes('overlapping cells')) return 'Các zone đã chọn bị trùng nhau nên không gộp được.'
  if (message.includes('at least two cells')) return 'Cần chọn ít nhất hai zone để gộp.'
  if (message.includes('same cell more than once')) return 'Danh sách zone chọn có zone bị lặp lại. Bỏ chọn rồi chọn lại.'
  if (message.includes('too small')) return 'Zone vừa vẽ quá nhỏ. Kéo một khung lớn hơn.'
  if (message.includes('overlaps')) return 'Chỗ đó đã có zone rồi. Chỉ vẽ được vào chỗ còn trống.'
  return message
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
      code: z.code, x: z.x, y: z.y, w: z.w, h: z.h, areaM2: z.areaM2,
      id: z.id, itemId: z.itemId, areaManual: z.areaManual, locked: progressed.has(z.id),
    }))
}

/**
 * `/goi-thau/:packageId/cau-hinh/ban-ve/:drawingId` (GT-DRW-1..6, contract
 * §6.6), admin only (GtGate), desktop only: the drawing's zones, edited the
 * way the deck editor edits bays -- detect, draw (I), merge (M), box select,
 * undo, the same keys -- then assigned to leaf items, coded and given their
 * m². Nothing is written until «Lưu zone».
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
  if (loadedFrom !== data) {
    setLoadedFrom(data)
    reset(editorZonesOf(data, drawing.id))
    setSelected([])
    setStale(false)
  }
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  /** Every edit goes through here and is refused while a save is in flight: the reload after it would drop it. */
  const commit = (next: GtEditorZone[]): boolean => {
    if (saving.current) return false
    record(next)
    return true
  }
  const [detecting, setDetecting] = useState(false)
  /** Whether a drag on the drawing adds a zone (I). */
  const [drawingZone, setDrawingZone] = useState(false)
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

  const onCellDraw = (rect: { x: number; y: number; w: number; h: number }) => {
    try {
      commit(withDrawn(cells, rect, asIs, (drawn) => fresh({ ...drawn, code: nextZoneCode(cells) })))
      setError(null)
    } catch (e) {
      fail(meshErrorInZoneWords((e as Error).message))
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
      fail(meshErrorInZoneWords((e as Error).message))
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

  useMeshShortcuts(shortcuts, {
    onSave: requestSave,
    onClear: () => setSelected([]),
    onSelectAll: () => setSelected(cells.map((c) => c.code)),
    onUndo: () => !saving.current && undo(),
    onRedo: () => !saving.current && redo(),
    onMerge: merge,
    onToggleDraw: () => setDrawingZone((on) => !on),
    onDelete: deleteSelected,
    busy,
  })

  const toolbar = (
    <div style={{ display: 'flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
      {selected.length > 0 && (
        <span
          style={{
            display: 'inline-flex', alignItems: 'center', gap: space.sm, ...type.micro,
            color: palette.accent, background: palette.accentTint, padding: '7px 12px', borderRadius: 999,
          }}
        >
          <span aria-hidden style={{ width: 6, height: 6, borderRadius: '50%', background: palette.accent }} />
          {`${selected.length} zone đang chọn`}
        </span>
      )}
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
        onCellDraw={drawingZone && !busy ? onCellDraw : undefined}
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
      {/* Side by side on a wide desktop; the panel goes under the drawing where both would be cramped. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: space.xl, alignItems: 'flex-start', minWidth: 0 }}>
        <div style={{ flex: '3 1 560px', minWidth: 0 }}>
          <SectionCard
            title="Phân zone"
            facts={[{ value: cells.length, label: 'zone' }, { value: formatAreaM2(sumOf(cells)), label: 'm²' }]}
            extra={toolbar}
            bodyPadding={0}
          >
            {(error !== null || shortcuts || drawingZone) && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: space.md, padding: '16px 20px' }}>
                {error !== null && <Alert type="error" message={error} closable onClose={() => setError(null)} />}
                {shortcuts && <MeshShortcutsLegend noun="zone" saveLabel="Lưu zone" />}
                {/* Only for the mode entered by a key, which has no control to hang a tooltip on. */}
                {drawingZone && (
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
