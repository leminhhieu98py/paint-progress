import { Alert, App, Button, Form, Modal } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import type { GtPackage } from '../../../domain/goithau/types'
import { copyConfig, listPackages } from '../../../lib/goithauApi/packages'
import { palette, space, type } from '../../../theme'
import { PackageSelect } from '../components/PackageSelect'

const CONSEQUENCES = [
  'Sao chép hạng mục, tỉ trọng, loại, diện tích hạng mục theo % và các bước',
  'Sao chép vai trò nhân lực, số giờ mỗi ca, ngưỡng cảnh báo và định mức thinner',
  'Sao chép danh sách vật tư (không gồm kế hoạch) và hệ sơn',
  'Không sao chép bản vẽ, zone, kế hoạch và số liệu',
]

/**
 * «Sao chép cấu hình từ gói khác» (GT-PKG-3, extended in 4.1.0): another
 * package's items and steps, manpower roles and settings, materials (without
 * their plans) and paint systems into this one, which has no items yet. What
 * is and is not copied is listed before the admin confirms; the server's
 * refusal shows in the dialog, which stays open.
 */
export function CopyConfigModal({ open, target, onClose, onCopied }: {
  open: boolean
  target: GtPackage
  onClose: () => void
  onCopied: (count: number) => void
}) {
  const { message } = App.useApp()
  const [packages, setPackages] = useState<GtPackage[]>([])
  const [source, setSource] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  useEffect(() => {
    let live = true
    listPackages().then(
      (rows) => { if (live) setPackages(rows) },
      (e: unknown) => { if (live) setError((e as Error).message) },
    )
    return () => {
      live = false
    }
  }, [])

  const copy = async () => {
    if (source === null || busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      const count = await copyConfig(target.id, source)
      message.success(`Đã sao chép ${count} hạng mục`)
      onCopied(count)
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
      title="Sao chép cấu hình từ gói khác"
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} disabled={source === null} onClick={() => void copy()}>
          Sao chép
        </Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <Form.Item label="Gói nguồn">
          <PackageSelect
            packages={packages}
            excludeId={target.id}
            value={source}
            onChange={(v) => setSource(typeof v === 'string' ? v : null)}
            ariaLabel="Gói nguồn"
            placeholder="Chọn gói thầu"
          />
        </Form.Item>
        <ul
          style={{
            margin: 0,
            padding: `${space.md}px ${space.lg}px ${space.md}px ${space.xxl}px`,
            background: palette.bgSubtle,
            borderRadius: 8,
            ...type.body,
          }}
        >
          {CONSEQUENCES.map((c) => <li key={c}>{c}</li>)}
        </ul>
      </Form>
    </Modal>
  )
}
