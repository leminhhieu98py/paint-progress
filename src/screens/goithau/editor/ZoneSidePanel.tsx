import { InputNumber, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useState, type HTMLAttributes } from 'react'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { viAreaInputProps } from '../../../components/viNumberInput'
import type { GtEditorZone } from '../../../domain/goithau/types'
import { MISSING, formatAreaM2 } from '../../../lib/format'
import { palette, space } from '../../../theme'
import { ZoneTable } from './ZoneTable'

export interface EditorItemRow {
  itemId: string
  /** The leaf as the tree numbers it, "1.1.1 Structure". */
  label: string
  /** Its zones' fill on the drawing. */
  color: string
  /** Σ m² of its zones on this drawing, as they stand. */
  sumM2: number
  zoneCount: number
  /** Every zone of the item has a typed m²: there is nothing left to share. */
  allManual: boolean
}

/** The legend row of unassigned zones, under the items. */
const UNASSIGNED = '__unassigned__'
type Row = EditorItemRow | { itemId: typeof UNASSIGNED; sumM2: number }

/** Unassigned zones are hatched on the drawing (GT-DRW-3); their key is too. */
const HATCH = `repeating-linear-gradient(45deg, ${palette.textTertiary} 0 2px, ${palette.bgSubtle} 2px 4px)`

function Dot({ fill }: { fill: string }) {
  return <span aria-hidden style={{ width: 12, height: 12, borderRadius: '50%', flex: 'none', background: fill }} />
}

/**
 * The editor's side panel (contract §6.6). «Hạng mục trên bản vẽ»: each leaf
 * on the drawing with its colour, a «Tổng m²» to share over its zones by drawn
 * area («Chia theo diện tích vẽ», GT-DRW-6; zones with a typed m² keep it) and
 * the Σ of its zones, which is the item's area; then the unassigned zones'
 * key. «Zone»: every zone of the drawing (ZoneTable).
 */
export function ZoneSidePanel({ items, unassignedM2, zones, itemLabels, disabled, onShare, onRename, onArea }: {
  items: EditorItemRow[]
  unassignedM2: number
  zones: GtEditorZone[]
  itemLabels: Map<string, string>
  /** A save is in flight: nothing here may change the zones. */
  disabled: boolean
  onShare: (itemId: string, totalM2: number) => void
  onRename: (code: string, next: string) => boolean
  onArea: (code: string, areaM2: number) => void
}) {
  // What was typed per item; an item not typed for shows its Σ.
  const [totals, setTotals] = useState<Record<string, number | null>>({})
  const totalOf = (r: EditorItemRow) => (r.itemId in totals ? totals[r.itemId] : r.sumM2)

  const columns: ColumnsType<Row> = [
    {
      title: 'Hạng mục',
      key: 'item',
      render: (_v, r) => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm, minWidth: 0 }}>
          {r.itemId === UNASSIGNED
            ? <><Dot fill={HATCH} /><span>Chưa gán</span></>
            : <><Dot fill={(r as EditorItemRow).color} /><span>{(r as EditorItemRow).label}</span></>}
        </span>
      ),
    },
    {
      title: 'Tổng m²',
      key: 'total',
      align: 'center',
      render: (_v, r) => {
        if (r.itemId === UNASSIGNED) return MISSING
        const row = r as EditorItemRow
        return (
          <InputNumber<number>
            aria-label={`Tổng m² ${row.label}`}
            {...viAreaInputProps}
            min={0}
            disabled={disabled}
            value={totalOf(row)}
            onChange={(value) => setTotals((t) => ({ ...t, [row.itemId]: value }))}
            style={{ width: 120 }}
          />
        )
      },
    },
    {
      title: 'Σ zone (m²)',
      key: 'sum',
      align: 'center',
      render: (_v, r) => formatAreaM2(r.sumM2),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      align: 'center',
      fixed: 'right',
      render: (_v, r) => {
        if (r.itemId === UNASSIGNED) return null
        const row = r as EditorItemRow
        const total = totalOf(row)
        return (
          <IconAction
            verb="shareByArea"
            label="Chia theo diện tích vẽ"
            tooltip={row.allManual ? 'Mọi zone đã nhập m² tay' : undefined}
            disabled={disabled || total === null || row.zoneCount === 0 || row.allManual}
            onClick={() => total !== null && onShare(row.itemId, total)}
          />
        )
      },
    },
  ]
  const rows: Row[] = [...items, { itemId: UNASSIGNED, sumM2: unassignedM2 }]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: space.xl, minWidth: 0 }}>
      <SectionCard title="Hạng mục trên bản vẽ">
        <Table<Row>
          rowKey="itemId"
          dataSource={rows}
          columns={columns}
          pagination={false}
          scroll={{ x: 'max-content' }}
          onRow={(r) => ({
            'data-testid': r.itemId === UNASSIGNED ? 'gt-editor-unassigned' : `gt-editor-item-${r.itemId}`,
          }) as HTMLAttributes<HTMLElement>}
        />
      </SectionCard>
      <SectionCard title="Zone">
        <ZoneTable zones={zones} itemLabels={itemLabels} disabled={disabled} onRename={onRename} onArea={onArea} />
      </SectionCard>
    </div>
  )
}
