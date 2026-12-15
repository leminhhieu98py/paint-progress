import { Button, Form, Modal } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import { useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { PhoneRangePicker } from '../../../components/PhoneRangePicker'
import { gtToday } from '../../../domain/goithau/dates'
import type { DayKey, GtPackage } from '../../../domain/goithau/types'
import { useFieldPhone } from '../../gs/fieldSections'

const LABEL = 'Xuất Excel'
const KEY = 'YYYY-MM-DD'

/**
 * The range of the full report (GT-XLS-2, R3-14): from the package start to
 * today by default, no day before the start nor after today (a package not
 * started yet: today alone). The dialog stays open while `onExport` runs and
 * cannot be closed meanwhile; the caller closes it when the file is saved.
 */
export function ExportRangeModal({ open, pkg, onClose, onExport }: {
  open: boolean
  pkg: GtPackage
  onClose: () => void
  onExport: (from: DayKey, to: DayKey) => Promise<void>
}) {
  const phone = useFieldPhone()
  const [today] = useState(gtToday)
  // A package not started yet: today alone, still offered.
  const first = pkg.startDate < today ? pkg.startDate : today
  const [range, setRange] = useState<[DayKey, DayKey]>([first, today])
  const [running, setRunning] = useState(false)

  const run = async () => {
    if (running) return
    setRunning(true)
    try {
      await onExport(range[0], range[1])
    } finally {
      setRunning(false)
    }
  }

  return (
    <Modal
      open={open}
      title={LABEL}
      onCancel={() => !running && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={running} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={running} onClick={() => void run()}>{LABEL}</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        <Form.Item label="Khoảng ngày" required style={{ marginBottom: 0 }}>
          <PhoneRangePicker
            phone={phone}
            aria-label="Khoảng ngày"
            allowClear={false}
            format="DD/MM/YYYY"
            placeholder={['Từ ngày', 'Đến ngày']}
            inputReadOnly={phone}
            style={{ width: '100%' }}
            disabledDate={(d: Dayjs) => {
              const key = d.format(KEY)
              return key < first || key > today
            }}
            value={[dayjs(range[0]), dayjs(range[1])]}
            onChange={(dates) => {
              if (dates?.[0] && dates[1]) setRange([dates[0].format(KEY), dates[1].format(KEY)])
            }}
          />
        </Form.Item>
      </Form>
    </Modal>
  )
}
