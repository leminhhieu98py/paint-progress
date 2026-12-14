import { Input, InputNumber, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useState } from 'react'
import { StatusPill } from '../../../components/StatusPill'
import { useTablePagination } from '../../../components/tablePagination'
import { viAreaInputProps } from '../../../components/viNumberInput'
import { readingOrder } from '../../../domain/goithau/zoneCodes'
import type { GtEditorZone } from '../../../domain/goithau/types'
import { MISSING } from '../../../lib/format'

/** A zone's code, written on Enter or when the field is left; a refused one goes back to what it was. */
function CodeInput({ code, disabled, onRename }: {
  code: string
  disabled: boolean
  onRename: (code: string, next: string) => boolean
}) {
  const [draft, setDraft] = useState(code)
  const commit = () => {
    if (draft === code) return
    if (!onRename(code, draft)) setDraft(code)
  }
  return (
    <Input
      aria-label={`Mã zone ${code}`}
      value={draft}
      maxLength={30}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onPressEnter={commit}
      onBlur={commit}
      style={{ width: 110 }}
    />
  )
}

/** A zone's m², written on Enter or when the field is left; an emptied field goes back to what it was. */
function AreaInput({ zone, disabled, onArea }: {
  zone: GtEditorZone
  disabled: boolean
  onArea: (code: string, areaM2: number) => void
}) {
  const [draft, setDraft] = useState<number | null>(zone.areaM2)
  const commit = () => {
    if (draft === null) {
      setDraft(zone.areaM2)
      return
    }
    const rounded = Math.round(draft * 100) / 100
    if (rounded !== zone.areaM2) onArea(zone.code, rounded)
  }
  return (
    <InputNumber<number>
      aria-label={`Diện tích ${zone.code}`}
      {...viAreaInputProps}
      min={0}
      disabled={disabled}
      value={draft}
      onChange={setDraft}
      onPressEnter={commit}
      onBlur={commit}
      style={{ width: 120 }}
    />
  )
}

/**
 * The drawing's zones (contract §6.6), in reading order: code (renamed in
 * place, unique per drawing), item, m² (a typed figure is kept by «Chia theo
 * diện tích vẽ», GT-DRW-6) and whether the zone has progress -- such a zone
 * cannot be merged, deleted or reassigned (R-MERGE).
 */
export function ZoneTable({ zones, itemLabels, disabled, onRename, onArea }: {
  zones: GtEditorZone[]
  itemLabels: Map<string, string>
  /** A save is in flight: the fields wait. */
  disabled: boolean
  /** Answers whether the new code was taken (a refusal is said by the caller). */
  onRename: (code: string, next: string) => boolean
  onArea: (code: string, areaM2: number) => void
}) {
  const rows = readingOrder(zones)
  const pagination = useTablePagination(rows.length, 'gt-editor-zones')
  const columns: ColumnsType<GtEditorZone> = [
    {
      title: 'Mã zone',
      key: 'code',
      // Keyed by the code, so a rename or an undo starts the field from the zone's code again.
      render: (_v, z) => <CodeInput key={z.code} code={z.code} disabled={disabled} onRename={onRename} />,
    },
    {
      title: 'Hạng mục',
      key: 'item',
      render: (_v, z) => (z.itemId === null ? MISSING : itemLabels.get(z.itemId) ?? MISSING),
    },
    {
      title: 'Diện tích (m²)',
      key: 'area',
      align: 'center',
      render: (_v, z) => <AreaInput key={`${z.code}:${z.areaM2}:${z.areaManual}`} zone={z} disabled={disabled} onArea={onArea} />,
    },
    {
      title: 'Tiến độ',
      key: 'locked',
      align: 'center',
      render: (_v, z) => (z.locked ? <StatusPill tone="warn">Đã có tiến độ</StatusPill> : MISSING),
    },
  ]
  return (
    <div data-testid="gt-zone-table">
      <Table<GtEditorZone>
        rowKey="code"
        dataSource={rows}
        columns={columns}
        pagination={pagination}
        scroll={{ x: 'max-content' }}
      />
    </div>
  )
}
