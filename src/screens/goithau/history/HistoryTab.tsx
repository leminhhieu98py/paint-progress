import { App, DatePicker, Select, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useMemo, useState } from 'react'
import { CategoryBadge } from '../../../components/CategoryBadge'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { FilterBar } from '../../../components/FilterBar'
import { FilterSheet } from '../../../components/FilterSheet'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { useTablePagination } from '../../../components/tablePagination'
import { canUndo, formatDay, gtToday } from '../../../domain/goithau/dates'
import { formatPctValue } from '../../../domain/goithau/format'
import { flattenTree, itemLabel } from '../../../domain/goithau/tree'
import type { DayKey, GtPctEvent, GtZoneEvent } from '../../../domain/goithau/types'
import { undoPctEvent, undoZoneEvent } from '../../../lib/goithauApi/progress'
import { MISSING, formatAreaM2 } from '../../../lib/format'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtPackage } from '../package/usePackageData'
import { useGtCan } from '../useGtCan'

const ALL = '__all__'
const NOT_STARTED = 'Chưa bắt đầu'

/** A moment as Vietnam reads it (UTC+7, no daylight saving): "dd/mm/yyyy HH:mm". */
function formatMoment(iso: string): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return MISSING
  const d = new Date(t + 7 * 3600_000)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`
}

/** The latest live event of each key (highest id: dates only go forward per zone / item, CR-17). */
function latestLive<T extends { id: number; undoneAt: string | null }>(events: T[], key: (e: T) => string): Map<string, T> {
  const out = new Map<string, T>()
  for (const e of events) {
    if (e.undoneAt !== null) continue
    const seen = out.get(key(e))
    if (!seen || e.id > seen.id) out.set(key(e), e)
  }
  return out
}

interface Row {
  key: string
  id: number
  createdAt: string
  workDate: DayKey
  itemId: string
  drawingId: string | null
  /** «S2 · 1.1.1 Structure» for a zone, the item for a percent step. */
  target: string
  change: string
  areaM2: number
  who: string | null
  whoKey: string
  note: string
  undone: boolean
  undo: { title: string; run: () => Promise<void> } | null
}

/**
 * Lịch sử (GT-UPD-8, contract §6.8): every progress update of the package,
 * zones and percent steps together, newest first, filtered as the filters
 * change. Figures use the current areas (CR-14): a zone's area, a percent
 * step's change × the item's area. A writer undoes a zone's or an item's
 * latest live update here too (GT-UPD-7); a percent batch is undone whole.
 */
export function HistoryTab() {
  const { message } = App.useApp()
  const { data, nodes, reload } = useGtPackage()
  const { pkg } = data
  const { isAdmin, can } = useGtCan(pkg)
  const undoer = can('undo')
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const [today] = useState(gtToday)
  const [itemId, setItemId] = useState(ALL)
  const [drawingId, setDrawingId] = useState(ALL)
  const [who, setWho] = useState(ALL)
  const [range, setRange] = useState<{ from: DayKey | null; to: DayKey | null }>({ from: null, to: null })
  const [confirming, setConfirming] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false)
  const [undoError, setUndoError] = useState<string | null>(null)

  const flat = useMemo(() => flattenTree(nodes), [nodes])
  const leaves = useMemo(() => flat.filter((n) => n.isLeaf), [flat])
  const drawings = useMemo(() => [...data.drawings].sort((a, b) => a.seq - b.seq), [data.drawings])

  const all = useMemo<Row[]>(() => {
    const nodeById = new Map(flat.map((n) => [n.item.id, n]))
    const zoneById = new Map(data.zones.map((z) => [z.id, z]))
    const latestZone = latestLive<GtZoneEvent>(data.zoneEvents, (e) => e.zoneId)
    const latestPct = latestLive<GtPctEvent>(data.pctEvents, (e) => e.itemId)
    const labelOf = (id: string) => {
      const node = nodeById.get(id)
      return node ? itemLabel(node) : MISSING
    }
    const offered = (workDate: DayKey, isLatest: boolean, undone: boolean) => undoer && canUndo({
      isAdmin, today, editWindowDays: pkg.editWindowDays, workDate, isLatest, undone, pkgStatus: pkg.status,
    })
    const whoKeyOf = (e: { createdById: string | null; createdByName: string | null }) =>
      e.createdById ?? `name:${e.createdByName ?? ''}`

    const zoneRows = data.zoneEvents.map((e): Row => {
      const zone = zoneById.get(e.zoneId)
      const code = zone?.code ?? e.zoneCode
      const undone = e.undoneAt !== null
      return {
        key: `z${e.id}`,
        id: e.id,
        createdAt: e.createdAt,
        workDate: e.workDate,
        itemId: e.itemId,
        drawingId: zone?.drawingId ?? null,
        target: `${code} · ${labelOf(e.itemId)}`,
        change: `${e.fromStepName ?? NOT_STARTED} → ${e.toStepName ?? NOT_STARTED}`,
        areaM2: zone?.areaM2 ?? e.areaM2,
        who: e.createdByName,
        whoKey: whoKeyOf(e),
        note: e.note,
        undone,
        undo: offered(e.workDate, latestZone.get(e.zoneId)?.id === e.id, undone)
          ? {
            title: `Zone ${code} trở về ${e.fromStepName ?? NOT_STARTED}`,
            run: () => undoZoneEvent(e.id),
          }
          : null,
      }
    })
    const pctRows = data.pctEvents.map((e): Row => {
      const item = nodeById.get(e.itemId)?.item
      const undone = e.undoneAt !== null
      const batch = data.pctEvents.filter((b) => b.batchId === e.batchId && b.undoneAt === null)
      return {
        key: `p${e.id}`,
        id: e.id,
        createdAt: e.createdAt,
        workDate: e.workDate,
        itemId: e.itemId,
        drawingId: item?.drawingId ?? null,
        target: labelOf(e.itemId),
        change: `${e.stepName}: ${formatPctValue(e.fromPct)} → ${formatPctValue(e.toPct)}`,
        areaM2: ((e.toPct - e.fromPct) / 100) * (item?.areaM2 ?? e.areaM2 ?? 0),
        who: e.createdByName,
        whoKey: whoKeyOf(e),
        note: e.note,
        undone,
        undo: offered(e.workDate, latestPct.get(e.itemId)?.batchId === e.batchId, undone)
          ? {
            title: `Hoàn tác cả ${batch.length} bước của lần nhập ngày ${formatDay(e.workDate)}`,
            run: () => undoPctEvent(Math.min(...batch.map((b) => b.id))),
          }
          : null,
      }
    })
    return [...zoneRows, ...pctRows].sort((a, b) => (
      a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.id - a.id
    ))
  }, [data, flat, isAdmin, today, undoer, pkg.editWindowDays, pkg.status])

  const people = useMemo(() => {
    const seen = new Map<string, string>()
    for (const r of all) if (!seen.has(r.whoKey)) seen.set(r.whoKey, r.who ?? MISSING)
    return [...seen].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'vi'))
  }, [all])

  const filters = useMemo(() => ({ itemId, drawingId, who, ...range }), [itemId, drawingId, who, range])
  const rows = useMemo(() => all.filter((r) => (
    (filters.itemId === ALL || r.itemId === filters.itemId)
    && (filters.drawingId === ALL || r.drawingId === filters.drawingId)
    && (filters.who === ALL || r.whoKey === filters.who)
    && (filters.from === null || r.workDate >= filters.from)
    && (filters.to === null || r.workDate <= filters.to)
  )), [all, filters])
  const pagination = useTablePagination(rows.length, JSON.stringify(filters))

  const runUndo = async () => {
    if (confirming?.undo == null || busy) return
    setBusy(true)
    setUndoError(null)
    try {
      await confirming.undo.run()
      message.success('Đã hoàn tác')
      setConfirming(null)
      void reload()
    } catch (e) {
      setUndoError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const columns: ColumnsType<Row> = [
    {
      title: 'Ngày thi công', key: 'day', align: 'center', fixed: phone ? 'left' : undefined,
      render: (_v, r) => formatDay(r.workDate),
    },
    { title: 'Zone / Hạng mục', key: 'target', render: (_v, r) => r.target },
    { title: 'Thay đổi', key: 'change', render: (_v, r) => r.change },
    { title: 'Diện tích (m²)', key: 'area', align: 'center', render: (_v, r) => formatAreaM2(r.areaM2) },
    { title: 'Người cập nhật', key: 'who', render: (_v, r) => r.who ?? MISSING },
    { title: 'Thời điểm', key: 'at', align: 'center', render: (_v, r) => formatMoment(r.createdAt) },
    { title: 'Ghi chú', key: 'note', render: (_v, r) => (r.note === '' ? MISSING : r.note) },
    {
      title: 'Trạng thái',
      key: 'status',
      align: 'center',
      render: (_v, r) => (r.undone ? <CategoryBadge category="gtUndone" value="Đã hoàn tác" /> : MISSING),
    },
    ...(undoer ? [{
      title: 'Thao tác',
      key: 'actions',
      align: 'center' as const,
      fixed: 'right' as const,
      width: 90,
      render: (_v: unknown, r: Row) => (r.undo === null ? null : (
        <IconAction
          verb="undoEvent"
          label="Hoàn tác"
          onClick={() => {
            setUndoError(null)
            setConfirming(r)
          }}
        />
      )),
    }] : []),
  ]

  const w = (px: number) => (phone ? '100%' : px)
  const controls = (
    <>
      <Select<string>
        aria-label="Hạng mục"
        {...searchSelectProps}
        {...fullOptions}
        value={itemId}
        onChange={setItemId}
        options={[{ value: ALL, label: 'Tất cả hạng mục' }, ...leaves.map((n) => ({ value: n.item.id, label: itemLabel(n) }))]}
        style={{ width: w(240) }}
      />
      <Select<string>
        aria-label="Bản vẽ"
        {...searchSelectProps}
        {...fullOptions}
        value={drawingId}
        onChange={setDrawingId}
        options={[{ value: ALL, label: 'Tất cả bản vẽ' }, ...drawings.map((d) => ({ value: d.id, label: d.name }))]}
        style={{ width: w(220) }}
      />
      <Select<string>
        aria-label="Người cập nhật"
        {...searchSelectProps}
        {...fullOptions}
        value={who}
        onChange={setWho}
        options={[{ value: ALL, label: 'Tất cả người cập nhật' }, ...people]}
        style={{ width: w(220) }}
      />
      <DatePicker.RangePicker
        aria-label="Khoảng ngày"
        allowEmpty={[true, true]}
        format="DD/MM/YYYY"
        placeholder={['Từ ngày', 'Đến ngày']}
        inputReadOnly={phone}
        style={{ width: w(260) }}
        value={[range.from === null ? null : dayjs(range.from), range.to === null ? null : dayjs(range.to)]}
        onChange={(dates) => setRange({
          from: dates?.[0] ? dates[0].format('YYYY-MM-DD') : null,
          to: dates?.[1] ? dates[1].format('YYYY-MM-DD') : null,
        })}
      />
    </>
  )
  const filterCount = [itemId, drawingId, who].filter((v) => v !== ALL).length
    + (range.from !== null || range.to !== null ? 1 : 0)
  const chosenLeaf = leaves.find((n) => n.item.id === itemId)
  const filterSummary = chosenLeaf ? itemLabel(chosenLeaf) : 'Tất cả hạng mục'

  const none = all.length === 0

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, minWidth: 0 }}>
      {!none && (phone
        ? <FilterSheet count={filterCount} summary={filterSummary}>{controls}</FilterSheet>
        : <FilterBar>{controls}</FilterBar>)}
      {none
        ? <SectionCard><EmptyState title="Chưa có cập nhật nào" /></SectionCard>
        : (
          <SectionCard bodyPadding={0}>
            <Table<Row>
              rowKey={(r) => r.key}
              dataSource={rows}
              columns={columns}
              pagination={pagination}
              scroll={{ x: 'max-content' }}
              locale={{ emptyText: <EmptyState title="Không có cập nhật phù hợp bộ lọc" /> }}
            />
          </SectionCard>
        )}
      <ConsequenceModal
        open={confirming !== null}
        tone="warn"
        title="Hoàn tác cập nhật?"
        consequences={confirming?.undo ? [confirming.undo.title] : []}
        okText="Hoàn tác"
        confirmLoading={busy}
        error={undoError}
        onOk={() => void runUndo()}
        onCancel={() => {
          setConfirming(null)
          setUndoError(null)
        }}
      />
    </div>
  )
}
