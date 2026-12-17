import { UploadOutlined, WarningOutlined } from '@ant-design/icons'
import { Alert, Button, InputNumber, Modal, Space, Typography, Upload } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { viIntegerInputProps } from '../../../components/viNumberInput'
import type { DeckLayout } from '../../../domain/types'
import { pdfPageCount } from '../../../lib/pdfToPng'
import { palette, type } from '../../../theme'

/** The file and page the admin chose. */
export interface LayoutUpload {
  file: File
  page: number
  pages: number
}

/**
 * «Tải bản vẽ» for ONE layout (R8-SAN-1): a PDF page, rendered to a PNG by
 * the caller -- as the deck's one drawing was before 5.0.0. PDF only: a photo
 * or a screenshot has already lost the dashed beam centrelines detection
 * reads. A new file replaces the image only; the bays and their progress
 * stay (R8-SAN-10). Mounted only while open.
 */
export function LayoutUploadModal({
  layout,
  busy,
  error,
  onCancel,
  onSubmit,
}: {
  layout: DeckLayout
  busy: boolean
  error: string | null
  onCancel: () => void
  onSubmit: (upload: LayoutUpload) => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [pages, setPages] = useState(1)
  const [page, setPage] = useState(1)
  const [readError, setReadError] = useState<string | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  // antd puts `id` on the wrapper, not on the real <input type=file>; name it here.
  useEffect(() => {
    wrapRef.current?.querySelector('input[type="file"]')?.setAttribute('aria-label', 'Bản vẽ (PDF)')
  })

  const take = async (next: File | null) => {
    setFile(next)
    setPage(1)
    setPages(1)
    setReadError(null)
    if (!next) return
    try {
      setPages(await pdfPageCount(next))
    } catch {
      setFile(null)
      setReadError('Không đọc được tệp PDF này. Chọn tệp khác.')
    }
  }

  const shown = readError ?? error
  return (
    <Modal
      open
      title={`Tải bản vẽ «${layout.name}»`}
      onCancel={onCancel}
      {...modalProps}
      footer={[
        <Button key="cancel" onClick={onCancel}>Huỷ</Button>,
        <Button
          key="ok"
          type="primary"
          loading={busy}
          disabled={!file}
          onClick={() => file && onSubmit({ file, page, pages })}
        >
          Tải lên
        </Button>,
      ]}
    >
      <Space direction="vertical" style={{ width: '100%' }}>
        <div ref={wrapRef}>
          <Upload
            accept="application/pdf"
            maxCount={1}
            beforeUpload={(f) => {
              void take(f)
              return false
            }}
            onRemove={() => {
              void take(null)
              return true
            }}
            fileList={file ? [{ uid: 'pending', name: file.name, status: 'done' as const }] : []}
          >
            <Button icon={<UploadOutlined aria-hidden />}>Chọn tệp PDF</Button>
          </Upload>
        </div>
        {layout.imagePath && (
          <div style={{ display: 'flex', gap: 7, alignItems: 'flex-start', ...type.caption, color: palette.warning }}>
            <WarningOutlined style={{ marginTop: 2, flex: 'none' }} />
            <span>Tệp mới thay bản vẽ hiện tại và giữ nguyên các ô đã dựng.</span>
          </div>
        )}
        {pages > 1 && (
          <Space>
            <label htmlFor="layout-page">Trang</label>
            <InputNumber
              id="layout-page"
              min={1}
              max={pages}
              {...viIntegerInputProps}
              value={page}
              onChange={(n) => setPage(n ?? 1)}
            />
            <Typography.Text type="secondary">{`Tệp có ${pages} trang`}</Typography.Text>
          </Space>
        )}
        {shown && <Alert type="error" showIcon message={shown} />}
      </Space>
    </Modal>
  )
}
