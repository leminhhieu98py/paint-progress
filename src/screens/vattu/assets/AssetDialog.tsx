import { Alert, App, Button, Form, Input, Modal } from 'antd'
import { useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { codeKey } from '../../../domain/vattu/text'
import type { Asset, Location, Material, Warehouse } from '../../../domain/vattu/types'
import { saveAsset } from '../../../lib/vattuApi'
import { space } from '../../../theme'
import { MaterialSelect } from '../components/MaterialSelect'
import { WarehouseLocationSelect, type WarehouseLocation } from '../components/WarehouseLocationSelect'

interface Values {
  mgmtCode: string
  materialId: string | null
  name: string
  fullName: string
  model: string
  maker: string
  unit: string
  team: string
  dept: string
  remark: string
  place: WarehouseLocation
}

function valuesOf(a: Asset | null): Values {
  return {
    mgmtCode: a?.mgmtCode ?? '',
    materialId: a?.materialId ?? null,
    name: a?.name ?? '',
    fullName: a?.fullName ?? '',
    model: a?.model ?? '',
    maker: a?.maker ?? '',
    unit: a?.unit ?? '',
    team: a?.team ?? '',
    dept: a?.dept ?? '',
    remark: a?.remark ?? '',
    place: { warehouseId: a?.warehouseId ?? null, locationId: a?.locationId ?? null },
  }
}

const textOrNull = (s: string) => (s.trim() === '' ? null : s.trim())

/** The optional texts of the form, by label. */
const TEXTS: Array<{ key: 'fullName' | 'model' | 'maker' | 'unit' | 'team' | 'dept' | 'remark'; label: string }> = [
  { key: 'fullName', label: 'Tên đầy đủ' },
  { key: 'model', label: 'Model' },
  { key: 'maker', label: 'Hãng sản xuất' },
  { key: 'unit', label: 'Đơn vị' },
  { key: 'team', label: 'Tổ sử dụng' },
  { key: 'dept', label: 'Bộ phận' },
  { key: 'remark', label: 'Ghi chú' },
]

/**
 * A writer's create/edit dialog of an asset (AST-1): Mã quản lý unique
 * (case-insensitive), Mã VTTB optional (B8, CCDC/MMTB only) -- picking one
 * fills an empty name and unit from it -- and the descriptive fields. A new
 * asset is registered in stock at the chosen Kho / vị trí; an edit never
 * moves one. The server refuses a Mã VTTB change once the asset was
 * received, issued or returned; its message is shown as said.
 */
export function AssetDialog({ asset, assets, materials, warehouses, locations, onClose, onSaved }: {
  /** Null: a new asset. */
  asset: Asset | null
  assets: readonly Asset[]
  /** The CCDC/MMTB materials. */
  materials: Material[]
  warehouses: Warehouse[]
  locations: Location[]
  onClose: () => void
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const [values, setValues] = useState<Values>(() => valuesOf(asset))
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  const set = (patch: Partial<Values>) => setValues((v) => ({ ...v, ...patch }))

  const code = values.mgmtCode.trim()
  const duplicate = code !== '' && assets.some((a) => a.id !== asset?.id && codeKey(a.mgmtCode) === codeKey(code))
  const missing = {
    code: code === '' ? 'Cần nhập mã quản lý' : duplicate ? `Mã quản lý đã tồn tại: ${code}` : null,
    name: values.name.trim() === '' ? 'Cần nhập tên tài sản' : null,
    place: asset === null && values.place.warehouseId === null ? 'Cần chọn kho' : null,
  }
  const invalid = Object.values(missing).some((x) => x !== null)
  const fieldError = (key: keyof typeof missing) => {
    const text = missing[key]
    // A duplicate code is said at once; a blank only after a save was tried.
    return text !== null && (tried || (key === 'code' && duplicate)) ? { validateStatus: 'error' as const, help: text } : {}
  }

  const save = async () => {
    setTried(true)
    if (invalid || busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      await saveAsset({
        ...(asset ? { id: asset.id } : {}),
        mgmtCode: code,
        materialId: values.materialId,
        name: values.name.trim(),
        fullName: textOrNull(values.fullName),
        model: textOrNull(values.model),
        maker: textOrNull(values.maker),
        unit: textOrNull(values.unit),
        team: textOrNull(values.team),
        dept: textOrNull(values.dept),
        remark: textOrNull(values.remark),
        warehouseId: values.place.warehouseId,
        locationId: values.place.locationId,
      })
      message.success(asset ? `Đã lưu tài sản ${code}` : `Đã thêm tài sản ${code}`)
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
      open
      title={asset ? `Sửa tài sản ${asset.mgmtCode}` : 'Thêm tài sản'}
      width={640}
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} onClick={() => void save()}>{asset ? 'Lưu' : 'Thêm tài sản'}</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', columnGap: space.lg }}>
          <Form.Item label="Mã quản lý" required {...fieldError('code')}>
            <Input aria-label="Mã quản lý" value={values.mgmtCode} onChange={(e) => set({ mgmtCode: e.target.value })} />
          </Form.Item>
          <Form.Item label="Mã VTTB">
            <MaterialSelect
              materials={materials}
              value={values.materialId}
              mode="input"
              ariaLabel="Mã VTTB"
              allowClear
              onChange={(materialId) => {
                const m = materials.find((x) => x.id === materialId)
                set({
                  materialId,
                  ...(m && values.name.trim() === '' ? { name: m.name } : {}),
                  ...(m && values.unit.trim() === '' ? { unit: m.unit } : {}),
                })
              }}
            />
          </Form.Item>
          <Form.Item label="Tên" required {...fieldError('name')} style={{ gridColumn: '1 / -1' }}>
            <Input aria-label="Tên" value={values.name} onChange={(e) => set({ name: e.target.value })} />
          </Form.Item>
          {TEXTS.map(({ key, label }) => (
            <Form.Item key={key} label={label}>
              <Input aria-label={label} value={values[key]} maxLength={500} onChange={(e) => set({ [key]: e.target.value })} />
            </Form.Item>
          ))}
          {asset === null && (
            <Form.Item label="Kho / vị trí" required {...fieldError('place')} style={{ gridColumn: '1 / -1' }}>
              <WarehouseLocationSelect
                warehouses={warehouses}
                locations={locations}
                value={values.place}
                onChange={(place) => set({ place })}
                activeOnly
                required
              />
            </Form.Item>
          )}
        </div>
      </Form>
    </Modal>
  )
}
