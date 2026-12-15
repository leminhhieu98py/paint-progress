import { CalendarOutlined, SelectOutlined } from '@ant-design/icons'
import { App, Button, Select } from 'antd'
import { useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { DrawingCanvas } from '../../../canvas/DrawingCanvas'
import { EmptyState } from '../../../components/EmptyState'
import { FilterBar } from '../../../components/FilterBar'
import { FilterSheet } from '../../../components/FilterSheet'
import { IconAction } from '../../../components/IconAction'
import { InfoTip } from '../../../components/InfoTip'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { useTypeScale } from '../../../components/typeScale'
import { drawingColors } from '../../../domain/goithau/bands'
import { latestLive } from '../../../domain/goithau/latestLive'
import { zoneToMeshCell } from '../../../domain/goithau/mapping'
import { GT_MSG } from '../../../domain/goithau/messages'
import { liveMembers, planLinesOfZone, planOverlay } from '../../../domain/goithau/planZones'
import { flattenTree, itemLabel } from '../../../domain/goithau/tree'
import type { GtPctEvent, GtZone, GtZoneEvent } from '../../../domain/goithau/types'
import { cellsInBox } from '../../../domain/geometry'
import { loadPlanSlice } from '../../../lib/goithauApi/plans'
import { palette, shadowCard, space } from '../../../theme'
import { FIELD_TAB_BAR_SPACE, useFieldPhone } from '../../gs/fieldSections'
import { useGtSlice } from '../package/useGtSlice'
import { useGtPackage } from '../package/usePackageData'
import { SetActualModal } from '../plan/SetActualModal'
import { useGtCan } from '../useGtCan'
import { GtPercentModal } from './GtPercentModal'
import { GtZoneModal } from './GtZoneModal'
import { PercentItemsCard, type PercentItemRow } from './PercentItemsCard'
import { PlanLegend, type PlanLegendEntry } from './PlanLegend'
import { ProgressLegend, type LegendEntry } from './ProgressLegend'

const ALL = '__all__'
/** The fill of another item's zones while one item is chosen. */
const DIMMED = 0.25
const ONE_ITEM = 'Chỉ chọn các zone cùng một hạng mục'
/** gt_set_zone_steps takes at most 500 zones a call (§2.5). */
const MAX_SELECTION = 500

/**
 * Tiến độ (GT-UPD-1..5/7/9, GT-VIEW-2/3, contract §6.7): a drawing of the
 * package with its zones coloured by step -- percent items banded, unassigned
 * zones hatched -- and the key under it. A tap opens what the zone needs: its
 * step (GtZoneModal) or its item's % (GtPercentModal). A writer can also pick
 * several zones of one item («Chọn nhiều»: taps, or a Shift-drag on a
 * desktop) and update them at once. «Hạng mục theo %» lists every percent
 * item, drawing or not. Read-only roles open the same dialogs to read.
 * «Kế hoạch» (GT-PLAN-4) outlines and names the drawing's plan zones over
 * the progress fills, for every role; the admin raises one from its key
 * (GT-PLAN-5). The plans are read apart from the package (R3-LOAD); a failed
 * read only leaves the toggle out.
 */
export function ProgressTab() {
  const { message } = App.useApp()
  const { data, urls, nodes, leaves, reload } = useGtPackage()
  const { pkg } = data
  const { can } = useGtCan(pkg)
  const writer = can('progress')
  const admin = can('plan')
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const type = useTypeScale()
  const [params, setParams] = useSearchParams()
  const [picked, setPicked] = useState<string | null>(() => params.get('ban-ve'))
  const [itemFilter, setItemFilter] = useState(ALL)
  const [multi, setMulti] = useState(false)
  // Zone ids, all of one item.
  const [selection, setSelection] = useState<string[]>([])
  // A new key per opening: the dialogs start from nothing each time.
  const opened = useRef(0)
  const [zoneDialog, setZoneDialog] = useState<{ key: number; zoneIds: string[] } | null>(null)
  const [pctDialog, setPctDialog] = useState<{ key: number; itemId: string } | null>(null)
  const { data: planSlice } = useGtSlice(loadPlanSlice)
  const [planOn, setPlanOn] = useState(false)
  const [planStep, setPlanStep] = useState(ALL)
  const [raising, setRaising] = useState<string | null>(null)

  const drawings = useMemo(
    () => [...data.drawings].sort((a, b) => a.seq - b.seq || (a.id < b.id ? -1 : 1)),
    [data.drawings],
  )
  const drawing = drawings.find((d) => d.id === picked)
    ?? drawings.find((d) => d.imagePath !== null)
    ?? drawings[0]
    ?? null
  const flat = useMemo(() => flattenTree(nodes), [nodes])
  const nodeById = useMemo(() => new Map(flat.map((n) => [n.item.id, n])), [flat])
  const zones = useMemo(
    () => (drawing === null ? [] : data.zones.filter((z) => z.drawingId === drawing.id)),
    [data.zones, drawing],
  )
  const zoneById = useMemo(() => new Map(data.zones.map((z) => [z.id, z])), [data.zones])
  // The leaves on this drawing: attached to it, or holding one of its zones.
  const itemsOn = useMemo(() => {
    const held = new Set(zones.flatMap((z) => (z.itemId === null ? [] : [z.itemId])))
    return flat.filter((n) => n.isLeaf && (n.item.drawingId === drawing?.id || held.has(n.item.id)))
  }, [flat, zones, drawing])
  const item = itemsOn.some((n) => n.item.id === itemFilter) ? itemFilter : ALL

  const states = useMemo(() => new Map(data.states.map((s) => [s.zoneId, s])), [data.states])
  const latestZone = useMemo(() => latestLive<GtZoneEvent>(data.zoneEvents, (e) => e.zoneId), [data.zoneEvents])
  const latestPct = useMemo(() => latestLive<GtPctEvent>(data.pctEvents, (e) => e.itemId), [data.pctEvents])
  const latestBatchOf = (itemId: string): GtPctEvent[] | null => {
    const top = latestPct.get(itemId)
    return top === undefined
      ? null
      : data.pctEvents.filter((e) => e.batchId === top.batchId && e.undoneAt === null)
  }
  const stepsOf = (itemId: string) => data.steps.filter((s) => s.itemId === itemId).sort((a, b) => a.seq - b.seq)

  const paint = useMemo(
    () => drawingColors(zones, data.states, data.items, data.steps, data.pcts),
    [zones, data.states, data.items, data.steps, data.pcts],
  )
  const opacities = item === ALL
    ? undefined
    : Object.fromEntries(zones.filter((z) => z.itemId !== item).map((z) => [z.code, DIMMED]))
  // Bands cannot be dimmed (their layer has no opacity of its own), so another item's are left out.
  const bands = item === ALL
    ? paint.cellBands
    : Object.fromEntries(zones.flatMap((z) => (
      z.itemId === item && paint.cellBands[z.code] ? [[z.code, paint.cellBands[z.code]]] : []
    )))
  const cells = useMemo(() => zones.map(zoneToMeshCell), [zones])

  // The drawing's plan zones that still hold a zone of their item (CR3-13).
  const planZones = useMemo(
    () => (planSlice === null || drawing === null
      ? []
      : planSlice.planZones.filter((pz) => pz.drawingId === drawing.id && liveMembers(pz, data.zones).length > 0)),
    [planSlice, drawing, data.zones],
  )
  const planShown = planOn && planZones.length > 0
  const itemSteps = item === ALL ? [] : stepsOf(item)
  const step = itemSteps.some((s) => s.id === planStep) ? planStep : ALL
  const overlay = planShown
    ? planOverlay({
      planZones, zones, steps: data.steps, items: data.items,
      itemId: item === ALL ? null : item, stepId: step === ALL ? null : step,
    })
    : null
  const planLegend: PlanLegendEntry[] = (overlay?.legend ?? []).map((e) => {
    const node = nodeById.get(e.itemId)
    return { id: e.id, color: e.color, text: e.text, itemLabel: item === ALL && node ? itemLabel(node) : null }
  })
  const selectedItem = selection.length === 0 ? null : zoneById.get(selection[0])?.itemId ?? null
  const selectedCodes = selection.flatMap((id) => {
    const z = zoneById.get(id)
    return z ? [z.code] : []
  })

  const changeDrawing = (id: string) => {
    setPicked(id)
    setItemFilter(ALL)
    setSelection([])
    setParams((p) => {
      const next = new URLSearchParams(p)
      next.set('ban-ve', id)
      return next
    }, { replace: true })
  }

  const openZones = (zoneIds: string[]) => {
    opened.current += 1
    setZoneDialog({ key: opened.current, zoneIds })
  }
  const openPercent = (itemId: string) => {
    opened.current += 1
    setPctDialog({ key: opened.current, itemId })
  }
  const isPercent = (z: GtZone) => z.itemId !== null && nodeById.get(z.itemId)?.item.mode === 'percent'

  const tap = (code: string) => {
    const zone = zones.find((z) => z.code === code)
    if (!zone) return
    if (zone.itemId === null) {
      message.info('Zone chưa gán hạng mục')
      return
    }
    const node = nodeById.get(zone.itemId)
    if (!node) return
    if (node.item.mode === 'percent') {
      if (multi) message.warning(GT_MSG.itemIsPercent(node.item.name))
      else openPercent(node.item.id)
      return
    }
    if (!multi) {
      openZones([zone.id])
      return
    }
    if (selection.includes(zone.id)) {
      setSelection(selection.filter((id) => id !== zone.id))
      return
    }
    if (selectedItem !== null && zone.itemId !== selectedItem) {
      message.warning(ONE_ITEM)
      return
    }
    if (selection.length >= MAX_SELECTION) {
      message.warning(GT_MSG.zonesTooMany)
      return
    }
    setSelection([...selection, zone.id])
  }

  /** A Shift-drag on a desktop: the zones under it, of the item already chosen or the one they share. */
  const box = (rect: { x: number; y: number; w: number; h: number }) => {
    const codes = new Set(cellsInBox(cells, rect))
    const hits = zones.filter((z) => codes.has(z.code) && z.itemId !== null && !isPercent(z))
    if (hits.length === 0) return
    const shared = new Set(hits.map((z) => z.itemId))
    const target = selectedItem ?? (item !== ALL ? item : shared.size === 1 ? hits[0].itemId : null)
    const mine = hits.filter((z) => z.itemId === target)
    // Another item's zones swept in say so -- unless one item is chosen and the rest are dimmed.
    if (mine.length < hits.length && item === ALL) message.warning(ONE_ITEM)
    const added = mine.map((z) => z.id).filter((id) => !selection.includes(id))
    // A sweep that would go past the server's cap adds nothing, rather than an arbitrary part of it.
    if (selection.length + added.length > MAX_SELECTION) {
      message.warning(GT_MSG.zonesTooMany)
      return
    }
    setSelection([...selection, ...added])
  }

  const percentRows: PercentItemRow[] = flat
    .filter((n) => n.isLeaf && n.item.mode === 'percent')
    .map((n) => ({
      itemId: n.item.id,
      label: itemLabel(n),
      areaM2: n.item.areaM2,
      progress: leaves.get(n.item.id)?.progress ?? 0,
      lastDay: latestPct.get(n.item.id)?.workDate ?? null,
    }))
  const legend: LegendEntry[] = itemsOn
    .filter((n) => item === ALL || n.item.id === item)
    .map((n) => ({ itemId: n.item.id, label: itemLabel(n), percent: n.item.mode === 'percent', steps: stepsOf(n.item.id) }))

  const count = selection.length
  const selectionParts = (
    <>
      <span style={{ ...type.bodyStrong, whiteSpace: 'nowrap', flex: phone ? '1 1 auto' : 'none' }}>
        {`Đã chọn ${count} zone`}
      </span>
      <IconAction verb="deselect" label="Bỏ chọn" disabled={count === 0} onClick={() => setSelection([])} />
      <Button type="primary" disabled={count === 0} onClick={() => openZones(selection)}>
        {`Cập nhật ${count} zone`}
      </Button>
    </>
  )
  const multiToggle = writer && (
    <Button
      icon={<SelectOutlined aria-hidden />}
      type={multi ? 'primary' : 'default'}
      aria-pressed={multi}
      onClick={() => {
        setMulti((on) => !on)
        setSelection([])
      }}
      style={{ flex: 'none' }}
    >
      Chọn nhiều
    </Button>
  )
  const planToggle = planZones.length > 0 && (
    <>
      {planShown && item !== ALL && (
        <Select<string>
          aria-label="Bước kế hoạch"
          {...searchSelectProps}
          {...fullOptions}
          value={step}
          onChange={setPlanStep}
          options={[{ value: ALL, label: 'Tất cả bước' }, ...itemSteps.map((s) => ({ value: s.id, label: s.name }))]}
          style={{ width: phone ? undefined : 180, flex: phone ? '1 1 auto' : 'none' }}
        />
      )}
      {/* Icon and word on every width (RV7-8), as the GS plan toggle. */}
      <Button
        icon={<CalendarOutlined aria-hidden />}
        aria-label="Hiện kế hoạch"
        aria-pressed={planShown}
        type={planShown ? 'primary' : 'default'}
        onClick={() => setPlanOn((on) => !on)}
        style={{ flex: 'none' }}
      >
        Kế hoạch
      </Button>
    </>
  )
  const cardExtra = writer || planZones.length > 0
    ? (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: space.sm }}>
        {writer && multi && !phone && (
          <>
            <InfoTip text="Giữ Shift và kéo trên bản vẽ để chọn nhiều zone" />
            {selectionParts}
          </>
        )}
        {planToggle}
        {multiToggle}
      </div>
    )
    : undefined

  const drawingSelect = (
    <Select<string>
      aria-label="Bản vẽ"
      {...searchSelectProps}
      {...fullOptions}
      value={drawing?.id}
      onChange={changeDrawing}
      options={drawings.map((d) => ({ value: d.id, label: d.name }))}
      style={{ width: phone ? '100%' : 240 }}
    />
  )
  const itemSelect = (
    <Select<string>
      aria-label="Hạng mục"
      {...searchSelectProps}
      {...fullOptions}
      value={item}
      onChange={setItemFilter}
      options={[{ value: ALL, label: 'Tất cả hạng mục' }, ...itemsOn.map((n) => ({ value: n.item.id, label: itemLabel(n) }))]}
      style={{ width: phone ? '100%' : 260 }}
    />
  )

  const url = drawing === null ? undefined : urls[drawing.id]
  let body
  if (drawing === null) {
    body = <SectionCard><EmptyState title="Gói chưa có bản vẽ" /></SectionCard>
  } else if (drawing.imagePath === null || drawing.imageW === null || drawing.imageH === null) {
    body = <SectionCard><EmptyState title="Bản vẽ chưa có ảnh" /></SectionCard>
  } else if (zones.length === 0) {
    body = <SectionCard><EmptyState title="Bản vẽ chưa có zone" /></SectionCard>
  } else if (url === undefined) {
    body = <SectionCard><EmptyState tone="error" title="Không tải được bản vẽ" /></SectionCard>
  } else {
    body = (
      <SectionCard title={drawing.name} bodyPadding={0} extra={cardExtra} extraFill={phone}>
        <DrawingCanvas
          key={drawing.id}
          imageUrl={url}
          imageW={drawing.imageW}
          imageH={drawing.imageH}
          cells={cells}
          selectedCodes={selectedCodes}
          cellColors={paint.cellColors}
          cellBands={bands}
          hatchedCodes={paint.hatchedCodes}
          cellOpacities={opacities}
          outlineColors={overlay?.outlineColors}
          zoneLabels={overlay?.labels}
          panZoom
          onCellClick={tap}
          onSelectDraw={multi && !phone ? box : undefined}
        />
        <div style={{ padding: '16px 20px 20px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: space.lg, minWidth: 0 }}>
            <ProgressLegend entries={legend} />
            {planShown && <PlanLegend legend={planLegend} admin={admin} onSetActual={setRaising} />}
          </div>
        </div>
      </SectionCard>
    )
  }

  const zoneDialogZones = zoneDialog === null
    ? []
    : zoneDialog.zoneIds.flatMap((id) => {
      const z = zoneById.get(id)
      return z ? [z] : []
    })
  const zoneDialogNode = zoneDialogZones.length === 0 || zoneDialogZones[0].itemId === null
    ? undefined
    : nodeById.get(zoneDialogZones[0].itemId)
  const pctDialogNode = pctDialog === null ? undefined : nodeById.get(pctDialog.itemId)
  const raisingZone = raising === null ? undefined : planSlice?.planZones.find((pz) => pz.id === raising)
  const raisingNode = raisingZone === undefined ? undefined : nodeById.get(raisingZone.itemId)
  const barShown = phone && multi && writer && drawing !== null && zones.length > 0

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, minWidth: 0 }}>
      {drawings.length > 0 && (phone
        ? <FilterSheet count={item === ALL ? 0 : 1} inline={drawingSelect}>{itemSelect}</FilterSheet>
        : <FilterBar>{drawingSelect}{itemSelect}</FilterBar>)}
      {body}
      {barShown && (
        // Sticky, not fixed: it rides above the tab bar while the drawing scrolls
        // and comes to rest under it, never over the copyright line.
        <div
          data-testid="gt-selection-bar"
          style={{
            position: 'sticky', bottom: `calc(${FIELD_TAB_BAR_SPACE} + ${space.sm}px)`, zIndex: 20,
            display: 'flex', alignItems: 'center', gap: space.sm, padding: `${space.sm}px ${space.md}px`,
            background: palette.bgContainer, border: `1px solid ${palette.borderCard}`, borderRadius: 12,
            boxShadow: shadowCard,
          }}
        >
          {selectionParts}
        </div>
      )}
      <PercentItemsCard rows={percentRows} writer={writer} onOpen={openPercent} />

      {zoneDialog !== null && zoneDialogNode !== undefined && (
        <GtZoneModal
          key={zoneDialog.key}
          open
          zones={zoneDialogZones}
          item={zoneDialogNode.item}
          label={itemLabel(zoneDialogNode)}
          steps={data.steps}
          states={states}
          latest={latestZone}
          pkg={pkg}
          readOnly={!writer}
          planLines={planSlice === null || zoneDialogZones.length !== 1
            ? undefined
            : planLinesOfZone(planSlice.planZones, zoneDialogZones[0], data.steps)}
          onClose={() => setZoneDialog(null)}
          onSaved={() => {
            setSelection([])
            void reload()
          }}
        />
      )}
      {pctDialog !== null && pctDialogNode !== undefined && (
        <GtPercentModal
          key={pctDialog.key}
          open
          item={pctDialogNode.item}
          label={itemLabel(pctDialogNode)}
          steps={data.steps}
          pcts={Object.fromEntries(data.pcts.filter((p) => p.itemId === pctDialog.itemId).map((p) => [p.stepId, p.pct]))}
          latestBatch={latestBatchOf(pctDialog.itemId)}
          pkg={pkg}
          readOnly={!writer}
          onClose={() => setPctDialog(null)}
          onSaved={() => void reload()}
        />
      )}
      {admin && raisingZone !== undefined && raisingNode !== undefined && (
        <SetActualModal
          key={raisingZone.id}
          open
          planZone={raisingZone}
          item={raisingNode.item}
          steps={data.steps}
          zones={data.zones}
          states={data.states}
          zoneEvents={data.zoneEvents}
          pkg={pkg}
          refresh={reload}
          onClose={() => setRaising(null)}
          onDone={() => void reload()}
        />
      )}
    </div>
  )
}
