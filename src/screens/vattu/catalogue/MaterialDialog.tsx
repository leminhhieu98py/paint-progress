import { CameraOutlined } from '@ant-design/icons'
import { Alert, App, Button, Form, Input, InputNumber, Modal, Select, Switch, Upload } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps } from '../../../components/searchSelect'
import { viIntegerInputProps } from '../../../components/viNumberInput'
import { GROUP_LABEL } from '../../../domain/vattu/format'
import { codeKey } from '../../../domain/vattu/text'
import { MATERIAL_GROUPS, type Material, type MaterialGroup } from '../../../domain/vattu/types'
import { materialImagePath, saveMaterial, setMaterialImages, uploadVattuFile } from '../../../lib/vattuApi'
import { space } from '../../../theme'
import { MaterialImage } from '../components/MaterialImage'
import { VtQtyInput } from '../components/VtQtyInput'

interface Values {
  code: string
  name: string
  grp: MaterialGroup | null
  unit: string
  spec: string
  unitPrice: number | null
  warnThreshold: number | null
  batchTracked: boolean
}

const BLANK: Values = { code: '', name: '', grp: null, unit: '', spec: '', unitPrice: null, warnThreshold: null, batchTracked: false }

function valuesOf(m: Material | null): Values {
  if (m === null) return BLANK
  return {
    code: m.code, name: m.name, grp: m.grp, unit: m.unit, spec: m.spec ?? '', unitPrice: m.unitPrice,
    warnThreshold: m.warnThreshold, batchTracked: m.batchTracked,
  }
}

/** VTTH Sơn is tracked by batch unless the admin says otherwise (CAT-2). */
const batchDefault = (grp: MaterialGroup | null) => grp === 'VTTH_SON'

/**
 * The admin's create/edit dialog of a material (CAT-2, B25): code unique
 * (trimmed, case-insensitive), unit trimmed, Quản lý theo Batch defaulting
 * per group. A material that is already in use keeps its code, group, unit
 * and batch flag. One image per material: picked or taken with the camera,
 * resized in the browser and stored under the material's id after the save.
 */
export function MaterialDialog({ open, material, materials, onClose, onSaved }: {
  open: boolean
  /** Null: a new material. */
  material: Material | null
  materials: readonly Material[]
  onClose: () => void
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const [values, setValues] = useState<Values>(() => valuesOf(material))
  const [batchTouched, setBatchTouched] = useState(false)
  const [image, setImage] = useState<{ blob: Blob; url: string } | null>(null)
  const [imageError, setImageError] = useState<string | null>(null)
  const [resizing, setResizing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const busy = useRef(false)
  const locked = material !== null && material.inUse

  // The object URL of a picked image lives until it is replaced or the dialog unmounts.
  useEffect(() => () => {
    if (image) URL.revokeObjectURL(image.url)
  }, [image])

  const set = (patch: Partial<Values>) => setValues((v) => ({ ...v, ...patch }))

  const code = values.code.trim()
  const duplicate = code !== '' && materials.some((m) => m.id !== material?.id && codeKey(m.code) === codeKey(code))
  const missing = {
    code: code === '' ? 'Cần nhập mã vật tư' : duplicate ? `Mã vật tư đã tồn tại: ${code}` : null,
    name: values.name.trim() === '' ? 'Cần nhập tên vật tư' : null,
    grp: values.grp === null ? 'Cần chọn phân loại' : null,
    unit: values.unit.trim() === '' ? 'Cần nhập đơn vị' : null,
  }
  const invalid = Object.values(missing).some((m) => m !== null)
  const fieldError = (key: keyof typeof missing) => {
    const m = missing[key]
    // A duplicate code is said at once; a blank only after a save was tried.
    return m !== null && (tried || (key === 'code' && duplicate))
      ? { validateStatus: 'error' as const, help: m }
      : {}
  }

  const pick = async (file: File) => {
    setResizing(true)
    setImageError(null)
    try {
      const { resizeToJpeg } = await import('../../../lib/vattu/image')
      const blob = await resizeToJpeg(file)
      setImage({ blob, url: URL.createObjectURL(blob) })
    } catch (e) {
      setImageError((e as Error).message)
    } finally {
      setResizing(false)
    }
  }

  const save = async () => {
    setTried(true)
    if (invalid || values.grp === null || busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      const id = await saveMaterial({
        ...(material ? { id: material.id } : {}),
        code,
        name: values.name.trim(),
        grp: values.grp,
        unit: values.unit.trim(),
        spec: values.spec.trim() === '' ? null : values.spec.trim(),
        unitPrice: values.unitPrice,
        warnThreshold: values.warnThreshold,
        batchTracked: values.batchTracked,
        active: material?.active ?? true,
      })
      if (image) {
        try {
          const path = materialImagePath(id)
          await uploadVattuFile(path, image.blob, 'image/jpeg')
          await setMaterialImages([{ materialId: id, path }])
        } catch (e) {
          message.warning(`Đã lưu vật tư ${code}, chưa lưu được ảnh: ${(e as Error).message}`)
          onSaved()
          return
        }
      }
      message.success(material ? `Đã lưu vật tư ${code}` : `Đã thêm vật tư ${code}`)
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
      title={material ? `Sửa vật tư ${material.code}` : 'Thêm vật tư'}
      width={640}
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} disabled={resizing} onClick={() => void save()}>
          {material ? 'Lưu' : 'Thêm vật tư'}
        </Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', columnGap: space.lg }}>
          <Form.Item label="Mã VTTB" required {...fieldError('code')}>
            <Input aria-label="Mã VTTB" value={values.code} disabled={locked} onChange={(e) => set({ code: e.target.value })} />
          </Form.Item>
          <Form.Item label="Phân loại" required {...fieldError('grp')}>
            <Select<MaterialGroup>
              aria-label="Phân loại"
              {...searchSelectProps}
              value={values.grp ?? undefined}
              disabled={locked}
              placeholder="Chọn phân loại"
              options={MATERIAL_GROUPS.map((g) => ({ value: g, label: GROUP_LABEL[g] }))}
              onChange={(grp) => set({ grp, ...(material === null && !batchTouched ? { batchTracked: batchDefault(grp) } : {}) })}
            />
          </Form.Item>
          <Form.Item label="Tên TTTB" required {...fieldError('name')} style={{ gridColumn: '1 / -1' }}>
            <Input aria-label="Tên TTTB" value={values.name} onChange={(e) => set({ name: e.target.value })} />
          </Form.Item>
          <Form.Item label="Đơn vị" required {...fieldError('unit')}>
            <Input aria-label="Đơn vị" value={values.unit} disabled={locked} onChange={(e) => set({ unit: e.target.value })} />
          </Form.Item>
          <Form.Item label="Quy cách">
            <Input aria-label="Quy cách" value={values.spec} onChange={(e) => set({ spec: e.target.value })} />
          </Form.Item>
          <Form.Item label="Đơn giá">
            <InputNumber<number>
              aria-label="Đơn giá"
              {...viIntegerInputProps}
              min={0}
              style={{ width: '100%' }}
              value={values.unitPrice}
              onChange={(unitPrice) => set({ unitPrice })}
            />
          </Form.Item>
          <Form.Item label="Ngưỡng cảnh báo">
            <VtQtyInput ariaLabel="Ngưỡng cảnh báo" value={values.warnThreshold} onChange={(warnThreshold) => set({ warnThreshold })} />
          </Form.Item>
          <Form.Item label="Quản lý theo Batch">
            <Switch
              aria-label="Quản lý theo Batch"
              checked={values.batchTracked}
              disabled={locked}
              onChange={(batchTracked) => {
                setBatchTouched(true)
                set({ batchTracked })
              }}
            />
          </Form.Item>
          <Form.Item label="Hình ảnh vật tư" help={imageError ?? undefined} validateStatus={imageError ? 'error' : undefined}>
            <div style={{ display: 'flex', alignItems: 'center', gap: space.md }}>
              {image
                ? <img src={image.url} alt="Ảnh mới" width={64} height={64} style={{ objectFit: 'cover', borderRadius: 8 }} />
                : <MaterialImage path={material?.imagePath ?? null} version={material?.updatedAt} size={64} alt="Ảnh hiện tại" />}
              <Upload
                accept="image/*"
                capture="environment"
                showUploadList={false}
                maxCount={1}
                disabled={saving}
                beforeUpload={(file) => {
                  void pick(file)
                  // Nothing is uploaded until the material is saved.
                  return false
                }}
              >
                <Button icon={<CameraOutlined aria-hidden />} loading={resizing}>
                  {material?.imagePath || image ? 'Đổi ảnh' : 'Chọn hoặc chụp ảnh'}
                </Button>
              </Upload>
            </div>
          </Form.Item>
        </div>
      </Form>
    </Modal>
  )
}
