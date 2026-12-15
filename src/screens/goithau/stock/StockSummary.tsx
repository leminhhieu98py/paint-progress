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
import type { GtMaterialPlan } from '../../../domain/goithau/paint'
import { formatGtQty, type GtStockSummaryRow } from '../../../domain/goithau/stock'
import type { GtMaterial, GtMaterialGroup } from '../../../domain/goithau/types'
import { MISSING } from '../../../lib/format'
import { matchesSearch } from '../../../lib/search'
import { useFieldPhone } from '../../gs/fieldSections'
import { ALL, fixedText, groupBadge, pctText, qtyText } from './stockCells'

const GROUPS: GtMaterialGroup[] = ['paint', 'thinner', 'solvent', 'other']

interface Row extends GtStockSummaryRow {
  material: GtMaterial
}

/**
 * «Tổng hợp» (GT-STK-6, GT-CALC-P7): per material, its plan, what was
 * received (and its share of the plan), issued, held and still to be
 * supplied, with the receipt status ("-" without a plan). Plans come from
 * `materialPlans` only (AC-9): the admin also reads the computed figure and
 * the override («Tính theo định mức», «PMC chốt»); every other role the
 * effective plan alone. Filtered by group and by name as the filters change.
 */
export function StockSummary({ materials, rows, plans, split }: {
  materials: GtMaterial[]
  rows: GtStockSummaryRow[]
  plans: Map<string, GtMaterialPlan>
  /** The admin's computed / override columns (seePlanSplit). */
  split: boolean
}) {
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const [grp, setGrp] = useState<GtMaterialGroup | typeof ALL>(ALL)
  const [search, setSearch] = useState('')
  const query = useDebouncedValue(search)

  const byId = useMemo(() => new Map(materials.map((m) => [m.id, m])), [materials])
  const shown = useMemo(() => rows.flatMap((r) => {
    const material = byId.get(r.materialId)
    if (!material || (grp !== ALL && material.grp !== grp) || !matchesSearch(material.name, query)) return []
    return [{ ...r, material }]
  }), [rows, byId, grp, query])
  const pagination = useTablePagination(shown.length, `${grp}|${query}`)

  const planColumn = (title: string, key: keyof GtMaterialPlan) => ({
    title,
    key,
    align: 'center' as const,
    render: (_v: unknown, r: Row) => qtyText(plans.get(r.materialId)?.[key]),
  })
  const number = (title: string, key: string, value: (r: Row) => string) => ({
    title, key, align: 'center' as const, render: (_v: unknown, r: Row) => value(r),
  })
  const columns: ColumnsType<Row> = [
    {
      title: 'Vật tư', key: 'name', fixed: phone ? 'left' : undefined,
      render: (_v, r) => fixedText(r.material.name, phone),
    },
    { title: 'ĐVT', key: 'unit', render: (_v, r) => r.material.unit },
    { title: 'Nhóm', key: 'grp', align: 'center', render: (_v, r) => groupBadge(r.material.grp) },
    ...(split ? [planColumn('Tính theo định mức', 'computed'), planColumn('PMC chốt', 'override')] : []),
    planColumn('PMC dự kiến cấp', 'effective'),
    number('Đã nhận', 'received', (r) => formatGtQty(r.received)),
    number('% nhận', 'receivedPct', (r) => pctText(r.receivedPct)),
    number('Đã xuất', 'issued', (r) => formatGtQty(r.issued)),
    number('Tồn kho', 'stock', (r) => formatGtQty(r.stock)),
    number('Còn phải cấp', 'toSupply', (r) => qtyText(r.toSupply)),
    {
      title: 'Trạng thái',
      key: 'status',
      align: 'center',
      render: (_v, r) => (r.status === null
        ? MISSING
        : <CategoryBadge category="gtReceiptStatus" value={RECEIPT_STATUS_LABEL[r.status] as CategoryValue<'gtReceiptStatus'>} />),
    },
  ]

  const w = (px: number) => (phone ? '100%' : px)
  const controls = (
    <>
      <Select<GtMaterialGroup | typeof ALL>
        aria-label="Nhóm"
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
      {materials.length > 0 && (phone
        ? <FilterSheet count={count} summary={summary}>{controls}</FilterSheet>
        : <FilterBar>{controls}</FilterBar>)}
      <SectionCard title="Tổng hợp" bodyPadding={materials.length === 0 ? undefined : 0}>
        {materials.length === 0
          ? <EmptyState title="Chưa có vật tư nào" />
          : (
            <Table<Row>
              rowKey="materialId"
              dataSource={shown}
              columns={columns}
              pagination={pagination}
              scroll={{ x: 'max-content' }}
              locale={{ emptyText: <EmptyState title="Không có vật tư phù hợp bộ lọc" /> }}
            />
          )}
      </SectionCard>
    </>
  )
}
