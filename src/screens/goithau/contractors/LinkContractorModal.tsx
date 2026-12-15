import { Alert, App, Button, Form, Modal, Select } from 'antd'
import { useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps } from '../../../components/searchSelect'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtContractor, GtContractorAccount } from '../../../domain/goithau/types'
import { linkAccount } from '../../../lib/goithauApi/contractors'
import { space } from '../../../theme'

/**
 * «Gắn nhà thầu» (GT-ROLE-2): links an account that has no contractor --
 * one whose link failed on create, or that was unlinked -- to a company.
 */
export function LinkContractorModal({ open, account, contractors, onClose, onSaved }: {
  open: boolean
  account: GtContractorAccount
  contractors: GtContractor[]
  onClose: () => void
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const [contractorId, setContractorId] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  const save = async () => {
    setTried(true)
    if (contractorId === null || busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      await linkAccount(account.userId, contractorId)
      message.success(`Đã gắn ${account.fullName} với nhà thầu ${contractors.find((c) => c.id === contractorId)?.name ?? ''}`)
      onSaved()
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
      title="Gắn nhà thầu"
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
          label={`Nhà thầu của ${account.fullName} (${account.username})`}
          required
          {...(tried && contractorId === null ? { validateStatus: 'error' as const, help: GT_MSG.contractorRequired } : {})}
        >
          <Select<string>
            aria-label="Nhà thầu"
            {...searchSelectProps}
            placeholder="Chọn nhà thầu"
            value={contractorId ?? undefined}
            onChange={setContractorId}
            options={contractors.filter((c) => c.active).map((c) => ({ value: c.id, label: c.name }))}
          />
        </Form.Item>
      </Form>
    </Modal>
  )
}
