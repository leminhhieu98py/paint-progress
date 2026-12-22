import { Alert, Button, Form, Modal, Select } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { modalProps } from '../../components/modalChrome'
import { searchSelectProps, useFullOptionsProps } from '../../components/searchSelect'
import type { Stage } from '../../domain/types'
import { listLayoutStages } from '../../lib/decksApi'
import { palette, space, type } from '../../theme'

const CONSEQUENCES = [
  'Danh sách đang sửa được thay bằng các bước của bản vẽ nguồn',
  'Bước trùng tên giữ nguyên tiến độ của bản vẽ này',
  'Chưa lưu gì cho đến khi bấm Lưu',
]

/**
 * «Chép từ bản vẽ khác» (A3.2, 0065): reads another drawing's steps in the same
 * work and hands them to the panel, which makes a draft of them. Writes nothing.
 */
export function CopyStagesModal({ workId, sources, onClose, onRead }: {
  workId: string
  /** The deck's other drawings, in order. */
  sources: { id: string; name: string }[]
  onClose: () => void
  onRead: (stages: Stage[]) => void
}) {
  const fullOptions = useFullOptionsProps()
  const [source, setSource] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Closed, a read still on its way is dropped: its answer must not replace the draft. */
  const live = useRef(false)
  useEffect(() => {
    live.current = true
    return () => { live.current = false }
  }, [])

  const copy = async () => {
    const from = sources.find((l) => l.id === source)
    if (!from || reading) return
    setReading(true)
    setError(null)
    try {
      const stages = await listLayoutStages(workId, from.id)
      if (!live.current) return
      if (stages.length === 0) setError(`Bản vẽ «${from.name}» chưa có bước nào`)
      else onRead(stages)
    } catch (e) {
      if (live.current) setError((e as Error).message)
    } finally {
      setReading(false)
    }
  }

  return (
    <Modal
      open
      title="Chép từ bản vẽ khác"
      onCancel={onClose}
      {...modalProps}
      footer={[
        <Button key="cancel" onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={reading} disabled={source === null} onClick={() => void copy()}>
          Chép
        </Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <Form.Item label="Bản vẽ nguồn">
          <Select
            aria-label="Bản vẽ nguồn"
            {...searchSelectProps}
            {...fullOptions}
            style={{ width: '100%' }}
            placeholder="Chọn bản vẽ"
            value={source}
            onChange={(id: string) => setSource(id)}
            options={sources.map((l) => ({ label: l.name, value: l.id }))}
          />
        </Form.Item>
        <ul
          style={{
            margin: 0,
            padding: `${space.md}px ${space.lg}px ${space.md}px ${space.xxl}px`,
            background: palette.bgSubtle,
            borderRadius: 8,
            ...type.body,
          }}
        >
          {CONSEQUENCES.map((c) => <li key={c}>{c}</li>)}
        </ul>
      </Form>
    </Modal>
  )
}
