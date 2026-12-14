import { Alert, Button, Form, Input, Modal } from 'antd'
import { useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { space } from '../../../theme'

const PREFIX_REQUIRED = 'Nhập tiền tố'

/**
 * «Đặt mã theo thứ tự» (GT-DRW-2, contract §6.6): the zones in hand -- the
 * selection, or every zone when none is selected -- become «<Tiền tố>1..n» in
 * reading order. `onApply` answers with the refusal (a new code another zone
 * already holds) or null once applied; a refusal keeps the dialog open with
 * what was typed. Mounted anew per opening (the caller's key).
 */
export function RenameCodesModal({ count, busy, onApply, onClose }: {
  /** How many zones get a new code. */
  count: number
  /** A save is in flight: nothing may change the zones until it ends. */
  busy: boolean
  onApply: (prefix: string) => string | null
  onClose: () => void
}) {
  const [prefix, setPrefix] = useState('Z')
  const [tried, setTried] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const prefixError = prefix.trim() === '' ? PREFIX_REQUIRED : null

  const apply = () => {
    setTried(true)
    if (prefixError !== null) return
    const refusal = onApply(prefix.trim())
    if (refusal === null) onClose()
    else setError(refusal)
  }

  return (
    <Modal
      open
      title={`Đặt mã theo thứ tự (${count} zone)`}
      width={440}
      onCancel={onClose}
      {...modalProps}
      footer={[
        <Button key="cancel" onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" disabled={busy} onClick={apply}>Đặt mã</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <Form.Item
          label="Tiền tố"
          required
          {...(tried && prefixError !== null ? { validateStatus: 'error' as const, help: prefixError } : {})}
        >
          <Input
            aria-label="Tiền tố"
            value={prefix}
            maxLength={20}
            onChange={(e) => {
              setPrefix(e.target.value)
              setError(null)
            }}
            onPressEnter={apply}
          />
        </Form.Item>
      </Form>
    </Modal>
  )
}
