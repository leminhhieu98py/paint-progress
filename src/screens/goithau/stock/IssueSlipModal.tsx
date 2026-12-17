import { App, DatePicker, Form, Input, InputNumber, Select } from 'antd'
import dayjs from 'dayjs'
import { useMemo, useRef, useState } from 'react'
import { searchSelectProps } from '../../../components/searchSelect'
import { viNumberInputProps } from '../../../components/viNumberInput'
import { entryDateError, gtToday, workDateWindow } from '../../../domain/goithau/dates'
import { COMMON_TARGET_LABEL } from '../../../domain/goithau/format'
import { GT_MSG } from '../../../domain/goithau/messages'
import { itemLabel, leafNodes, type GtItemNode } from '../../../domain/goithau/tree'
import type { DayKey, GtMaterial, GtPackage, GtPaintSystem, GtStep, GtStockRow } from '../../../domain/goithau/types'
import { saveIssueSlip } from '../../../lib/goithauApi/stock'
import { MISSING } from '../../../lib/format'
import { palette, type } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtCan } from '../useGtCan'
import { EntryDialog } from './ReceiptForm'
import { SlipLines, type SlipLineField } from './SlipLines'
import {
  SLIP_DIALOG_WIDTH, availableText, faultOf, issueLineStep, issueSlipError, lineAvailable, type SlipError, type SlipLineDraft,
} from './slipDraft'
import { materialOption } from './stockCells'

/** The «Chung cả gói» choice; a select cannot hold null. */
const COMMON = '__common__'

/**
 * «Phiếu xuất» (R8-VT-4): one slip of several lines, saved all or nothing by
 * gt_save_issue_slip -- the day (inside the window for a contractor or GS),
 * the slip number, a note and one «Hạng mục» for the whole slip (a leaf or
 * «Chung cả gói»), then a line per material issued: an active material, its
 * quantity («Tồn» less what the earlier lines take of it, GT-STK-5) and, when
 * the paint serves several steps of the leaf, its «Lớp» (GT-STK-3; one step
 * is taken without asking). What the server would refuse on its face is said
 * before calling, «Dòng n: …» naming the line, which is marked; the server's
 * own refusals are said as they come, under the lines, the dialog open.
 */
export function IssueSlipModal({ materials, systems, steps, nodes, stock, pkg, onClose, onSaved }: {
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
  const [day, setDay] = useState<DayKey | null>(today)
  const [slipNo, setSlipNo] = useState('')
  const [note, setNote] = useState('')
  const [itemId, setItemId] = useState<string | null>(null)
  const [lines, setLines] = useState<SlipLineDraft[]>([{ key: 1, materialId: null, qty: null, stepId: null }])
  const [saving, setSaving] = useState(false)
  const [fault, setFault] = useState<SlipError | null>(null)
  const busy = useRef(false)
  // The line «Thêm dòng» added: its material select takes the focus as it mounts.
  const [focusKey, setFocusKey] = useState<number | null>(null)

  const leaves = useMemo(() => leafNodes(nodes), [nodes])
  const allowed = workDateWindow({
    isAdmin, today, startDate: pkg.startDate, editWindowDays: pkg.editWindowDays, latest: null,
  })
  const offered = materials.filter((m) => m.active).map(materialOption)
  const ctx = { materials, systems, steps }
  const resolved = lines.map((l) => issueLineStep(l, itemId, ctx))
  const asks = resolved.some((r) => r.resolution.kind === 'ask')
  const stepName = (id: string) => steps.find((s) => s.id === id)?.name ?? id
  const materialOf = (id: string | null) => materials.find((m) => m.id === id)
  const setLine = (index: number, patch: Partial<SlipLineDraft>) => {
    setLines((ls) => ls.map((l, i) => (i === index ? { ...l, ...patch } : l)))
    // A marked line that changes is no longer the one refused.
    if (fault?.line === index + 1) setFault(null)
  }
  const status = (index: number) => (fault?.line === index + 1 ? 'error' as const : undefined)

  const save = async () => {
    if (busy.current) return
    const slip = slipNo.trim()
    const header = entryDateError({
      isAdmin, today, startDate: pkg.startDate, editWindowDays: pkg.editWindowDays, day,
    }) ?? (slip.length > 50 ? GT_MSG.slipTooLong : null) ?? (note.trim().length > 1000 ? GT_MSG.noteTooLong : null)
    const draft = header === null ? issueSlipError({ ...ctx, itemId, lines, stock }) : { line: null, message: header }
    setFault(draft)
    if (draft !== null || day === null) return
    busy.current = true
    setSaving(true)
    try {
      await saveIssueSlip({
        packageId: pkg.id,
        workDate: day,
        slipNo: slip === '' ? null : slip,
        itemId,
        note: note.trim(),
        lines: lines.map((l, i) => ({ materialId: l.materialId as string, stepId: resolved[i].stepId, qty: l.qty as number })),
      })
      message.success('Đã lưu phiếu xuất')
      onSaved()
    } catch (e) {
      setFault(faultOf((e as Error).message))
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  const fields: SlipLineField[] = [
    {
      key: 'material',
      title: 'Vật tư',
      render: (index) => (
        <Select<string>
          aria-label={`Vật tư dòng ${index + 1}`}
          {...searchSelectProps}
          autoFocus={lines[index].key === focusKey}
          placeholder="Chọn vật tư"
          status={status(index)}
          value={lines[index].materialId ?? undefined}
          onChange={(v) => setLine(index, { materialId: v, stepId: null })}
          options={offered}
          style={{ width: '100%' }}
        />
      ),
    },
    {
      key: 'qty',
      title: 'Số lượng',
      width: 180,
      render: (index) => {
        const material = materialOf(lines[index].materialId)
        const available = lineAvailable(lines, index, stock)
        return (
          <div style={{ width: '100%' }}>
            <InputNumber<number>
              aria-label={`Số lượng dòng ${index + 1}`}
              {...viNumberInputProps}
              inputMode="decimal"
              status={status(index)}
              suffix={material?.unit}
              value={lines[index].qty}
              onChange={(v) => setLine(index, { qty: v ?? null })}
              style={{ width: '100%' }}
            />
            {material !== undefined && available !== null && (
              <div style={{ ...type.caption, color: palette.textTertiary, marginTop: 4 }}>
                {availableText(available, material.unit)}
              </div>
            )}
          </div>
        )
      },
    },
    ...(asks
      ? [{
        key: 'step',
        title: 'Lớp',
        width: 150,
        render: (index: number) => {
          const { resolution, stepId } = resolved[index]
          if (resolution.kind === 'auto') return stepName(resolution.stepId)
          if (resolution.kind !== 'ask') return MISSING
          return (
            <Select<string>
              aria-label={`Lớp dòng ${index + 1}`}
              {...searchSelectProps}
              placeholder="Chọn lớp sơn"
              status={status(index)}
              value={stepId ?? undefined}
              onChange={(v) => setLine(index, { stepId: v })}
              options={resolution.stepIds.map((id) => ({ value: id, label: stepName(id) }))}
              style={{ width: '100%' }}
            />
          )
        },
      }]
      : []),
  ]

  return (
    <EntryDialog title="Phiếu xuất" saving={saving} width={SLIP_DIALOG_WIDTH} onCancel={onClose} onSave={() => void save()}>
      <Form layout="vertical" component="div">
        <Form.Item label="Ngày" required>
          <DatePicker
            aria-label="Ngày"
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
        <Form.Item label="Số phiếu">
          <Input aria-label="Số phiếu" maxLength={50} value={slipNo} onChange={(e) => setSlipNo(e.target.value)} />
        </Form.Item>
        <Form.Item label="Ghi chú">
          <Input.TextArea
            aria-label="Ghi chú"
            maxLength={1000}
            autoSize={{ minRows: 2, maxRows: 5 }}
            value={note}
            onChange={(e) => setNote(e.target.value)}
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
        <SlipLines
          keys={lines.map((l) => l.key)}
          error={fault?.message ?? null}
          onAdd={() => {
            const key = Math.max(...lines.map((l) => l.key)) + 1
            setLines((ls) => [...ls, { key, materialId: null, qty: null, stepId: null }])
            setFocusKey(key)
          }}
          onRemove={(index) => {
            setLines((ls) => ls.filter((_l, i) => i !== index))
            setFault(null)
          }}
          fields={fields}
        />
      </Form>
    </EntryDialog>
  )
}
