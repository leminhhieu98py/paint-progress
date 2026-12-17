import { Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo } from 'react'
import { CategoryBadge } from '../../../components/CategoryBadge'
import type { CategoryValue } from '../../../components/categoryTone'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { useTablePagination } from '../../../components/tablePagination'
import { THINNER_STATUS_LABEL, formatPoints, round2 } from '../../../domain/goithau/format'
import type { ThinnerRow } from '../../../domain/goithau/paint'
import { formatGtQty } from '../../../domain/goithau/stock'
import type { GtMaterial } from '../../../domain/goithau/types'
import { MISSING } from '../../../lib/format'
import { useFieldPhone } from '../../gs/fieldSections'
import { ALL, fixedText } from './stockCells'

/** The package rows' target. */
const PACKAGE_LABEL = 'Cả gói'

/** A figure already on the 0..100 scale, under a «(%)» header: two places at most. */
const pctNumber = (n: number): string => formatGtQty(round2(n))

/**
 * «Thinner» (GT-STK-6, GT-CALC-P5, CR3-12): per leaf × thinner, the paint
 * and thinner issued, their actual ratio against the norm (weighted by the
 * paint issued) and the gap in points with its verdict (R3-9); the same per
 * thinner over the whole package, «Chung cả gói» issues included, last.
 */
export function ThinnerTable({ rows, materials, labelOf, itemId = ALL }: {
  rows: { leaf: ThinnerRow[]; package: ThinnerRow[] }
  materials: GtMaterial[]
  labelOf: (itemId: string) => string
  /** Kiểm soát sơn's «Hạng mục» filter: a leaf keeps its rows only; the package rows show under `ALL` alone. */
  itemId?: string
}) {
  const phone = useFieldPhone()
  const names = useMemo(() => new Map(materials.map((m) => [m.id, m.name])), [materials])
  const shown = useMemo(
    () => (itemId === ALL ? [...rows.leaf, ...rows.package] : rows.leaf.filter((r) => r.itemId === itemId)),
    [rows, itemId],
  )
  const pagination = useTablePagination(shown.length, itemId)

  const number = (title: string, key: string, value: (r: ThinnerRow) => string) => ({
    title, key, align: 'center' as const, render: (_v: unknown, r: ThinnerRow) => value(r),
  })
  const columns: ColumnsType<ThinnerRow> = [
    {
      title: 'Hạng mục', key: 'item', fixed: phone ? 'left' : undefined,
      render: (_v, r) => fixedText(r.itemId === null ? PACKAGE_LABEL : labelOf(r.itemId), phone),
    },
    { title: 'Thinner', key: 'thinner', render: (_v, r) => names.get(r.thinnerId) ?? MISSING },
    number('Sơn đã xuất (L)', 'paint', (r) => formatGtQty(r.paintIssuedL)),
    number('Thinner đã xuất (L)', 'thinnerIssued', (r) => formatGtQty(r.thinnerIssuedL)),
    number('Thinner / sơn thực tế (%)', 'ratio', (r) => (r.ratio === null ? MISSING : pctNumber(r.ratio * 100))),
    number('Định mức (%)', 'norm', (r) => pctNumber(r.normPct)),
    number('Chênh (điểm %)', 'gap', (r) => (r.ratio === null ? MISSING : formatPoints(r.ratio * 100 - r.normPct))),
    {
      title: 'Đánh giá',
      key: 'status',
      align: 'center',
      render: (_v, r) => (
        <CategoryBadge category="gtThinnerStatus" value={THINNER_STATUS_LABEL[r.status] as CategoryValue<'gtThinnerStatus'>} />
      ),
    },
  ]

  return (
    <SectionCard title="Thinner" bodyPadding={shown.length === 0 ? undefined : 0}>
      {shown.length === 0
        ? <EmptyState title="Chưa có phiếu xuất sơn hoặc thinner" />
        : (
          <Table<ThinnerRow>
            rowKey={(r) => `${r.itemId ?? 'package'}|${r.thinnerId}`}
            dataSource={shown}
            columns={columns}
            pagination={pagination}
            scroll={{ x: 'max-content' }}
          />
        )}
    </SectionCard>
  )
}
