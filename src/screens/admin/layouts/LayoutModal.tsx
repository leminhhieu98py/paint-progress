import { Alert, Button, Form, Input, InputNumber, Modal, Select, Space, Switch } from 'antd'
import { useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { viAreaInputProps } from '../../../components/viNumberInput'
import { LAYOUT_MSG, fillMsg } from '../../../domain/layouts'
import type { DeckLayout, LayoutQtyMode } from '../../../domain/types'
import { type } from '../../../theme'
import { LayoutWeightPreview } from './LayoutWeightPreview'
import { QTY_MODE_LABEL } from './layoutCopy'
import type { WorkWeightPreview } from './weightPreview'

/** What «Thêm bản vẽ» / «Sửa bản vẽ» hands back. */
export interface LayoutFormValues {
  name: string
  totalQty: number
  qtyMode: LayoutQtyMode
  gsEdit: boolean
  gsCeilingQty: number | null
}

/** The largest quantity a layout column holds (numeric(14,3), contract §3.4). */
const MAX_QTY = 999999999.999

const qtyValid = (x: number): boolean => x >= 0 && x <= MAX_QTY && Math.round(x * 1000) === x * 1000

/**
 * The client pre-checks of `create_deck_layout` / `update_deck_layout`, in
 * the server's own words (contract §3.4), or null.
 */
function refusalOf(v: LayoutFormValues, otherNames: readonly string[]): string | null {
  const name = v.name.trim()
  if (name === '') return LAYOUT_MSG.nameRequired
  if (name.length > 100) return LAYOUT_MSG.nameTooLong
  if (otherNames.some((n) => n.trim().toLowerCase() === name.toLowerCase())) return fillMsg(LAYOUT_MSG.nameDuplicate, name)
  if (!qtyValid(v.totalQty)) return LAYOUT_MSG.qtyInvalid
  if (v.gsEdit && v.gsCeilingQty === null) return LAYOUT_MSG.ceilingRequired
  if (v.gsCeilingQty !== null && (!qtyValid(v.gsCeilingQty) || v.gsCeilingQty <= 0)) return LAYOUT_MSG.qtyInvalid
  return null
}

/**
 * «Thêm bản vẽ» / «Sửa bản vẽ» (contract §5.3): name, total, how the total is
 * split over the bays, and whether the GS draws the bays (with the ceiling
 * that then caps them). A layout the GS draws has every bay typed, so its
 * total and split are not the admin's to set here. Adding shows each work's
 * new weights («% sàn sẽ thay đổi») before the call; changing an admin
 * layout's total or split says its bays are shared out again. Mounted only
 * while open, so every opening starts from the layout as stored.
 */
export function LayoutModal({
  layout,
  otherNames,
  preview,
  busy,
  error,
  onCancel,
  onSubmit,
}: {
  /** The layout being edited, or null to add one. */
  layout: DeckLayout | null
  /** The names of the deck's other layouts (a name is unique per deck, case-insensitive). */
  otherNames: readonly string[]
  /** Each work's weights after the add, for the values on screen (add only). */
  preview?: (values: LayoutFormValues) => WorkWeightPreview[]
  busy: boolean
  /** A refusal from the call, said inside the dialog. */
  error: string | null
  onCancel: () => void
  onSubmit: (values: LayoutFormValues) => void
}) {
  const fullOptions = useFullOptionsProps()
  const [values, setValues] = useState<LayoutFormValues>(() => ({
    name: layout?.name ?? '',
    totalQty: layout?.totalQty ?? 0,
    qtyMode: layout?.qtyMode ?? 'area',
    gsEdit: layout?.gsEdit ?? false,
    gsCeilingQty: layout?.gsCeilingQty ?? null,
  }))
  const [refusal, setRefusal] = useState<string | null>(null)
  const set = (patch: Partial<LayoutFormValues>) => setValues((v) => ({ ...v, ...patch }))
  /** The GS types every bay: no admin total, no split (R8-RUL-2). */
  const typedByGs = values.gsEdit || (layout?.gsEdit ?? false)
  /** «Nhập tay»: the total is the sum of the bays, kept by the server. */
  const totalFromBays = values.qtyMode === 'manual'
  const resplits = layout !== null && !typedByGs
    && (values.qtyMode !== layout.qtyMode || (!totalFromBays && values.totalQty !== layout.totalQty))
  /** Turning GS drawing off (R8-RUL-2): every bay stays, typed, and the total becomes their sum. */
  const gsTurnedOff = layout !== null && layout.gsEdit && !values.gsEdit
  const submit = () => {
    const refused = refusalOf(values, otherNames)
    setRefusal(refused)
    if (!refused) {
      onSubmit({
        ...values,
        name: values.name.trim(),
        totalQty: totalFromBays ? (layout?.totalQty ?? 0) : values.totalQty,
        gsCeilingQty: values.gsEdit ? values.gsCeilingQty : (layout?.gsCeilingQty ?? null),
      })
    }
  }
  const shown = refusal ?? error

  return (
    <Modal
      open
      title={layout ? 'Sửa bản vẽ' : 'Thêm bản vẽ'}
      onCancel={onCancel}
      {...modalProps}
      footer={[
        <Button key="cancel" onClick={onCancel}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={busy} onClick={submit}>{layout ? 'Lưu' : 'Thêm bản vẽ'}</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        <Form.Item label="Tên bản vẽ" htmlFor="layout-name" required>
          <Input id="layout-name" value={values.name} maxLength={100} onChange={(e) => set({ name: e.target.value })} />
        </Form.Item>
        <Form.Item
          label="Tổng khối lượng"
          htmlFor="layout-total"
          extra={totalFromBays && !typedByGs ? '= Σ khối lượng ô' : undefined}
        >
          <InputNumber
            id="layout-total"
            style={{ width: '100%' }}
            min={0}
            disabled={typedByGs || totalFromBays}
            value={totalFromBays ? (layout?.totalQty ?? 0) : values.totalQty}
            {...viAreaInputProps}
            onChange={(n) => set({ totalQty: typeof n === 'number' ? n : 0 })}
          />
        </Form.Item>
        <Form.Item label="Cách chia khối lượng">
          <Select
            aria-label="Cách chia khối lượng"
            {...searchSelectProps}
            {...fullOptions}
            disabled={typedByGs}
            value={values.qtyMode}
            onChange={(mode: LayoutQtyMode) => set({ qtyMode: mode })}
            options={(Object.keys(QTY_MODE_LABEL) as LayoutQtyMode[]).map((m) => ({ value: m, label: QTY_MODE_LABEL[m] }))}
          />
        </Form.Item>
        <Form.Item>
          <Space>
            <Switch
              aria-label="Cho Giám sát tự vẽ ô"
              checked={values.gsEdit}
              onChange={(on) => set({ gsEdit: on })}
            />
            <span style={type.body}>Cho Giám sát tự vẽ ô</span>
          </Space>
        </Form.Item>
        {values.gsEdit && (
          <Form.Item label="Khối lượng trần" htmlFor="layout-ceiling" required>
            <InputNumber
              id="layout-ceiling"
              style={{ width: '100%' }}
              min={0}
              value={values.gsCeilingQty}
              {...viAreaInputProps}
              onChange={(n) => set({ gsCeilingQty: typeof n === 'number' ? n : null })}
            />
          </Form.Item>
        )}
      </Form>
      <Space direction="vertical" style={{ width: '100%' }}>
        {resplits && <Alert type="warning" showIcon message="Khối lượng các ô được chia lại theo tổng và cách chia mới" />}
        {/* A new «Nhập tay» layout has no bays yet, so q = 0 and its default weight is 0 % (R8-RUL-4). */}
        {layout === null && totalFromBays && !typedByGs && (
          <Alert type="info" showIcon message="Tỷ trọng mặc định 0 % cho tới khi có khối lượng ô — chỉnh ở Tỷ trọng bản vẽ" />
        )}
        {gsTurnedOff && (
          <Alert type="info" showIcon message="Bản vẽ chuyển sang Nhập tay, tổng khối lượng = Σ khối lượng các ô" />
        )}
        {preview && (
          <LayoutWeightPreview
            preview={preview({ ...values, name: values.name.trim() || 'Bản vẽ mới' })}
          />
        )}
        {shown && <Alert type="error" showIcon message={shown} />}
      </Space>
    </Modal>
  )
}
