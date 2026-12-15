import { Alert, App, Button, Form, Input, InputNumber, Modal, Select } from 'antd'
import { useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps } from '../../../components/searchSelect'
import { viNumberInputProps } from '../../../components/viNumberInput'
import { ACTIVE_LABEL, MATERIAL_GROUP_LABEL } from '../../../domain/goithau/format'
import { GT_MSG } from '../../../domain/goithau/messages'
import { formatGtQty } from '../../../domain/goithau/stock'
import type { GtMaterial, GtMaterialGroup } from '../../../domain/goithau/types'
import { saveMaterial } from '../../../lib/goithauApi/materials'
import { space } from '../../../theme'

const GROUPS: GtMaterialGroup[] = ['paint', 'thinner', 'solvent', 'other']
const GROUP_OPTIONS = GROUPS.map((g) => ({ value: g, label: MATERIAL_GROUP_LABEL[g] }))
const ACTIVE_OPTIONS = [true, false].map((a) => ({ value: String(a), label: ACTIVE_LABEL(a) }))
/** The thinner choice "none"; a select cannot hold null. */
const NO_THINNER = '__none__'
/** numeric(14,3) as gt_save_material checks it. */
const MAX_PLAN = 99_999_999_999.999

const planError = (v: number | null): string | null =>
  v !== null && (!Number.isFinite(v) || v < 0 || v > MAX_PLAN || Number(v.toFixed(3)) !== v) ? GT_MSG.materialPlanInvalid : null

/**
 * «Thêm vật tư» / «Sửa vật tư» (GT-MAT-1): code, name, unit, group, the
 * default thinner of a paint (any other group has none), the plan and
 * whether it is in use. A material the paint systems compute names its plan
 * «PMC chốt» -- the admin's override, blank = the computed figure shown as
 * its placeholder (GT-MAT-5); every other material's is its «Kế hoạch». What
 * the server would refuse on its face is named beside the field once a save
 * was tried; what it does refuse stays at the top, the dialog open.
 */
export function MaterialModal({ open, packageId, material, materials, plan, computed, onClose, onSaved }: {
  open: boolean
  packageId: string
  /** The material edited; null adds one. */
  material: GtMaterial | null
  /** The package's materials: the thinners a paint may name. */
  materials: GtMaterial[]
  /** The admin's figure: the override of a computed material, else its plan. */
  plan: number | null
  /** The computed figure of a material the paint systems compute, else null. */
  computed: number | null
  onClose: () => void
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const [code, setCode] = useState(material?.code ?? '')
  const [name, setName] = useState(material?.name ?? '')
  const [unit, setUnit] = useState(material?.unit ?? '')
  const [grp, setGrp] = useState<GtMaterialGroup>(material?.grp ?? 'paint')
  const [thinnerId, setThinnerId] = useState<string | null>(material?.thinnerId ?? null)
  const [planQty, setPlanQty] = useState<number | null>(plan)
  const [active, setActive] = useState(material?.active ?? true)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  const trimmed = { code: code.trim(), name: name.trim(), unit: unit.trim() }
  const errors = {
    code: trimmed.code.length > 50 ? GT_MSG.materialCodeTooLong : null,
    name: trimmed.name === '' ? GT_MSG.materialNameRequired : trimmed.name.length > 200 ? GT_MSG.materialNameTooLong : null,
    unit: trimmed.unit === '' ? GT_MSG.materialUnitRequired : trimmed.unit.length > 20 ? GT_MSG.materialUnitTooLong : null,
    plan: planError(planQty),
  }
  const shown = (e: string | null) => (e !== null && tried ? { validateStatus: 'error' as const, help: e } : {})
  // A thinner stays offered while it is the one stored, in use or not.
  const thinners = materials.filter((m) => m.grp === 'thinner' && m.id !== material?.id && (m.active || m.id === thinnerId))
  const planLabel = computed === null ? 'Kế hoạch' : 'PMC chốt'

  const save = async () => {
    setTried(true)
    if (Object.values(errors).some((e) => e !== null) || busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      await saveMaterial({
        id: material?.id ?? null,
        packageId,
        code: trimmed.code === '' ? null : trimmed.code,
        name: trimmed.name,
        unit: trimmed.unit,
        grp,
        thinnerId: grp === 'paint' ? thinnerId : null,
        planQty,
        active,
      })
      message.success(material === null ? `Đã thêm vật tư ${trimmed.name}` : `Đã lưu vật tư ${trimmed.name}`)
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
      title={material === null ? 'Thêm vật tư' : 'Sửa vật tư'}
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} onClick={() => void save()}>Lưu</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <Form.Item label="Mã VT" {...shown(errors.code)}>
          <Input aria-label="Mã VT" maxLength={50} value={code} onChange={(e) => setCode(e.target.value)} />
        </Form.Item>
        <Form.Item label="Tên vật tư" required {...shown(errors.name)}>
          <Input aria-label="Tên vật tư" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </Form.Item>
        <Form.Item label="Đơn vị tính" required {...shown(errors.unit)}>
          <Input aria-label="Đơn vị tính" maxLength={20} value={unit} onChange={(e) => setUnit(e.target.value)} />
        </Form.Item>
        <Form.Item label="Nhóm">
          <Select<GtMaterialGroup>
            aria-label="Nhóm"
            {...searchSelectProps}
            value={grp}
            onChange={setGrp}
            options={GROUP_OPTIONS}
            style={{ width: '100%' }}
          />
        </Form.Item>
        {grp === 'paint' && (
          <Form.Item label="Thinner đi kèm">
            <Select<string>
              aria-label="Thinner đi kèm"
              {...searchSelectProps}
              value={thinnerId ?? NO_THINNER}
              onChange={(v) => setThinnerId(v === NO_THINNER ? null : v)}
              options={[
                { value: NO_THINNER, label: 'Không có' },
                ...thinners.map((t) => ({ value: t.id, label: t.name })),
              ]}
              style={{ width: '100%' }}
            />
          </Form.Item>
        )}
        <Form.Item label={planLabel} {...shown(errors.plan)}>
          <InputNumber
            aria-label={planLabel}
            min={0}
            {...viNumberInputProps}
            placeholder={computed === null ? undefined : `Tính theo định mức: ${formatGtQty(computed)}`}
            style={{ width: '100%' }}
            value={planQty}
            onChange={(v) => setPlanQty(v)}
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
      </Form>
    </Modal>
  )
}
