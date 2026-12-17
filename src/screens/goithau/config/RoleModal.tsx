import { Alert, App, Button, Form, Input, Modal, Select } from 'antd'
import { useRef, useState } from 'react'
import { ColorField } from '../../../components/ColorField'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps } from '../../../components/searchSelect'
import { roleColorOf, roleDefaultColor } from '../../../domain/goithau/colors'
import { ACTIVE_LABEL, ROLE_KIND_LABEL } from '../../../domain/goithau/format'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtRole, GtRoleKind } from '../../../domain/goithau/types'
import { saveRole } from '../../../lib/goithauApi/roles'
import { space } from '../../../theme'

const KIND_OPTIONS = (['direct', 'indirect'] as const).map((k) => ({ value: k, label: ROLE_KIND_LABEL[k] }))
const ACTIVE_OPTIONS = [true, false].map((a) => ({ value: String(a), label: ACTIVE_LABEL(a) }))

/**
 * «Thêm vai trò» / «Sửa vai trò» (GT-MP-1, R8-MP-4): name, kind, whether it
 * is in use and its chart colour. A new role is direct and in use, coloured
 * as the palette colours its place in the list; an edited one shows its
 * stored colour. A new role whose colour was not changed saves none (null):
 * the server colours it by the seq it really assigns. A missing name is
 * named beside the field once a save was tried; what the server refuses (a
 * duplicate name, a kind change of a role with headcounts) stays at the top,
 * the dialog open.
 */
export function RoleModal({ open, packageId, role, nextSeq, onClose, onSaved }: {
  open: boolean
  packageId: string
  /** The role edited; null adds one. */
  role: GtRole | null
  /** The place a new role takes (the server's max seq + 1): its default colour. */
  nextSeq: number
  onClose: () => void
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const [name, setName] = useState(role?.name ?? '')
  const [kind, setKind] = useState<GtRoleKind>(role?.kind ?? 'direct')
  const [active, setActive] = useState(role?.active ?? true)
  // The last complete colour; `hex` is the field's text while it is not yet one (dropped on blur).
  const [color, setColor] = useState(() => (role === null ? roleDefaultColor(nextSeq) : roleColorOf(role)).toLowerCase())
  const [hex, setHex] = useState<string | undefined>(undefined)
  const [colorTouched, setColorTouched] = useState(false)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  const trimmed = name.trim()
  const nameError = trimmed === '' ? GT_MSG.roleNameRequired : trimmed.length > 100 ? GT_MSG.roleNameTooLong : null

  const save = async () => {
    setTried(true)
    if (nameError !== null || busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      await saveRole({
        id: role?.id ?? null, packageId, name: trimmed, kind, active, color: role === null && !colorTouched ? null : color,
      })
      message.success(role === null ? `Đã thêm vai trò ${trimmed}` : `Đã lưu vai trò ${trimmed}`)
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
      title={role === null ? 'Thêm vai trò' : 'Sửa vai trò'}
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
          label="Tên vai trò"
          required
          {...(nameError !== null && tried ? { validateStatus: 'error' as const, help: nameError } : {})}
        >
          <Input aria-label="Tên vai trò" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        </Form.Item>
        <Form.Item label="Loại">
          <Select<GtRoleKind>
            aria-label="Loại"
            {...searchSelectProps}
            value={kind}
            onChange={setKind}
            options={KIND_OPTIONS}
            style={{ width: '100%' }}
          />
        </Form.Item>
        <Form.Item label="Trạng thái">
          <Select<string>
            aria-label="Trạng thái"
            {...searchSelectProps}
            value={String(active)}
            onChange={(v) => setActive(v === 'true')}
            options={ACTIVE_OPTIONS}
            style={{ width: '100%' }}
          />
        </Form.Item>
        <Form.Item label="Màu">
          <ColorField
            label="Màu"
            value={color}
            hex={hex}
            onColor={(c) => {
              setColor(c)
              setColorTouched(true)
            }}
            onHex={setHex}
            onHexBlur={() => setHex(undefined)}
          />
        </Form.Item>
      </Form>
    </Modal>
  )
}
