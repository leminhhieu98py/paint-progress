import { Input, Select, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo, useState } from 'react'
import { CategoryBadge } from '../../../components/CategoryBadge'
import type { CategoryValue } from '../../../components/categoryTone'
import { EmptyState } from '../../../components/EmptyState'
import { FilterBar } from '../../../components/FilterBar'
import { FilterSheet } from '../../../components/FilterSheet'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { useTablePagination } from '../../../components/tablePagination'
import { useDebouncedValue } from '../../../components/useDebouncedValue'
import { MATERIAL_GROUP_LABEL, RECEIPT_STATUS_LABEL } from '../../../domain/goithau/format'
import { formatGtQty, type GtMaterialTableRow } from '../../../domain/goithau/stock'
import type { GtMaterialGroup } from '../../../domain/goithau/types'
import { MISSING } from '../../../lib/format'
import { matchesSearch } from '../../../lib/search'
import { useFieldPhone } from '../../gs/fieldSections'
import { VtLongText } from '../../vattu/components/VtLongText'
import { ALL, fixedText, groupBadge, pctText, qtyText } from './stockCells'

const GROUPS: GtMaterialGroup[] = ['paint', 'thinner', 'solvent', 'other']

/** One line per row (Tổng quan, R8-OV-3): the table scrolls inside its card instead. */
const NOWRAP = { style: { whiteSpace: 'nowrap' as const } }

/**
 * «Bảng vật tư» (R8-VT-2): every material of the package -- paint, thinner,
 * solvent, other -- in material order: its plan, what was received (and its
 * share of the plan), issued, held and still to be supplied, with the
 * receipt status ("-" without a plan). The admin (`isAdmin`, seePlanSplit)
 * also reads the computed figure and the override («Tính theo định mức»,
 * «PMC chốt»). In the Vật tư tab it is filtered by group and by name as the
 * filters change; `readOnly` (Tổng quan) shows the table alone, one line per
 * row, scrolling inside its card.
 */
export function MaterialTable({ rows, isAdmin, readOnly = false }: {
  rows: GtMaterialTableRow[]
  isAdmin: boolean
  readOnly?: boolean
}) {
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const [grp, setGrp] = useState<GtMaterialGroup | typeof ALL>(ALL)
  const [search, setSearch] = useState('')
  const query = useDebouncedValue(search)

  const shown = useMemo(() => (readOnly
    ? rows
    : rows.filter((r) => (grp === ALL || r.grp === grp) && matchesSearch(r.name, query))), [rows, grp, query, readOnly])
  const pagination = useTablePagination(shown.length, `${grp}|${query}`)

  // Fixed widths for every figure, so the admin's twelve columns fit a 1280 px
  // card without scrolling: headers wrap, the name takes what is left (two
  // lines, the full text in its tooltip); a narrower card (a tablet) scrolls
  // rather than clips. Phones and the read-only table scroll sideways with
  // one line per row, so no width there (MOB-01).
  const sized = !phone && !readOnly
  const colW = (px: number) => (sized ? px : undefined)
  const onCell = readOnly ? () => NOWRAP : undefined
  const number = (title: string, key: string, width: number, value: (r: GtMaterialTableRow) => string) => ({
    title, key, width: colW(width), align: 'center' as const, onCell, render: (_v: unknown, r: GtMaterialTableRow) => value(r),
  })
  const columns: ColumnsType<GtMaterialTableRow> = [
    {
      title: 'Tên vật tư', key: 'name', fixed: phone ? 'left' : undefined, onCell,
      render: (_v, r) => (phone ? fixedText(r.name, phone) : readOnly ? r.name : <VtLongText text={r.name} />),
    },
    { title: 'ĐVT', key: 'unit', width: colW(64), onCell, render: (_v, r) => r.unit },
    { title: 'Nhóm vật tư', key: 'grp', width: colW(96), align: 'center', onCell, render: (_v, r) => groupBadge(r.grp) },
    ...(isAdmin
      ? [
        number('Tính theo định mức', 'computed', 104, (r) => qtyText(r.computed)),
        number('PMC chốt', 'override', 104, (r) => qtyText(r.override)),
      ]
      : []),
    number('PMC dự kiến cấp', 'plan', 104, (r) => qtyText(r.plan)),
    number('Đã nhận', 'received', 96, (r) => formatGtQty(r.received)),
    number('% đã nhận', 'receivedPct', 84, (r) => pctText(r.receivedPct)),
    number('Đã xuất', 'issued', 96, (r) => formatGtQty(r.issued)),
    number('Tồn kho', 'stock', 96, (r) => formatGtQty(r.stock)),
    number('SL còn phải cấp', 'remaining', 104, (r) => qtyText(r.remaining)),
    {
      title: 'Trạng thái',
      key: 'status',
      width: colW(150),
      align: 'center',
      onCell,
      render: (_v, r) => (r.status === null
        ? MISSING
        : <CategoryBadge category="gtReceiptStatus" value={RECEIPT_STATUS_LABEL[r.status] as CategoryValue<'gtReceiptStatus'>} />),
    },
  ]

  const w = (px: number) => (phone ? '100%' : px)
  const controls = (
    <>
      <Select<GtMaterialGroup | typeof ALL>
        aria-label="Nhóm vật tư"
        {...searchSelectProps}
        {...fullOptions}
        value={grp}
        onChange={setGrp}
        options={[
          { value: ALL, label: 'Tất cả nhóm' },
          ...GROUPS.map((g) => ({ value: g, label: MATERIAL_GROUP_LABEL[g] })),
        ]}
        style={{ width: w(180) }}
      />
      <Input
        aria-label="Tìm vật tư"
        placeholder="Tìm vật tư"
        allowClear
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        style={{ width: w(260) }}
      />
    </>
  )
  const count = (grp === ALL ? 0 : 1) + (query.trim() === '' ? 0 : 1)
  const summary = grp === ALL ? 'Tất cả nhóm' : MATERIAL_GROUP_LABEL[grp]

  return (
    <>
      {!readOnly && rows.length > 0 && (phone
        ? <FilterSheet count={count} summary={summary}>{controls}</FilterSheet>
        : <FilterBar>{controls}</FilterBar>)}
      <SectionCard title="Bảng vật tư" bodyPadding={rows.length === 0 ? undefined : 0}>
        {rows.length === 0
          ? <EmptyState title="Chưa có vật tư nào" />
          : (
            <Table<GtMaterialTableRow>
              rowKey="materialId"
              bordered
              dataSource={shown}
              columns={columns}
              pagination={pagination}
              scroll={sized ? { x: true } : { x: 'max-content' }}
              locale={{ emptyText: <EmptyState title="Không có vật tư phù hợp bộ lọc" /> }}
            />
          )}
      </SectionCard>
    </>
  )
}
