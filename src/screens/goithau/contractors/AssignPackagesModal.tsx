import { Alert, App, Button, Form, Modal } from 'antd'
import { useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import type { GtContractorAccount, GtPackage } from '../../../domain/goithau/types'
import { setAccountPackages } from '../../../lib/goithauApi/contractors'
import { space } from '../../../theme'
import { PackageSelect } from '../components/PackageSelect'

/**
 * «Giao gói thầu» (GT-ROLE-2, CR-19): the packages an account may enter,
 * chosen among its own contractor's. Saving replaces the account's set.
 */
export function AssignPackagesModal({ open, account, packages, onClose, onSaved }: {
  open: boolean
  account: GtContractorAccount
  /** Every package; only those of the account's contractor are offered. */
  packages: GtPackage[]
  onClose: () => void
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const [chosen, setChosen] = useState<string[]>(account.packageIds)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  const own = packages.filter((p) => p.contractorId === account.contractorId)

  const save = async () => {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      await setAccountPackages(account.userId, chosen)
      message.success(`Đã giao gói thầu cho ${account.fullName}`)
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
      title="Giao gói thầu"
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} onClick={() => void save()}>Lưu</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <Form.Item label={`Gói thầu của ${account.fullName} (${account.username})`}>
          <PackageSelect
            multiple
            packages={own}
            value={chosen}
            onChange={(v) => setChosen(Array.isArray(v) ? v : [])}
            ariaLabel="Gói thầu"
            placeholder="Chọn gói thầu"
          />
        </Form.Item>
      </Form>
    </Modal>
  )
}
