import { App, Button, Modal, Typography } from 'antd'
import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { modalProps } from '../../../components/modalChrome'
import type { GtPlanZone } from '../../../domain/goithau/types'
import { deletePlanZone } from '../../../lib/goithauApi/plans'
import { MISSING, formatAreaM2, formatPercent } from '../../../lib/format'
import { space } from '../../../theme'
import { GT_HREF } from '../gtSections'
import type { PlanListRow } from './planView'

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 16, minWidth: 0 }}>
      <Typography.Text type="secondary" style={{ flex: 'none' }}>{label}</Typography.Text>
      <Typography.Text strong style={{ minWidth: 0, textAlign: 'right', overflowWrap: 'anywhere' }}>{children}</Typography.Text>
    </div>
  )
}

/**
 * A plan zone of the Tiến độ list (R8-PROG-2), read-only for everybody: its
 * step, dates, planned and done m², % and member zones. The admin also gets
 * the plan zone's actions: open the drawing in its Kế hoạch mode, raise its
 * zones to the step (`onSetActual`, the existing dialog) and delete (the
 * existing confirmation; `onDeleted` once it landed).
 */
export function PlanZoneDetailModal({ row, admin, onClose, onSetActual, onDeleted }: {
  row: PlanListRow
  admin: boolean
  onClose: () => void
  onSetActual: (pz: GtPlanZone) => void
  onDeleted: (pz: GtPlanZone) => void
}) {
  const { message } = App.useApp()
  const navigate = useNavigate()
  const [deleting, setDeleting] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const pz = row.planZone

  const confirmDelete = async () => {
    if (deleteBusy) return
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      await deletePlanZone(pz.id)
      message.success('Đã xoá zone kế hoạch')
      setDeleting(false)
      onDeleted(pz)
    } catch (e) {
      setDeleteError((e as Error).message)
    } finally {
      setDeleteBusy(false)
    }
  }

  return (
    <>
      <Modal
        open
        title={`Zone kế hoạch · ${pz.name}`}
        onCancel={onClose}
        {...modalProps}
        footer={(
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm }}>
            {admin && (
              <>
                <Button onClick={() => navigate(`${GT_HREF}/${pz.packageId}/cau-hinh/ban-ve/${pz.drawingId}?che-do=ke-hoach`)}>
                  Mở trong trình vẽ
                </Button>
                <Button onClick={() => onSetActual(pz)}>Cập nhật cả zone kế hoạch lên bước này</Button>
                <Button
                  danger
                  onClick={() => {
                    setDeleteError(null)
                    setDeleting(true)
                  }}
                >
                  Xoá
                </Button>
              </>
            )}
            <Button onClick={onClose}>Đóng</Button>
          </div>
        )}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: space.sm }}>
          <Field label="Bước">{row.stepName || MISSING}</Field>
          <Field label="Thời gian">{row.range || MISSING}</Field>
          <Field label="m² kế hoạch">{formatAreaM2(row.planM2)}</Field>
          <Field label="m² đã làm">{formatAreaM2(row.doneM2)}</Field>
          <Field label="Tiến độ">{formatPercent(row.progress)}</Field>
          <Field label="Zone">{row.codes.length === 0 ? MISSING : row.codes.join(', ')}</Field>
        </div>
      </Modal>
      {admin && (
        <ConsequenceModal
          open={deleting}
          tone="danger"
          title={`Xoá zone kế hoạch «${pz.name}»?`}
          consequences={['Tiến độ đã ghi của các zone không đổi', 'Không hoàn tác được']}
          okText="Xoá zone kế hoạch"
          confirmLoading={deleteBusy}
          error={deleteError}
          onOk={() => void confirmDelete()}
          onCancel={() => !deleteBusy && setDeleting(false)}
        />
      )}
    </>
  )
}
