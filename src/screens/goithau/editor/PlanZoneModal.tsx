import { Alert, App, Button, Checkbox, DatePicker, Form, Input, Modal, Select, Typography } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import { useMemo, useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps } from '../../../components/searchSelect'
import { liveMembers, planZoneDraftError } from '../../../domain/goithau/planZones'
import type { DayKey, GtItem, GtPlanZone, GtStep, GtZone } from '../../../domain/goithau/types'
import { ZONE_PALETTE, zoneColorOf } from '../../../domain/lens'
import { savePlanZone } from '../../../lib/goithauApi/plans'
import { formatAreaM2 } from '../../../lib/format'
import { space } from '../../../theme'
import { ZoneColorSwatches } from '../../admin/DeckProgressPanel'

const dayKey = (d: Dayjs | null): DayKey | null => (d === null ? null : d.format('YYYY-MM-DD'))

/**
 * «Gộp thành zone kế hoạch» / «Sửa zone kế hoạch» (GT-PLAN-3): a plan zone of
 * one zones leaf -- its name, step, dates and a colour no step of the item
 * wears -- over the zones selected on the drawing. Editing keeps its own
 * zones unless the admin replaces them with the selection. What the form can
 * tell is said before any call; the server's refusal stays inside the
 * dialog, which stays open.
 */
export function PlanZoneModal({
  open, mode, drawingId, item, steps, initial, selectedZoneIds, zones, usedColors = [], onClose, onSaved,
}: {
  open: boolean
  mode: 'create' | 'edit'
  drawingId: string
  item: GtItem
  /** The package's steps; the item's are offered. */
  steps: GtStep[]
  initial: GtPlanZone | null
  selectedZoneIds: string[]
  zones: GtZone[]
  /** The colours the item's other plan zones wear, so a new one starts on a free one. */
  usedColors?: string[]
  onClose: () => void
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const itemSteps = useMemo(
    () => steps.filter((s) => s.itemId === item.id).sort((a, b) => a.seq - b.seq),
    [steps, item.id],
  )
  const stepColors = itemSteps.map((s) => s.color.toLowerCase())
  const colors = ZONE_PALETTE.filter((c) => !stepColors.includes(c))
  const [name, setName] = useState(initial?.name ?? '')
  const [stepId, setStepId] = useState<string | null>(initial?.stepId ?? null)
  const [startDate, setStartDate] = useState<DayKey | null>(initial?.startDate ?? null)
  const [endDate, setEndDate] = useState<DayKey | null>(initial?.endDate ?? null)
  const [color, setColor] = useState(() => initial?.color?.toLowerCase() ?? zoneColorOf({ color: null }, 0, [...stepColors, ...usedColors]))
  const [replace, setReplace] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)

  const zoneIds = mode === 'create' || initial === null
    ? selectedZoneIds
    : replace ? selectedZoneIds : liveMembers(initial, zones)
  const areaOf = new Map(zones.map((z) => [z.id, z.areaM2]))
  const areaM2 = zoneIds.reduce((sum, id) => sum + (areaOf.get(id) ?? 0), 0)

  const save = async () => {
    if (busy.current) return
    const draft = { name, stepId, startDate, endDate, color, zoneIds }
    const refusal = planZoneDraftError(draft, itemSteps)
    if (refusal !== null) {
      setError(refusal)
      return
    }
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      await savePlanZone({
        id: initial?.id ?? null,
        drawingId,
        stepId: stepId as string,
        name: name.trim(),
        startDate: startDate as DayKey,
        endDate: endDate as DayKey,
        color,
        zoneIds,
      })
      message.success('Đã lưu zone kế hoạch')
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
      title={mode === 'create' ? 'Gộp thành zone kế hoạch' : 'Sửa zone kế hoạch'}
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} onClick={() => void save()}>Lưu</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <Form.Item label="Tên zone kế hoạch" required>
          <Input aria-label="Tên zone kế hoạch" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        </Form.Item>
        <Form.Item label="Bước" required>
          <Select<string>
            aria-label="Bước"
            {...searchSelectProps}
            value={stepId ?? undefined}
            onChange={setStepId}
            options={itemSteps.map((s) => ({ value: s.id, label: s.name }))}
            style={{ width: '100%' }}
          />
        </Form.Item>
        <Form.Item label="Thời gian" required>
          <DatePicker.RangePicker
            format="DD/MM/YYYY"
            placeholder={['Từ ngày', 'Đến ngày']}
            allowEmpty={[true, true]}
            style={{ width: '100%' }}
            value={[startDate ? dayjs(startDate) : null, endDate ? dayjs(endDate) : null]}
            // Each end as it is picked or typed, as StagePlanTable takes a window.
            onCalendarChange={(v) => {
              const range = v as [Dayjs | null, Dayjs | null] | null
              setStartDate(dayKey(range?.[0] ?? null))
              setEndDate(dayKey(range?.[1] ?? null))
            }}
          />
        </Form.Item>
        <Form.Item>
          <ZoneColorSwatches colors={colors} value={color} onChange={setColor} />
        </Form.Item>
        <Form.Item label="Zone" style={{ marginBottom: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: space.xs }}>
            <Typography.Text>{`${zoneIds.length} zone · ${formatAreaM2(areaM2)} m²`}</Typography.Text>
            {mode === 'edit' && selectedZoneIds.length > 0 && (
              <Checkbox checked={replace} onChange={(e) => setReplace(e.target.checked)}>
                {`Thay bằng ${selectedZoneIds.length} zone đang chọn`}
              </Checkbox>
            )}
          </div>
        </Form.Item>
      </Form>
    </Modal>
  )
}
