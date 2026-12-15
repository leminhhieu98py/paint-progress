import { App, Button, DatePicker, Form, InputNumber } from 'antd'
import dayjs from 'dayjs'
import { useRef, useState } from 'react'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { viIntegerInputProps } from '../../../components/viNumberInput'
import { formatDay } from '../../../domain/vattu/format'
import type { DayKey, Settings } from '../../../domain/vattu/types'
import { saveSettings } from '../../../lib/vattuApi'
import { useFieldPhone } from '../../gs/fieldSections'

type Numbers = Pick<Settings, 'defaultLeadDays' | 'batchWarnDays' | 'shortageWarnDays' | 'ycxkWarnDays'>

/** The number settings, their labels and the ranges the server accepts (CR-1, C18). */
const FIELDS: Array<{ key: keyof Numbers; label: string; min: number; max: number }> = [
  { key: 'defaultLeadDays', label: 'Thời hạn cung cấp mặc định (ngày)', min: 1, max: 365 },
  { key: 'batchWarnDays', label: 'Báo batch sắp hết hạn trước (ngày)', min: 1, max: 3650 },
  { key: 'shortageWarnDays', label: 'Báo thiếu vật tư trước khi dự án kết thúc (ngày)', min: 0, max: 365 },
  { key: 'ycxkWarnDays', label: 'Báo chưa có đề xuất, YCXK trước khi dự án kết thúc (ngày)', min: 0, max: 365 },
]

/**
 * Thông số (VT-CFG, CR-1, B29): the lead days, the alert windows and Ngày
 * tồn đầu. A future Ngày tồn đầu is allowed (go-live preparation); moving
 * one already set moves every opening row with it, after a warning.
 */
export function SettingsSection({ settings, onSaved }: { settings: Settings; onSaved: () => Promise<unknown> }) {
  const phone = useFieldPhone()
  const { message } = App.useApp()
  const [numbers, setNumbers] = useState<Record<keyof Numbers, number | null>>({
    defaultLeadDays: settings.defaultLeadDays,
    batchWarnDays: settings.batchWarnDays,
    shortageWarnDays: settings.shortageWarnDays,
    ycxkWarnDays: settings.ycxkWarnDays,
  })
  const [openingDate, setOpeningDate] = useState<DayKey | null>(settings.openingDate)
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  const blank = FIELDS.find((f) => numbers[f.key] === null)

  const save = async () => {
    if (busy.current || blank) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      await saveSettings({
        defaultLeadDays: numbers.defaultLeadDays ?? undefined,
        batchWarnDays: numbers.batchWarnDays ?? undefined,
        shortageWarnDays: numbers.shortageWarnDays ?? undefined,
        ycxkWarnDays: numbers.ycxkWarnDays ?? undefined,
        ...(openingDate !== null ? { openingDate } : {}),
      })
      message.success('Đã lưu thông số')
      setConfirming(false)
      await onSaved()
    } catch (e) {
      if (confirming) setError((e as Error).message)
      else message.error((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  const movesOpening = settings.openingDate !== null && openingDate !== null && openingDate !== settings.openingDate

  return (
    <>
      <Form layout="vertical" component="div" style={{ maxWidth: 420 }}>
        {FIELDS.map((f) => (
          <Form.Item
            key={f.key}
            label={f.label}
            required
            {...(numbers[f.key] === null ? { validateStatus: 'error' as const, help: 'Cần nhập số ngày' } : {})}
          >
            <InputNumber<number>
              aria-label={f.label}
              {...viIntegerInputProps}
              min={f.min}
              max={f.max}
              style={{ width: 160 }}
              value={numbers[f.key]}
              onChange={(v) => setNumbers((n) => ({ ...n, [f.key]: v }))}
            />
          </Form.Item>
        ))}
        <Form.Item label="Ngày tồn đầu">
          <DatePicker
            inputReadOnly={phone}
            aria-label="Ngày tồn đầu"
            format="DD/MM/YYYY"
            placeholder="Chọn ngày"
            // Clearing is not offered: the server keeps a set day (opening rows are dated by it).
            allowClear={false}
            value={openingDate === null ? null : dayjs(openingDate)}
            onChange={(d) => setOpeningDate(d === null ? null : d.format('YYYY-MM-DD'))}
            style={{ width: 160 }}
          />
        </Form.Item>
        <Button
          type="primary"
          loading={saving}
          disabled={blank !== undefined}
          onClick={() => {
            if (!movesOpening) return void save()
            setError(null)
            setConfirming(true)
          }}
        >
          Lưu thông số
        </Button>
      </Form>
      <ConsequenceModal
        open={confirming}
        tone="warn"
        title="Đổi Ngày tồn đầu?"
        items={[
          { label: 'Ngày cũ', meta: formatDay(settings.openingDate) },
          { label: 'Ngày mới', meta: formatDay(openingDate) },
        ]}
        consequences={[
          'Mọi dòng tồn đầu chuyển sang ngày mới',
          'Không đổi được khi đã có phát sinh trước ngày mới',
        ]}
        okText="Đổi ngày"
        confirmLoading={saving}
        error={error}
        onCancel={() => !saving && setConfirming(false)}
        onOk={() => void save()}
      />
    </>
  )
}
