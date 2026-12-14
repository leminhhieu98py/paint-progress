import { Alert, App, Button, Form, Input, InputNumber, Modal, Select } from 'antd'
import { useRef, useState } from 'react'
import { InfoTip } from '../../../components/InfoTip'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps } from '../../../components/searchSelect'
import { viAreaInputProps, viNumberInputProps } from '../../../components/viNumberInput'
import { DEFAULT_STEPS } from '../../../domain/goithau/defaults'
import { ITEM_MODE_LABEL } from '../../../domain/goithau/format'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtItemFacts, GtItemNode } from '../../../domain/goithau/tree'
import type { GtDrawing, GtItemMode, GtStep, StepDraft } from '../../../domain/goithau/types'
import { itemFormError, stepsError } from '../../../domain/goithau/validation'
import { saveItem } from '../../../lib/goithauApi/items'
import { palette, space, type } from '../../../theme'
import { StepTable } from './StepTable'

/** What an item is (R-GROUP): a group of items, or a leaf recorded by zone or by %. */
type Kind = 'group' | GtItemMode

const KIND_LABEL: Record<Kind, string> = { group: 'Nhóm hạng mục', ...ITEM_MODE_LABEL }

/** The «Chưa chọn» drawing, as a Select value. */
const NO_DRAWING = ''

const round2 = (n: number) => Math.round(n * 100) / 100
const round6 = (n: number) => Math.round(n * 1e6) / 1e6

/**
 * «Thêm hạng mục» / «Thêm hạng mục con của <stt>» / «Sửa hạng mục <stt>»
 * (GT-CFG-3, contract §6.5). A new item is a group (name and weight only) or
 * a leaf: by zone with a drawing, or by % with its area, and its steps -- the
 * five default coats to start (R-GROUP). No group at level 4. A leaf's mode
 * is locked once it has progress; a group with children is edited by name
 * and weight only; an empty group may become a leaf. A percent leaf keeps the
 * drawing the drawing editor gave it. What the server would refuse is said
 * beside the field once a save was tried; what it does refuse, at the top.
 */
export function ItemModal({
  open, packageId, parent, initial, drawings, facts, steps, lockedStepIds, onClose, onSaved,
}: {
  open: boolean
  packageId: string
  /** The parent of a new item (null: level 1); ignored when editing. */
  parent: GtItemNode | null
  /** The item edited; null for a new one. */
  initial: GtItemNode | null
  drawings: GtDrawing[]
  facts: Map<string, GtItemFacts>
  /** The package's steps: an edited leaf's own are taken from here. */
  steps: GtStep[]
  /** Steps that progress references: they cannot be deleted. */
  lockedStepIds: Set<string>
  onClose: () => void
  onSaved: (id: string) => void
}) {
  const { message } = App.useApp()
  const item = initial?.item ?? null
  const level = item?.level ?? (parent === null ? 1 : parent.item.level + 1)
  const hasChildren = initial !== null && initial.children.length > 0
  const isLeafItem = item !== null && item.mode !== null
  const hasProgress = item !== null && (facts.get(item.id)?.hasProgress ?? false)
  const persisted = item === null ? [] : steps.filter((s) => s.itemId === item.id).sort((a, b) => a.seq - b.seq)

  const [name, setName] = useState(item?.name ?? '')
  const [weightPct, setWeightPct] = useState<number | null>(item === null ? null : round2(item.weight * 100))
  const [kind, setKind] = useState<Kind>(item === null ? 'zones' : (item.mode ?? 'group'))
  const [drawingId, setDrawingId] = useState<string | null>(item?.drawingId ?? null)
  const [areaM2, setAreaM2] = useState<number | null>(item?.areaM2 ?? null)
  const [stepDrafts, setStepDrafts] = useState<StepDraft[]>(() => (persisted.length > 0
    ? persisted.map((s) => ({ id: s.id, name: s.name, weight: s.weight, color: s.color }))
    : DEFAULT_STEPS.map((s) => ({ ...s }))))
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  // A leaf stays a leaf; a group with children stays a group; level 4 holds leaves only.
  const kinds: Kind[] = isLeafItem ? ['zones', 'percent']
    : hasChildren ? ['group']
      : level < 4 ? ['group', 'zones', 'percent'] : ['zones', 'percent']
  const leaf = kind !== 'group'

  const formError = itemFormError({ name, weightPct })
  const nameError = formError === GT_MSG.itemNameRequired || formError === GT_MSG.itemNameTooLong ? formError : null
  const weightError = formError !== null && nameError === null ? formError : null
  const stepError = leaf
    ? stepsError(stepDrafts, isLeafItem ? { persisted, lockedStepIds, hasProgress } : undefined)
    : null
  const shown = (p: string | null) => (p !== null && tried ? { validateStatus: 'error' as const, help: p } : {})

  const title = item !== null ? `Sửa hạng mục ${initial?.stt}`
    : parent !== null ? `Thêm hạng mục con của ${parent.stt}` : 'Thêm hạng mục'

  const save = async () => {
    setTried(true)
    if (formError !== null || stepError !== null || busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    const trimmed = name.trim()
    try {
      const id = await saveItem({
        id: item?.id ?? null,
        packageId,
        parentId: item !== null ? item.parentId : (parent?.item.id ?? null),
        name: trimmed,
        weight: round6((weightPct as number) / 100),
        leaf: kind === 'group' ? null : {
          mode: kind,
          // A percent leaf's drawing is given by the drawing editor's assign; it is kept as it is.
          drawingId: kind === 'zones' ? drawingId : (item?.drawingId ?? null),
          areaM2: kind === 'percent' ? areaM2 : null,
          steps: stepDrafts,
        },
      })
      message.success(item === null ? `Đã thêm hạng mục ${trimmed}` : `Đã lưu hạng mục ${trimmed}`)
      onSaved(id)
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
      title={title}
      width={leaf ? 820 : 520}
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} onClick={() => void save()}>Lưu</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', columnGap: space.lg }}>
          <Form.Item label="Tên hạng mục" required {...shown(nameError)} style={{ gridColumn: '1 / -1' }}>
            <Input aria-label="Tên hạng mục" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
          </Form.Item>
          <Form.Item label="Tỉ trọng (%)" required {...shown(weightError)}>
            <InputNumber
              aria-label="Tỉ trọng (%)"
              min={0}
              max={100}
              precision={2}
              {...viNumberInputProps}
              style={{ width: '100%' }}
              value={weightPct}
              onChange={(v) => setWeightPct(v)}
            />
          </Form.Item>
          {kinds.length > 1 || item === null ? (
            <Form.Item label={hasProgress ? <span>Loại<InfoTip text="Đã có tiến độ" /></span> : 'Loại'}>
              <Select<Kind>
                aria-label="Loại"
                {...searchSelectProps}
                disabled={hasProgress}
                value={kind}
                onChange={setKind}
                options={kinds.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
              />
            </Form.Item>
          ) : <div />}
          {kind === 'zones' && (
            <Form.Item label="Bản vẽ">
              <Select<string>
                aria-label="Bản vẽ"
                {...searchSelectProps}
                value={drawingId ?? NO_DRAWING}
                onChange={(v) => setDrawingId(v === NO_DRAWING ? null : v)}
                options={[
                  { value: NO_DRAWING, label: 'Chưa chọn' },
                  ...drawings.map((d) => ({ value: d.id, label: d.name })),
                ]}
              />
            </Form.Item>
          )}
          {kind === 'percent' && (
            <Form.Item label="Diện tích (m²)">
              <InputNumber
                aria-label="Diện tích (m²)"
                min={0}
                precision={2}
                {...viAreaInputProps}
                style={{ width: '100%' }}
                value={areaM2}
                onChange={(v) => setAreaM2(v)}
              />
            </Form.Item>
          )}
        </div>
        {leaf && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: space.sm }}>
            <span style={type.label}>Các bước</span>
            <StepTable
              value={stepDrafts}
              onChange={setStepDrafts}
              lockedStepIds={lockedStepIds}
              progressLocked={hasProgress}
            />
            {tried && stepError !== null && (
              <div role="alert" style={{ ...type.body, color: palette.error }}>{stepError}</div>
            )}
          </div>
        )}
      </Form>
    </Modal>
  )
}
