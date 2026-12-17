import { Alert, App, DatePicker, Form, Input, InputNumber, Select } from 'antd'
import dayjs from 'dayjs'
import { useMemo, useRef, useState } from 'react'
import { searchSelectProps } from '../../../components/searchSelect'
import { viNumberInputProps } from '../../../components/viNumberInput'
import { entryDateError, gtToday, workDateWindow } from '../../../domain/goithau/dates'
import { COMMON_TARGET_LABEL } from '../../../domain/goithau/format'
import { GT_MSG } from '../../../domain/goithau/messages'
import { availableFor, formatGtQty, issueDraftError, issueStepOptions, type IssueStep } from '../../../domain/goithau/stock'
import { itemLabel, leafNodes, type GtItemNode } from '../../../domain/goithau/tree'
import type { DayKey, GtIssue, GtMaterial, GtPackage, GtPaintSystem, GtStep, GtStockRow } from '../../../domain/goithau/types'
import { saveIssue } from '../../../lib/goithauApi/stock'
import { palette, space, type } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtCan } from '../useGtCan'
import { EntryDialog } from './ReceiptForm'
import { materialOption } from './stockCells'

/** The «Chung cả gói» choice; a select cannot hold null. */
const COMMON = '__common__'

/** A paint named by any paint system of the package (CR3-20). */
const isSystemPaint = (m: GtMaterial | undefined, systems: GtPaintSystem[]): boolean =>
  m !== undefined && m.grp === 'paint' && systems.some((s) => s.paintId === m.id)

/**
 * «Thêm phiếu xuất» / «Sửa dòng phiếu xuất» (GT-STK-2/3/5; a slip's line since R8-VT-4): the day (inside the
 * window for a contractor), the target -- a leaf or «Chung cả gói» --, an
 * active material, then the step as the paint systems resolve it: one step
 * taken and named, several asked for (those only), a system paint without a
 * leaf or on a leaf that does not use it refused at once. The quantity shows
 * what may be issued (the stock, plus the edited issue's own quantity), and
 * an issue above it is refused before calling. An issue of a system paint
 * whose step was removed opens with the step to choose again, prefilled when
 * the paint now serves one step of the leaf (AM3-11). The server's refusals
 * are said as they come, the form open.
 */
export function IssueForm({ open, initial, materials, systems, steps, nodes, stock, pkg, onClose, onSaved }: {
  open: boolean
  /** The issue edited; null adds one. */
  initial: GtIssue | null
  materials: GtMaterial[]
  systems: GtPaintSystem[]
  steps: GtStep[]
  nodes: GtItemNode[]
  stock: GtStockRow[]
  pkg: GtPackage
  onClose: () => void
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const { isAdmin } = useGtCan(pkg)
  const phone = useFieldPhone()
  const [today] = useState(gtToday)
  const [day, setDay] = useState<DayKey | null>(initial?.workDate ?? today)
  const [itemId, setItemId] = useState<string | null>(initial?.itemId ?? null)
  const [materialId, setMaterialId] = useState<string | null>(initial?.materialId ?? null)
  const [picked, setPicked] = useState<string | null>(initial?.stepId ?? null)
  const [qty, setQty] = useState<number | null>(initial?.qty ?? null)
  const [note, setNote] = useState(initial?.note ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  // AM3-11: a system paint's issue that lost its step chooses it in a select, even when one step is left.
  const [stepLost] = useState(
    () => initial !== null && initial.stepId === null && isSystemPaint(materials.find((m) => m.id === initial.materialId), systems),
  )

  const leaves = useMemo(() => leafNodes(nodes), [nodes])
  if (!open) return null
  const allowed = workDateWindow({
    isAdmin, today, startDate: pkg.startDate, editWindowDays: pkg.editWindowDays, latest: null,
  })
  const material = materials.find((m) => m.id === materialId) ?? null
  const offered = materials.filter((m) => m.active || m.id === initial?.materialId)
  const resolution: IssueStep = material === null ? { kind: 'none' } : issueStepOptions(itemId, material, systems, steps)
  const stepId = resolution.kind === 'auto'
    ? resolution.stepId
    : resolution.kind === 'ask' && picked !== null && resolution.stepIds.includes(picked) ? picked : null
  const stepName = (id: string) => steps.find((s) => s.id === id)?.name ?? id
  const refusal = resolution.kind === 'needLeaf'
    ? GT_MSG.issueNeedsLeaf
    : resolution.kind === 'refused' ? GT_MSG.issuePaintNotInSystem : null
  const available = material === null
    ? 0
    : availableFor(stock.find((s) => s.materialId === material.id), initial, material.id)
  const choices = resolution.kind === 'ask' ? resolution.stepIds : resolution.kind === 'auto' && stepLost ? [resolution.stepId] : null

  const save = async () => {
    if (busy.current) return
    const draft = entryDateError({
      isAdmin, today, startDate: pkg.startDate, editWindowDays: pkg.editWindowDays, day,
    }) ?? issueDraftError({ itemId, stepId, material, qty, available, resolution, note: note.trim() })
    // A refused paint is already said beside the step; it is not said twice.
    setError(draft === refusal ? null : draft)
    if (draft !== null || material === null || qty === null || day === null) return
    busy.current = true
    setSaving(true)
    try {
      await saveIssue({
        id: initial?.id ?? null, packageId: pkg.id, workDate: day, itemId, stepId, materialId: material.id, qty,
        note: note.trim(),
      })
      message.success('Đã lưu phiếu xuất')
      onSaved()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return (
    <EntryDialog
      title={initial === null ? 'Thêm phiếu xuất' : 'Sửa dòng phiếu xuất'}
      saving={saving}
      onCancel={onClose}
      onSave={() => void save()}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <Form.Item label="Ngày xuất" required>
          <DatePicker
            aria-label="Ngày xuất"
            format="DD/MM/YYYY"
            allowClear={false}
            inputReadOnly={phone}
            value={day === null ? null : dayjs(day)}
            disabledDate={(x) => {
              const k = x.format('YYYY-MM-DD')
              return k < allowed.min || k > allowed.max
            }}
            onChange={(x) => setDay(x ? x.format('YYYY-MM-DD') : null)}
            style={{ width: '100%' }}
          />
        </Form.Item>
        <Form.Item label="Hạng mục" required>
          <Select<string>
            aria-label="Hạng mục"
            {...searchSelectProps}
            value={itemId ?? COMMON}
            onChange={(v) => setItemId(v === COMMON ? null : v)}
            options={[
              { value: COMMON, label: COMMON_TARGET_LABEL },
              ...leaves.map((n) => ({ value: n.item.id, label: itemLabel(n) })),
            ]}
            style={{ width: '100%' }}
          />
        </Form.Item>
        <Form.Item label="Vật tư" required>
          <Select<string>
            aria-label="Vật tư"
            {...searchSelectProps}
            placeholder="Chọn vật tư"
            value={materialId ?? undefined}
            onChange={setMaterialId}
            options={offered.map(materialOption)}
            style={{ width: '100%' }}
          />
        </Form.Item>
        {refusal !== null && (
          <Alert type="error" showIcon message={refusal} style={{ marginBottom: space.lg }} />
        )}
        {choices !== null && (
          <Form.Item label="Bước" required>
            <Select<string>
              aria-label="Bước"
              {...searchSelectProps}
              placeholder="Chọn lớp sơn"
              value={stepId ?? undefined}
              onChange={setPicked}
              options={choices.map((id) => ({ value: id, label: stepName(id) }))}
              style={{ width: '100%' }}
            />
          </Form.Item>
        )}
        {resolution.kind === 'auto' && choices === null && (
          <div style={{ ...type.body, color: palette.textSecondary, marginBottom: space.lg }}>
            {`Bước: ${stepName(resolution.stepId)}`}
          </div>
        )}
        <Form.Item
          label="Số lượng"
          required
          extra={material === null ? undefined : `Tồn: ${formatGtQty(available)} ${material.unit}`}
        >
          <InputNumber<number>
            aria-label="Số lượng"
            {...viNumberInputProps}
            inputMode="decimal"
            suffix={material?.unit}
            value={qty}
            onChange={(v) => setQty(v ?? null)}
            style={{ width: '100%' }}
          />
        </Form.Item>
        <Form.Item label="Ghi chú" style={{ marginBottom: 0 }}>
          <Input.TextArea
            aria-label="Ghi chú"
            maxLength={1000}
            autoSize={{ minRows: 2, maxRows: 5 }}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Form.Item>
      </Form>
    </EntryDialog>
  )
}
