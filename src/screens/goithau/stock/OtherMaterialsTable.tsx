import { Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { useTablePagination } from '../../../components/tablePagination'
import { formatGtQty } from '../../../domain/goithau/stock'
import type { GtMaterial } from '../../../domain/goithau/types'
import { useFieldPhone } from '../../gs/fieldSections'
import { fixedText, groupBadge, pctText, qtyText } from './stockCells'

/** One row of `otherMaterials` (GT-CALC-P7). */
export interface OtherMaterialRow {
  materialId: string
  plan: number | null
  issued: number
  remaining: number | null
  pct: number | null
}

interface Row extends OtherMaterialRow {
  material: GtMaterial
}

/**
 * «Vật tư khác» (GT-STK-6, GT-CALC-P7): solvents, other materials and the
 * paints no paint system computes -- their plan against what the package
 * issued, what remains and the share issued ("-" without a plan).
 */
export function OtherMaterialsTable({ rows, materials }: { rows: OtherMaterialRow[]; materials: GtMaterial[] }) {
  const phone = useFieldPhone()
  const shown = useMemo(() => {
    const byId = new Map(materials.map((m) => [m.id, m]))
    return rows.flatMap((r) => {
      const material = byId.get(r.materialId)
      return material ? [{ ...r, material }] : []
    })
  }, [rows, materials])
  const pagination = useTablePagination(shown.length, null)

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
    number('Kế hoạch', 'plan', (r) => qtyText(r.plan)),
    number('Đã xuất', 'issued', (r) => formatGtQty(r.issued)),
    number('Còn lại', 'remaining', (r) => qtyText(r.remaining)),
    number('% đã xuất', 'pct', (r) => pctText(r.pct)),
  ]

  return (
    <SectionCard title="Vật tư khác" bodyPadding={shown.length === 0 ? undefined : 0}>
      {shown.length === 0
        ? <EmptyState title="Chưa có vật tư khác" />
        : (
          <Table<Row>
            rowKey="materialId"
            dataSource={shown}
            columns={columns}
            pagination={pagination}
            scroll={{ x: 'max-content' }}
          />
        )}
    </SectionCard>
  )
}
