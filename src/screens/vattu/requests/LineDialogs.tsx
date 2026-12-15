import { Alert, App, Button, DatePicker, Form, Input, Modal } from 'antd'
import dayjs from 'dayjs'
import { useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import type { Request } from '../../../domain/vattu/types'
import { updateRequest, updateRequestLines, type RequestLinePatch } from '../../../lib/vattuApi'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { noteOrNull } from '../inbound/receiveForm'
import type { LineRow } from './requestRows'

const COUNT = new Intl.NumberFormat('vi-VN')

/**
 * A dialog's save: one at a time (a double click writes once), the
 * server's refusal kept in the dialog as it is said.
 */
function useSave(onDone: () => Promise<void>) {
  const { message } = App.useApp()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const running = useRef(false)
  const save = async (write: () => Promise<string>) => {
    if (running.current) return
    running.current = true
    setSaving(true)
    setError(null)
    try {
      message.success(await write())
      await onDone()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      running.current = false
      setSaving(false)
    }
  }
  return { saving, error, save }
}

function footer(saving: boolean, onCancel: () => void, onOk: () => void) {
  return [
    <Button key="cancel" disabled={saving} onClick={onCancel}>Huỷ</Button>,
    <Button key="ok" type="primary" loading={saving} onClick={onOk}>Lưu</Button>,
  ]
}

/**
 * A line's own fields (PDX-4): Ngày cần hàng, Số YCXK, Ghi chú, and the
 * approver of its phiếu (C13). Only what changed is written. Mount it with
 * the line as its key, so it opens on the stored values.
 */
export function LineEditDialog({ row, onClose, onSaved }: {
  row: LineRow
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const phone = useFieldPhone()
  const { line, request } = row
  const [needBy, setNeedBy] = useState(line.needBy)
  const [ycxk, setYcxk] = useState(line.ycxkNo ?? '')
  const [note, setNote] = useState(line.note ?? '')
  const [approver, setApprover] = useState(request.approverName ?? '')
  const { saving, error, save } = useSave(async () => {
    onClose()
    await onSaved()
  })

  const submit = () => void save(async () => {
    const patch: RequestLinePatch = {}
    if (needBy !== null && needBy !== line.needBy) patch.needBy = needBy
    if (noteOrNull(ycxk) !== line.ycxkNo) patch.ycxkNo = noteOrNull(ycxk)
    if (noteOrNull(note) !== line.note) patch.note = noteOrNull(note)
    if (Object.keys(patch).length > 0) await updateRequestLines([line.id], patch)
    if (noteOrNull(approver) !== request.approverName) {
      await updateRequest(request.id, { approverName: noteOrNull(approver), note: request.note })
    }
    return 'Đã lưu dòng'
  })

  return (
    <Modal
      open
      title={`Sửa dòng ${row.material?.code ?? line.seq}`}
      onCancel={() => !saving && onClose()}
      width={480}
      {...modalProps}
      footer={footer(saving, onClose, submit)}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.lg }} />}
        <Form.Item label="Ngày cần hàng">
          <DatePicker
            inputReadOnly={phone}
            aria-label="Ngày cần hàng"
            format="DD/MM/YYYY"
            allowClear={false}
            style={{ width: '100%' }}
            value={needBy === null ? null : dayjs(needBy)}
            onChange={(d) => setNeedBy(d === null ? null : d.format('YYYY-MM-DD'))}
          />
        </Form.Item>
        <Form.Item label="Số YCXK">
          <Input aria-label="Số YCXK" value={ycxk} maxLength={100} onChange={(e) => setYcxk(e.target.value)} />
        </Form.Item>
        <Form.Item label="Ghi chú">
          <Input aria-label="Ghi chú" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </Form.Item>
        <Form.Item label="Người duyệt" style={{ marginBottom: 0 }}>
          <Input aria-label="Người duyệt" value={approver} maxLength={200} onChange={(e) => setApprover(e.target.value)} />
        </Form.Item>
      </Form>
    </Modal>
  )
}

/** The approver and note of a phiếu (C13), from its group row. Mounted with the request as its key. */
export function RequestEditDialog({ request, onClose, onSaved }: {
  request: Request
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [approver, setApprover] = useState(request.approverName ?? '')
  const [note, setNote] = useState(request.note ?? '')
  const { saving, error, save } = useSave(async () => {
    onClose()
    await onSaved()
  })
  const submit = () => void save(async () => {
    await updateRequest(request.id, { approverName: noteOrNull(approver), note: noteOrNull(note) })
    return 'Đã lưu phiếu'
  })
  return (
    <Modal
      open
      title={`Sửa phiếu ${request.number}`}
      onCancel={() => !saving && onClose()}
      width={480}
      {...modalProps}
      footer={footer(saving, onClose, submit)}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.lg }} />}
        <Form.Item label="Người duyệt">
          <Input aria-label="Người duyệt" value={approver} maxLength={200} onChange={(e) => setApprover(e.target.value)} />
        </Form.Item>
        <Form.Item label="Ghi chú" style={{ marginBottom: 0 }}>
          <Input aria-label="Ghi chú" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </Form.Item>
      </Form>
    </Modal>
  )
}

/** One YCXK number for every selected line (PDX-4 bulk); empty clears it. */
export function YcxkDialog({ ids, onClose, onSaved }: {
  ids: string[]
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [value, setValue] = useState('')
  const { saving, error, save } = useSave(async () => {
    onClose()
    await onSaved()
  })
  const submit = () => void save(async () => {
    const n = await updateRequestLines(ids, { ycxkNo: noteOrNull(value) })
    return `Đã cập nhật ${COUNT.format(n)} dòng`
  })
  return (
    <Modal
      open
      title={`Nhập số YCXK cho ${COUNT.format(ids.length)} dòng`}
      onCancel={() => !saving && onClose()}
      width={420}
      {...modalProps}
      footer={footer(saving, onClose, submit)}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.lg }} />}
        <Form.Item label="Số YCXK" style={{ marginBottom: 0 }}>
          <Input aria-label="Số YCXK" value={value} maxLength={100} onChange={(e) => setValue(e.target.value)} />
        </Form.Item>
      </Form>
    </Modal>
  )
}
