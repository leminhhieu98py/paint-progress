import { Select, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo } from 'react'
import { CategoryBadge } from '../../../components/CategoryBadge'
import type { CategoryValue } from '../../../components/categoryTone'
import { EmptyState } from '../../../components/EmptyState'
import { FilterBar } from '../../../components/FilterBar'
import { FilterSheet } from '../../../components/FilterSheet'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { PAINT_STATUS_LABEL, formatPctValue } from '../../../domain/goithau/format'
import type { GtPaintStatus, PaintControlLeaf } from '../../../domain/goithau/paint'
import { formatGtQty } from '../../../domain/goithau/stock'
import { MISSING, formatAreaM2 } from '../../../lib/format'
import { type } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { ALL, fixedText, pctText } from './stockCells'

interface Row {
  key: string
  itemId: string
  /** The leaf's total row («Cộng …»). */
  total: boolean
  label: string
  stepName: string
  paintName: string
  /** «KL thi công (m²)», blank on a total row. */
  builtM2: number | null
  doneM2: number | null
  requiredL: number
  theoreticalL: number
  issuedL: number
  lfTheory: number | null
  lfActual: number | null
  deltaL: number
  status: GtPaintStatus
}

const signed = (n: number, text: string): string => (n > 0 ? `+${text}` : n < 0 ? `−${text}` : text)

/**
 * The gap of what was issued over the theoretical quantity, in litres and,
 * when there is a theoretical quantity, as the share the status reads
 * (GT-CALC-P3): «+1,846 (+7,06%)».
 */
function deltaText(deltaL: number, theoreticalL: number): string {
  const litres = signed(deltaL, formatGtQty(Math.abs(deltaL)))
  if (theoreticalL <= 0) return litres
  const share = (deltaL / theoreticalL) * 100
  return `${litres} (${signed(share, formatPctValue(Math.abs(share)))})`
}

/**
 * «Kiểm soát sơn» (GT-STK-6, GT-CALC-P1..P4, R8-VT-3): per leaf with a paint
 * system, one row per system step -- its paint, the area built (done ×
 * coefficient) and done, the paint the leaf needs, the theoretical quantity
 * for the area done, what was issued, the loss factors (a negative actual
 * one when less was issued than the area needs) and the verdict --, then
 * the leaf's total «Cộng <leaf>» in bold: its LF lý thuyết weighted over
 * the rows, its KL cells blank. Filtered by leaf as the filter changes (the
 * filter also narrows «Thinner» below).
 */
export function PaintControlTable({ leaves, labelOf, itemId, onItemChange }: {
  leaves: PaintControlLeaf[]
  labelOf: (itemId: string) => string
  /** The «Hạng mục» filter (`ALL` or a leaf id), held by the section: «Thinner» below reads it too. */
  itemId: string
  onItemChange: (itemId: string) => void
}) {
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()

  const rows = useMemo<Row[]>(() => leaves
    .filter((l) => itemId === ALL || l.itemId === itemId)
    .flatMap((l) => {
      const label = labelOf(l.itemId)
      return [
        ...l.rows.map((r) => ({
          key: r.stepId, itemId: l.itemId, total: false, label, stepName: r.stepName, paintName: r.paintName,
          builtM2: r.builtM2, doneM2: r.doneM2, requiredL: r.requiredL, theoreticalL: r.theoreticalL, issuedL: r.issuedL,
          lfTheory: r.lfTheory, lfActual: r.lfActual, deltaL: r.deltaL, status: r.status,
        })),
        {
          key: `total:${l.itemId}`, itemId: l.itemId, total: true, label: `Cộng ${label}`, stepName: '', paintName: '',
          builtM2: null, doneM2: null, requiredL: l.total.requiredL, theoreticalL: l.total.theoreticalL,
          issuedL: l.total.issuedL, lfTheory: l.total.lfTheory, lfActual: l.total.lfActual, deltaL: l.total.deltaL, status: l.total.status,
        },
      ]
    }), [leaves, itemId, labelOf])

  // A total row reads in bodyStrong (TYP-02); its blank cells are not data, so they stay blank.
  const cell = (r: Row) => (r.total ? { style: { ...type.bodyStrong } } : {})
  const number = (title: string, key: string, value: (r: Row) => string) => ({
    title, key, align: 'center' as const, onCell: cell, render: (_v: unknown, r: Row) => value(r),
  })
  const columns: ColumnsType<Row> = [
    {
      title: 'Hạng mục', key: 'item', fixed: phone ? 'left' : undefined, onCell: cell,
      render: (_v, r) => fixedText(r.label, phone),
    },
    { title: 'Bước', key: 'step', onCell: cell, render: (_v, r) => r.stepName },
    { title: 'Sơn', key: 'paint', onCell: cell, render: (_v, r) => r.paintName },
    number('KL thi công (m²)', 'built', (r) => (r.builtM2 === null ? '' : formatAreaM2(r.builtM2))),
    number('KL hoàn thành (m²)', 'done', (r) => (r.doneM2 === null ? '' : formatAreaM2(r.doneM2))),
    number('Lượng cần (L)', 'required', (r) => formatGtQty(r.requiredL)),
    number('Lý thuyết theo KL (L)', 'theoretical', (r) => formatGtQty(r.theoreticalL)),
    number('Đã xuất (L)', 'issued', (r) => formatGtQty(r.issuedL)),
    number('LF lý thuyết', 'lfTheory', (r) => pctText(r.lfTheory)),
    number('LF thực tế', 'lfActual', (r) => pctText(r.lfActual)),
    number('Chênh lượng (L)', 'delta', (r) => (r.issuedL <= 0 && r.theoreticalL <= 0 ? MISSING : deltaText(r.deltaL, r.theoreticalL))),
    {
      title: 'Đánh giá',
      key: 'status',
      align: 'center',
      onCell: cell,
      render: (_v, r) => <CategoryBadge category="gtPaintStatus" value={PAINT_STATUS_LABEL[r.status] as CategoryValue<'gtPaintStatus'>} />,
    },
  ]

  const controls = (
    <Select<string>
      aria-label="Hạng mục"
      {...searchSelectProps}
      {...fullOptions}
      value={itemId}
      onChange={onItemChange}
      options={[
        { value: ALL, label: 'Tất cả hạng mục' },
        ...leaves.map((l) => ({ value: l.itemId, label: labelOf(l.itemId) })),
      ]}
      style={{ width: phone ? '100%' : 260 }}
    />
  )

  return (
    <>
      {leaves.length > 0 && (phone
        ? <FilterSheet count={itemId === ALL ? 0 : 1} summary={itemId === ALL ? 'Tất cả hạng mục' : labelOf(itemId)}>{controls}</FilterSheet>
        : <FilterBar>{controls}</FilterBar>)}
      <SectionCard title="Kiểm soát sơn" bodyPadding={leaves.length === 0 ? undefined : 0}>
        {leaves.length === 0
          ? <EmptyState title="Chưa khai báo hệ sơn" />
          : (
            <Table<Row>
              rowKey="key"
              bordered
              dataSource={rows}
              columns={columns}
              // No pager (UI-05 exception): a page break would split a leaf's steps from its «Cộng» total.
              pagination={false}
              scroll={{ x: 'max-content' }}
            />
          )}
      </SectionCard>
    </>
  )
}
