import { Alert, App, Button, Form, Input, Modal, Select } from 'antd'
import { useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps } from '../../../components/searchSelect'
import { CONTRACTOR_STATUS_LABEL } from '../../../domain/goithau/format'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtContractor } from '../../../domain/goithau/types'
import { saveContractor } from '../../../lib/goithauApi/contractors'
import { space } from '../../../theme'

const STATUS_OPTIONS = [true, false].map((active) => ({ value: String(active), label: CONTRACTOR_STATUS_LABEL(active) }))

/**
 * «Thêm nhà thầu» / «Sửa nhà thầu» (GT-ROLE-2, contract §6.4): name, note
 * and whether the company is still worked with. Also opened from the
 * package dialog's contractor list. What the server refuses (a duplicate
 * name) shows at the top; the dialog stays open with what was typed.
 */
export function ContractorModal({ open, initial, onClose, onSaved }: {
  open: boolean
  /** Null: a new contractor. */
  initial: GtContractor | null
  onClose: () => void
  onSaved: (id: string) => void
}) {
  const { message } = App.useApp()
  const [name, setName] = useState(initial?.name ?? '')
  const [note, setNote] = useState(initial?.note ?? '')
  const [active, setActive] = useState(initial?.active ?? true)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  const nameError = name.trim() === '' ? GT_MSG.contractorNameRequired : null

  const save = async () => {
    setTried(true)
    if (nameError !== null || busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      const id = await saveContractor({ id: initial?.id ?? null, name: name.trim(), note: note.trim() || null, active })
      message.success(initial === null ? `Đã thêm nhà thầu ${name.trim()}` : `Đã lưu nhà thầu ${name.trim()}`)
      onSaved(id)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      title={initial === null ? 'Thêm nhà thầu' : 'Sửa nhà thầu'}
      width={520}
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} onClick={() => void save()}>Lưu</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <Form.Item
          label="Tên nhà thầu"
          required
          {...(tried && nameError !== null ? { validateStatus: 'error' as const, help: nameError } : {})}
        >
          <Input aria-label="Tên nhà thầu" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </Form.Item>
        <Form.Item label="Ghi chú">
          <Input.TextArea
            aria-label="Ghi chú"
            value={note}
            autoSize={{ minRows: 2, maxRows: 5 }}
            onChange={(e) => setNote(e.target.value)}
          />
        </Form.Item>
        <Form.Item label="Trạng thái">
          <Select<string>
            aria-label="Trạng thái"
            {...searchSelectProps}
            value={String(active)}
            onChange={(v) => setActive(v === 'true')}
            options={STATUS_OPTIONS}
          />
        </Form.Item>
      </Form>
    </Modal>
  )
}
