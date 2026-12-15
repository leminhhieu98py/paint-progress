import { Alert, App, Button, Form, InputNumber, Modal } from 'antd'
import { useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { viNumberInputProps } from '../../../components/viNumberInput'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtPackage } from '../../../domain/goithau/types'
import { savePackageSettings } from '../../../lib/goithauApi/packages'
import { space } from '../../../theme'

/** Null or outside [min, max]: the server's checks (contract-p23 §2.1), before it is asked. */
const outside = (v: number | null, min: number, max: number) => v === null || !Number.isFinite(v) || v < min || v > max

/**
 * «Thông số gói» (R3-SETTINGS, GT-MP-1, GT-PS-1): the hours of one shift,
 * the materials warning threshold and the package's thinner norm. A figure
 * the server would refuse is named beside its field once a save was tried;
 * a refusal it does give stays at the top of the dialog, which stays open.
 */
export function PackageSettingsModal({ open, pkg, onClose, onSaved }: {
  open: boolean
  pkg: GtPackage
  onClose: () => void
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const [hours, setHours] = useState<number | null>(pkg.hoursPerShift)
  const [warn, setWarn] = useState<number | null>(pkg.warnPct)
  const [norm, setNorm] = useState<number | null>(pkg.thinnerNormPct)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  // The server rounds hours to 2 decimals before its check; the field keeps 2.
  const hoursError = outside(hours, 0, 24) || hours === 0 ? GT_MSG.settingsHours : null
  const warnError = outside(warn, 0, 100) ? GT_MSG.settingsWarn : null
  const normError = outside(norm, 0, 100) ? GT_MSG.thinnerNormInvalid : null
  const shown = (p: string | null) => (p !== null && tried ? { validateStatus: 'error' as const, help: p } : {})

  const save = async () => {
    setTried(true)
    if (hoursError !== null || warnError !== null || normError !== null || busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      await savePackageSettings({
        packageId: pkg.id,
        hoursPerShift: hours as number,
        warnPct: warn as number,
        thinnerNormPct: norm as number,
      })
      message.success('Đã lưu thông số gói')
      onSaved()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  const numberField = (label: string, value: number | null, set: (v: number | null) => void, min: number, max: number,
    fieldError: string | null) => (
    <Form.Item label={label} required {...shown(fieldError)}>
      <InputNumber
        aria-label={label}
        min={min}
        max={max}
        precision={2}
        {...viNumberInputProps}
        style={{ width: '100%' }}
        value={value}
        onChange={(v) => set(v)}
      />
    </Form.Item>
  )

  return (
    <Modal
      open={open}
      title="Thông số gói"
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} onClick={() => void save()}>Lưu</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        {numberField('Số giờ mỗi ca', hours, setHours, 0.25, 24, hoursError)}
        {numberField('Ngưỡng cảnh báo vượt / dưới định mức (%)', warn, setWarn, 0, 100, warnError)}
        {numberField('Định mức thinner so với sơn (%)', norm, setNorm, 0, 100, normError)}
      </Form>
    </Modal>
  )
}
