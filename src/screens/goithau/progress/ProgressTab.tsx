import { CalendarOutlined, SelectOutlined } from '@ant-design/icons'
import { App, Button, DatePicker, Select } from 'antd'
import dayjs from 'dayjs'
import { useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { DrawingCanvas } from '../../../canvas/DrawingCanvas'
import { EmptyState } from '../../../components/EmptyState'
import { FilterSheet } from '../../../components/FilterSheet'
import { IconAction } from '../../../components/IconAction'
import { InfoTip } from '../../../components/InfoTip'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { useTypeScale } from '../../../components/typeScale'
import { drawingColors } from '../../../domain/goithau/bands'
import { formatDay, gtToday } from '../../../domain/goithau/dates'
import { packageDayRows } from '../../../domain/goithau/dayFigures'
import { latestLive } from '../../../domain/goithau/latestLive'
import { stepsToStages, zoneToMeshCell } from '../../../domain/goithau/mapping'
import { GT_MSG } from '../../../domain/goithau/messages'
import { liveMembers, planLinesOfZone } from '../../../domain/goithau/planZones'
import { flattenTree, itemLabel, leafNodes } from '../../../domain/goithau/tree'
import type { DayKey, GtPctEvent, GtZone, GtZoneEvent } from '../../../domain/goithau/types'
import { wasteTotals } from '../../../domain/goithau/waste'
import { cellsInBox } from '../../../domain/geometry'
import { loadPlanSlice } from '../../../lib/goithauApi/plans'
import { palette, shadowCard, space } from '../../../theme'
import { StageRollupCard } from '../../gs/DeckStatsCards'
import { DeckTodayCard } from '../../gs/DeckTodayCard'
import { FIELD_TAB_BAR_SPACE, useFieldPhone } from '../../gs/fieldSections'
import { useGtSlice } from '../package/useGtSlice'
import { useGtPackage } from '../package/usePackageData'
import { SetActualModal } from '../plan/SetActualModal'
import { useGtCan } from '../useGtCan'
import { DrawingCard } from './DrawingCard'
import { GtPercentModal } from './GtPercentModal'
import { GtZoneModal } from './GtZoneModal'
import { ItemProgressCard } from './ItemProgressCard'
import { PercentItemsCard, type PercentItemRow } from './PercentItemsCard'
import { PlanListCard } from './PlanListCard'
import { PlanZoneDetailModal } from './PlanZoneDetailModal'
import { planColors, planFill, planListRows } from './planView'

const ALL = '__all__'
/** The fill of another item's zones while one item is chosen. */
const DIMMED = 0.25
const ONE_ITEM = 'Chỉ chọn các zone cùng một hạng mục'
/** gt_set_zone_steps takes at most 500 zones a call (§2.5). */
const MAX_SELECTION = 500

/**
 * Tiến độ (GT-UPD-1..5/7/9, GT-VIEW-2/3, R8-PROG), laid out as the GS deck
 * screen: from 768 px the drawing on the left and a rail on the right, one
 * column (drawing first) below.
 *
 * The drawing (DrawingCard) shows the package's zones coloured by step --
 * percent items banded, unassigned zones hatched. A tap opens what the zone
 * needs: its step (GtZoneModal) or its item's % (GtPercentModal). A writer can
 * also pick several zones of one item («Chọn nhiều»: taps, or a Shift-drag on
 * a desktop) and update them at once. «Hạng mục theo %» under it lists every
 * percent item, drawing or not. Read-only roles open the same dialogs to read.
 *
 * The rail: progress by item, the steps of one leaf cumulatively, what was
 * done on a day with its waste hours, and -- «Kế hoạch» on -- the drawing's
 * plan zones. With «Kế hoạch» on, the drawing shows the plan zones filled the
 * way a main deck shows its plan (R8-PROG-2) instead of the progress colours;
 * a plan row opens its detail, where the admin also has the plan zone's
 * actions (GT-PLAN-5). The plans are read apart from the package (R3-LOAD); a
 * failed read only leaves the toggle out.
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
  const { data: planSlice, reload: reloadPlans } = useGtSlice(loadPlanSlice)
  const [planOn, setPlanOn] = useState(false)
  const [planStep, setPlanStep] = useState(ALL)
  const [raising, setRaising] = useState<string | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [today] = useState(gtToday)
  const [day, setDay] = useState<DayKey>(today)
  const [leafId, setLeafId] = useState<string | null>(null)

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
  const colorsOfPlans = useMemo(() => planColors(planZones, data.steps), [planZones, data.steps])
  // The plan zones shown: of zones-mode items, narrowed by the item and step chosen, in the tree's order.
  const shownPlans = useMemo(() => {
    if (!planShown) return []
    const order = new Map(flat.map((n, i) => [n.item.id, i]))
    const seqOf = new Map(data.steps.map((s) => [s.id, s.seq]))
    return planZones
      .filter((pz) => nodeById.get(pz.itemId)?.item.mode === 'zones'
        && (item === ALL || pz.itemId === item)
        && (step === ALL || pz.stepId === step))
      .sort((a, b) => (order.get(a.itemId) ?? 0) - (order.get(b.itemId) ?? 0)
        || (seqOf.get(a.stepId) ?? 0) - (seqOf.get(b.stepId) ?? 0)
        || a.name.localeCompare(b.name, 'vi'))
  }, [planShown, planZones, flat, nodeById, data.steps, item, step])
  const fill = useMemo(
    () => (planShown
      ? planFill({
        planZones: shownPlans, zones, states: data.states, steps: data.steps, colors: colorsOfPlans,
        stepId: step === ALL ? null : step,
      })
      : null),
    [planShown, shownPlans, zones, data.states, data.steps, colorsOfPlans, step],
  )
  const planRows = useMemo(
    () => planListRows(shownPlans, data.zones, data.states, data.steps, colorsOfPlans),
    [shownPlans, data.zones, data.states, data.steps, colorsOfPlans],
  )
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
  const cardActions = (writer || planZones.length > 0) && (
    <>
      {writer && multi && !phone && (
        <>
          <InfoTip text="Giữ Shift và kéo trên bản vẽ để chọn nhiều zone" />
          {selectionParts}
        </>
      )}
      {planToggle}
      {multiToggle}
    </>
  )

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

  const filters = phone
    ? <FilterSheet count={item === ALL ? 0 : 1} inline={drawingSelect}>{itemSelect}</FilterSheet>
    : <>{drawingSelect}{itemSelect}</>
  const url = drawing === null ? undefined : urls[drawing.id]
  const missing = (title: string, tone?: 'error') => (
    <DrawingCard filters={filters}><EmptyState tone={tone} title={title} /></DrawingCard>
  )
  let body
  if (drawing === null) {
    body = <SectionCard><EmptyState title="Gói chưa có bản vẽ" /></SectionCard>
  } else if (drawing.imagePath === null || drawing.imageW === null || drawing.imageH === null) {
    body = missing('Bản vẽ chưa có ảnh')
  } else if (zones.length === 0) {
    body = missing('Bản vẽ chưa có zone')
  } else if (url === undefined) {
    body = missing('Không tải được bản vẽ', 'error')
  } else {
    body = (
      <DrawingCard filters={filters} actions={cardActions} bodyPadding={0}>
        <DrawingCanvas
          key={drawing.id}
          imageUrl={url}
          imageW={drawing.imageW}
          imageH={drawing.imageH}
          cells={cells}
          selectedCodes={selectedCodes}
          // «Kế hoạch» on: the plan's fills in place of the progress colours, as the GS deck.
          cellColors={fill === null ? paint.cellColors : fill.colors}
          cellBands={fill === null ? bands : undefined}
          hatchedCodes={fill === null ? paint.hatchedCodes : undefined}
          cellOpacities={fill === null ? opacities : fill.opacities}
          outlineColors={fill?.outlines}
          zoneLabels={fill?.labels}
          panZoom
          onCellClick={tap}
          onSelectDraw={multi && !phone ? box : undefined}
        />
      </DrawingCard>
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
  const detailRow = detailId === null ? undefined : planRows.find((r) => r.planZone.id === detailId)
  const barShown = phone && multi && writer && drawing !== null && zones.length > 0

  const leafList = leafNodes(nodes)
  const leaf = leafList.find((n) => n.item.id === leafId) ?? leafList[0] ?? null
  const figures = leaf === null ? undefined : leaves.get(leaf.item.id)
  const dayRows = useMemo(() => packageDayRows(data, nodes, day), [data, nodes, day])
  const waste = useMemo(() => wasteTotals(data, day), [data, day])

  const rail = (
    <>
      <ItemProgressCard nodes={nodes} leaves={leaves} />
      {leaf !== null && figures !== undefined && (
        <StageRollupCard
          title="Tiến độ theo bước · cộng dồn"
          extra={(
            <Select<string>
              aria-label="Hạng mục"
              {...searchSelectProps}
              {...fullOptions}
              value={leaf.item.id}
              onChange={setLeafId}
              options={leafList.map((n) => ({ value: n.item.id, label: itemLabel(n) }))}
              style={{ width: phone ? '100%' : 200 }}
            />
          )}
          extraFill={phone}
          areaCaption="m²"
          stages={stepsToStages(data.steps.filter((s) => s.itemId === leaf.item.id))}
          stageProgress={figures.stages}
          cells={figures.cells}
          totalAreaM2={figures.areaM2}
        />
      )}
      <DeckTodayCard
        showHours={false}
        todayKey={day}
        rows={dayRows}
        wasteHours={{ day: waste.dayHours, total: waste.totalHours }}
        title={`Thông tin nhanh — ${day === today ? 'Hôm nay' : formatDay(day)}`}
        emptyText="Chưa có cập nhật nào trong ngày này"
        extra={(
          <DatePicker
            aria-label="Ngày"
            value={dayjs(day)}
            format="DD/MM/YYYY"
            allowClear={false}
            inputReadOnly={phone}
            disabledDate={(d) => d.format('YYYY-MM-DD') > today}
            onChange={(d) => { if (d) setDay(d.format('YYYY-MM-DD')) }}
            style={{ width: 150 }}
          />
        )}
      />
      {planShown && <PlanListCard rows={planRows} onOpen={(r) => setDetailId(r.planZone.id)} />}
    </>
  )
  const selectionBar = barShown && (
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
  )
  const percentCard = <PercentItemsCard rows={percentRows} writer={writer} onOpen={openPercent} />
  const gap = phone ? space.lg : space.xl

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap, minWidth: 0 }}>
      <div
        data-testid="gt-progress"
        style={{
          display: 'grid',
          gridTemplateColumns: phone ? 'minmax(0,1fr)' : 'minmax(0,1fr) minmax(320px,372px)',
          gap,
          alignItems: 'start',
        }}
      >
        {phone ? (
          // One column, the drawing first; flat, so the selection bar sticks against the whole tab.
          <>{body}{selectionBar}{percentCard}{rail}</>
        ) : (
          <>
            <div data-testid="gt-progress-main" style={{ display: 'flex', flexDirection: 'column', gap, minWidth: 0 }}>
              {body}{percentCard}
            </div>
            <div data-testid="gt-progress-rail" style={{ display: 'flex', flexDirection: 'column', gap, minWidth: 0 }}>
              {rail}
            </div>
          </>
        )}
      </div>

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
      {detailRow !== undefined && (
        <PlanZoneDetailModal
          key={detailRow.planZone.id}
          row={detailRow}
          admin={admin}
          onClose={() => setDetailId(null)}
          onSetActual={(pz) => {
            setDetailId(null)
            setRaising(pz.id)
          }}
          onDeleted={() => {
            setDetailId(null)
            void reloadPlans()
          }}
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
