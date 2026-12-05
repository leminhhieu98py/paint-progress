import { App } from 'antd'
import { useMemo, useState } from 'react'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { useTypeScale } from '../../../components/typeScale'
import { MISSING, MOVEMENT_LABEL, formatDay, formatQty } from '../../../domain/vattu/format'
import type { Batch, Location, Material, Movement, MovementKind, Warehouse } from '../../../domain/vattu/types'
import { cancelMovement } from '../../../lib/vattuApi'
import { palette, space } from '../../../theme'
import { MaterialImage } from '../components/MaterialImage'
import { placeLabel } from './putAwayRows'

/** How many recent movements the list shows. */
const RECENT_LIMIT = 10

/**
 * The latest stock-ins of `kinds` (Nhập kho, Nhập khác), newest first, each
 * with who recorded it. The admin cancels one (B17/B18); the server refuses
 * when that would leave a stock row negative ("Không đủ tồn để huỷ").
 */
export function RecentStockIn({ title, movements, kinds, materials, warehouses, locations, batches, canCancel, onCancelled }: {
  title: string
  movements: readonly Movement[]
  kinds: readonly MovementKind[]
  materials: Material[]
  warehouses: Warehouse[]
  locations: Location[]
  batches: readonly Batch[]
  canCancel: boolean
  onCancelled: () => Promise<void>
}) {
  const { message } = App.useApp()
  const type = useTypeScale()
  const [cancelling, setCancelling] = useState<Movement | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const recent = useMemo(
    () => movements
      .filter((v) => kinds.includes(v.kind) && !v.cancelled)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .slice(0, RECENT_LIMIT),
    [movements, kinds],
  )
  const materialOf = (id: string) => materials.find((x) => x.id === id)
  const batchOf = (id: string | null) => (id === null ? undefined : batches.find((b) => b.id === id))
  const places = { warehouses, locations }

  const cancel = async (v: Movement) => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await cancelMovement(v.id)
      message.success(`Đã huỷ phiếu ${MOVEMENT_LABEL[v.kind].toLowerCase()} ${materialOf(v.materialId)?.code ?? ''}`.trim())
      setCancelling(null)
      await onCancelled()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const shown = cancelling === null ? undefined : materialOf(cancelling.materialId)
  return (
    <SectionCard title={title}>
      {recent.length === 0 ? <EmptyState title="Chưa có phiếu nào" /> : (
        <ul
          aria-label={title}
          style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: space.md }}
        >
          {recent.map((v) => {
            const mat = materialOf(v.materialId)
            const batch = batchOf(v.batchId)
            return (
              <li key={v.id} style={{ display: 'flex', gap: space.md, alignItems: 'center', minWidth: 0 }}>
                <MaterialImage path={mat?.imagePath ?? null} version={mat?.updatedAt} size={40} alt="" />
                <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: '1 1 auto' }}>
                  <span style={type.bodyStrong}>{`${formatDay(v.occurredOn)} · ${formatQty(v.qty)} ${mat?.unit ?? ''}`.trim()}</span>
                  <span style={type.body}>{`${mat?.code ?? MISSING} · ${mat?.name ?? MISSING}`}</span>
                  <span style={{ ...type.caption, color: palette.textSecondary }}>
                    {[
                      MOVEMENT_LABEL[v.kind],
                      placeLabel(v.warehouseId, v.locationId, places),
                      ...(batch === undefined ? [] : [`Lô ${batch.batchNo}`]),
                      ...(v.reason === null ? [] : [v.reason]),
                      v.createdByName ?? MISSING,
                    ].join(' · ')}
                  </span>
                </div>
                {canCancel && (
                  <IconAction
                    verb="delete"
                    label="Huỷ phiếu"
                    disabled={busy}
                    onClick={() => {
                      setError(null)
                      setCancelling(v)
                    }}
                  />
                )}
              </li>
            )
          })}
        </ul>
      )}
      <ConsequenceModal
        open={cancelling !== null}
        tone="danger"
        title={`Huỷ phiếu ${cancelling === null ? '' : MOVEMENT_LABEL[cancelling.kind].toLowerCase()} ${shown?.code ?? ''}?`}
        consequences={cancelling === null ? [] : [
          `Tồn tại ${placeLabel(cancelling.warehouseId, cancelling.locationId, places)} giảm ${formatQty(cancelling.qty)} ${shown?.unit ?? ''}`.trim(),
          'Không huỷ được khi lượng này đã cấp phát hoặc chuyển đi',
        ]}
        okText="Huỷ phiếu"
        cancelText="Đóng"
        confirmLoading={busy}
        error={error}
        onCancel={() => !busy && setCancelling(null)}
        onOk={() => cancelling && void cancel(cancelling)}
      />
    </SectionCard>
  )
}
