import { Alert, Button, Form, Input, InputNumber, Modal, Select, Space, Switch } from 'antd'
import { useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { viAreaInputProps } from '../../../components/viNumberInput'
import { LAYOUT_MSG, fillMsg, sharesCeiling } from '../../../domain/layouts'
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
  /** The GS's bays share the ceiling by drawn area; only with `gsEdit`. */
  gsAreaSplit: boolean
}

/** The largest quantity a layout column holds (numeric(14,3), contract §3.4). */
const MAX_QTY = 999999999.999

/** The ceiling asked for by the name it has while the bays share it. */
const TOTAL_REQUIRED = 'Nhập tổng khối lượng để chia theo diện tích vẽ'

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
  if (v.gsEdit && v.gsCeilingQty === null) return v.gsAreaSplit ? TOTAL_REQUIRED : LAYOUT_MSG.ceilingRequired
  if (v.gsCeilingQty !== null && (!qtyValid(v.gsCeilingQty) || v.gsCeilingQty <= 0)) return LAYOUT_MSG.qtyInvalid
  return null
}

/**
 * «Thêm bản vẽ» / «Sửa bản vẽ» (contract §5.3): name, total, how the total is
 * split over the bays, and whether the GS draws the bays (with the ceiling
 * that then caps them). A layout the GS draws has every bay typed, or shares
 * the ceiling by drawn area (R9B-SHAPE); the ceiling is then its total.
 * Adding shows each work's new weights («% sàn sẽ thay đổi») before the call;
 * a changed total or split says the bays are shared out again. Mounted only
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
    gsAreaSplit: layout !== null && sharesCeiling(layout),
  }))
  const [refusal, setRefusal] = useState<string | null>(null)
  const set = (patch: Partial<LayoutFormValues>) => setValues((v) => ({ ...v, ...patch }))
  /** The bays share the ceiling; `wasSplit`: they did before this dialog. */
  const split = values.gsEdit && values.gsAreaSplit
  const wasSplit = layout !== null && sharesCeiling(layout)
  /** The GS draws the bays, or did: no admin total (R8-RUL-2). */
  const typedByGs = values.gsEdit || (layout?.gsEdit ?? false)
  /** «Nhập tay»: the total is the sum of the bays, kept by the server. */
  const totalFromBays = values.qtyMode === 'manual'
  /** Shared by area over quantities that were all typed: the server frees every bay (0066 `update_deck_layout`). */
  const freesTyped = layout !== null && split && !wasSplit && (layout.gsEdit || layout.qtyMode === 'manual')
  const resplits = layout !== null && (split
    ? !freesTyped && (!wasSplit || values.gsCeilingQty !== layout.gsCeilingQty)
    : !typedByGs && (values.qtyMode !== layout.qtyMode || (!totalFromBays && values.totalQty !== layout.totalQty)))
  /** The split the bays follow once saved, as the select names it. */
  const shownMode: LayoutQtyMode = !typedByGs ? values.qtyMode : (values.gsEdit ? values.gsAreaSplit : wasSplit) ? 'area' : 'manual'
  const modes: LayoutQtyMode[] = values.gsEdit ? ['area', 'manual'] : ['area', 'even', 'manual']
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
        gsAreaSplit: split,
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
        {/* While the bays share the ceiling, the ceiling is the total (below, under this name). */}
        {!split && (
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
        )}
        <Form.Item label="Cách chia khối lượng">
          <Select
            aria-label="Cách chia khối lượng"
            {...searchSelectProps}
            {...fullOptions}
            disabled={typedByGs && !values.gsEdit}
            value={shownMode}
            onChange={(mode: LayoutQtyMode) => set(values.gsEdit ? { gsAreaSplit: mode === 'area' } : { qtyMode: mode })}
            options={modes.map((m) => ({ value: m, label: QTY_MODE_LABEL[m] }))}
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
          <Form.Item label={split ? 'Tổng khối lượng' : 'Khối lượng trần'} htmlFor="layout-ceiling" required>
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
        {split && (
          <Alert type="warning" showIcon message="Mỗi lần thêm ô, khối lượng và % các ô đã vẽ thay đổi cho tới khi vẽ xong" />
        )}
        {freesTyped && (
          <Alert type="warning" showIcon message="Khối lượng đã nhập tay của các ô sẽ được chia lại theo diện tích" />
        )}
        {resplits && <Alert type="warning" showIcon message="Khối lượng các ô được chia lại theo tổng và cách chia mới" />}
        {/* A new «Nhập tay» layout has no bays yet, so q = 0 and its default weight is 0 % (R8-RUL-4). */}
        {layout === null && totalFromBays && !typedByGs && (
          <Alert type="info" showIcon message="Tỷ trọng mặc định 0 % cho tới khi có khối lượng ô — chỉnh ở Tỷ trọng bản vẽ" />
        )}
        {gsTurnedOff && (
          <Alert
            type="info"
            showIcon
            message={wasSplit
              ? 'Bản vẽ chuyển sang Theo diện tích vẽ, tổng khối lượng giữ nguyên'
              : 'Bản vẽ chuyển sang Nhập tay, tổng khối lượng = Σ khối lượng các ô'}
          />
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
