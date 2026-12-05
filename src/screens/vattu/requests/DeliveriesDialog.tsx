import { Alert, App, Button, Modal, Space, Table } from 'antd'
import { useRef, useState } from 'react'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { modalProps } from '../../../components/modalChrome'
import { StatusPill } from '../../../components/StatusPill'
import { tablePagination } from '../../../components/tablePagination'
import { deliveryLateDays } from '../../../domain/vattu/calc'
import { MISSING, formatDay, formatQty } from '../../../domain/vattu/format'
import { ASSET_GROUPS, type DayKey, type Delivery, type Warehouse } from '../../../domain/vattu/types'
import { cancelDelivery, editDelivery } from '../../../lib/vattuApi'
import { space } from '../../../theme'
import { DeliveryFields } from '../inbound/receiveFields'
import { deliveryError, noteOrNull, type DeliveryDraft } from '../inbound/receiveForm'
import type { LineRow } from './requestRows'

/**
 * The deliveries of one request line, for every role (RCV-1: several per
 * line). The admin edits one (CR-12: the server replaces it) or cancels
 * one (refused once anything was put away from it) -- B17, admin only.
 */
export function DeliveriesDialog({ row, isAdmin, warehouses, today, onClose, onChanged }: {
  row: LineRow
  isAdmin: boolean
  warehouses: Warehouse[]
  today: DayKey
  onClose: () => void
  onChanged: () => Promise<void>
}) {
  const { message } = App.useApp()
  const [editing, setEditing] = useState<Delivery | null>(null)
  const [cancelling, setCancelling] = useState<Delivery | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const running = useRef(false)
  const names = new Map(warehouses.map((w) => [w.id, w.name]))
  const unit = row.material?.unit ?? ''

  const cancel = async () => {
    if (!cancelling || running.current) return
    running.current = true
    setBusy(true)
    setError(null)
    try {
      await cancelDelivery(cancelling.id)
      message.success(`Đã huỷ lần giao ngày ${formatDay(cancelling.deliveredOn)}`)
      setCancelling(null)
      await onChanged()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <>
      <Modal
        open
        title={`Lần giao hàng · ${row.material?.code ?? row.line.seq}`}
        onCancel={onClose}
        width={760}
        {...modalProps}
        footer={[<Button key="close" onClick={onClose}>Đóng</Button>]}
      >
        {row.deliveries.length === 0 ? <EmptyState title="Chưa có lần giao nào" /> : (
          <Table<Delivery>
            rowKey="id"
            dataSource={row.deliveries}
            pagination={tablePagination(row.deliveries.length)}
            scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Ngày giao', dataIndex: 'deliveredOn', align: 'center', render: (d: DayKey) => formatDay(d) },
              { title: 'Số lượng', dataIndex: 'qty', align: 'center', render: (q: number) => `${formatQty(q)} ${unit}` },
              {
                title: 'Kho nhận',
                dataIndex: 'warehouseId',
                render: (id: string | null) => (id === null ? MISSING : names.get(id) ?? MISSING),
              },
              { title: 'Ghi chú', dataIndex: 'note', render: (n: string | null) => n ?? MISSING },
              {
                title: 'Trễ',
                key: 'late',
                align: 'center',
                render: (_: unknown, d) => {
                  const late = deliveryLateDays(d, row.line)
                  return late === null ? MISSING : <StatusPill tone="danger">{`${late} ngày`}</StatusPill>
                },
              },
              { title: 'Người ghi', dataIndex: 'createdByName', render: (n: string | null) => n ?? MISSING },
              ...(isAdmin ? [{
                title: 'Thao tác',
                key: 'actions',
                align: 'center' as const,
                fixed: 'right' as const,
                render: (_: unknown, d: Delivery) => (
                  <Space size={space.xs}>
                    <IconAction verb="edit" label="Sửa lần giao" onClick={() => setEditing(d)} />
                    <IconAction
                      verb="delete"
                      label="Huỷ lần giao"
                      danger
                      onClick={() => {
                        setError(null)
                        setCancelling(d)
                      }}
                    />
                  </Space>
                ),
              }] : []),
            ]}
          />
        )}
      </Modal>

      {editing !== null && (
        <DeliveryEditDialog
          key={editing.id}
          delivery={editing}
          row={row}
          warehouses={warehouses}
          today={today}
          onClose={() => setEditing(null)}
          onSaved={onChanged}
        />
      )}

      <ConsequenceModal
        open={cancelling !== null}
        tone="danger"
        title={cancelling ? `Huỷ lần giao ngày ${formatDay(cancelling.deliveredOn)}?` : ''}
        items={cancelling ? [{
          label: `${formatQty(cancelling.qty)} ${unit} · ${row.material?.code ?? ''}`,
          meta: cancelling.warehouseId === null ? undefined : names.get(cancelling.warehouseId),
        }] : []}
        consequences={['Số đã giao của dòng giảm tương ứng', 'Không hoàn tác được']}
        okText="Huỷ lần giao"
        confirmLoading={busy}
        error={error}
        onOk={() => void cancel()}
        onCancel={() => !busy && setCancelling(null)}
      />
    </>
  )
}

/** The admin's edit of one delivery (B17, CR-12): the same fields as Nhận hàng. */
function DeliveryEditDialog({ delivery, row, warehouses, today, onClose, onSaved }: {
  delivery: Delivery
  row: LineRow
  warehouses: Warehouse[]
  today: DayKey
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const { message } = App.useApp()
  const [draft, setDraft] = useState<DeliveryDraft>({
    day: delivery.deliveredOn, qty: delivery.qty, warehouseId: delivery.warehouseId, note: delivery.note ?? '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const running = useRef(false)
  const integer = row.material !== null && ASSET_GROUPS.includes(row.material.grp)
  // This delivery's own quantity is free again when it is replaced.
  const max = row.remaining + delivery.qty
  const invalid = deliveryError(draft, { today, max, integer, historical: delivery.historical })

  const submit = async () => {
    if (running.current) return
    if (invalid !== null) {
      setError(invalid)
      return
    }
    running.current = true
    setSaving(true)
    setError(null)
    try {
      await editDelivery(delivery.id, {
        deliveredOn: draft.day as DayKey, qty: draft.qty as number, warehouseId: draft.warehouseId, note: noteOrNull(draft.note),
      })
      message.success('Đã sửa lần giao')
      onClose()
      await onSaved()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      running.current = false
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      title={`Sửa lần giao ${formatDay(delivery.deliveredOn)}`}
      onCancel={() => !saving && onClose()}
      width={480}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} onClick={() => void submit()}>Lưu</Button>,
      ]}
    >
      {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.lg }} />}
      <DeliveryFields
        value={draft}
        onChange={(d) => {
          setError(null)
          setDraft(d)
        }}
        warehouses={warehouses}
        integer={integer}
        unit={row.material?.unit ?? ''}
        today={today}
      />
    </Modal>
  )
}
