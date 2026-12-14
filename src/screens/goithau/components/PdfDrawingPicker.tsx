import { FilePdfOutlined, UploadOutlined } from '@ant-design/icons'
import { Button, Select, Upload } from 'antd'
import { useRef, useState } from 'react'
import { searchSelectProps } from '../../../components/searchSelect'
import { isPdfFile } from '../../../lib/goithau/rasterToPng'
import { palette, space, type } from '../../../theme'

/** The chosen file and, for a PDF, which of its pages becomes the drawing. */
export interface PickedDrawing {
  file: File
  page: number
  pages: number
}

export const PDF_READ_ERROR = 'Không đọc được file PDF này'

/**
 * The drawing file of a package (GT-CFG-4), the deck flow's picker
 * (DeckDetailScreen) made a component: a PDF, PNG or JPG kept in the browser
 * -- nothing is sent until the dialog saves -- and, for a PDF of several
 * pages, the page to use. pdf.js loads only when a PDF is chosen (bundle
 * rule: through pdfToPng, and not in the Cấu hình chunk).
 */
export function PdfDrawingPicker({ value, onChange }: {
  value: PickedDrawing | null
  onChange: (value: PickedDrawing | null) => void
}) {
  const [error, setError] = useState<string | null>(null)
  // Which pick is the latest: a PDF still being read when another file is chosen reports nothing.
  const latest = useRef(0)

  const take = async (file: File | null) => {
    const pick = latest.current + 1
    latest.current = pick
    setError(null)
    if (file === null) {
      onChange(null)
      return
    }
    if (!isPdfFile(file)) {
      onChange({ file, page: 1, pages: 1 })
      return
    }
    try {
      const { pdfPageCount } = await import('../../../lib/pdfToPng')
      const pages = await pdfPageCount(file)
      if (pick === latest.current) onChange({ file, page: 1, pages })
    } catch {
      if (pick !== latest.current) return
      setError(PDF_READ_ERROR)
      onChange(null)
    }
  }

  const label = value === null
    ? null
    : `Đang dùng: ${value.file.name}${value.pages > 1 ? ` (trang ${value.page})` : ''}`

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: space.sm }}>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: space.sm }}>
        <Upload
          accept=".pdf,.png,.jpg,.jpeg"
          maxCount={1}
          showUploadList={false}
          beforeUpload={(file) => {
            void take(file)
            return false
          }}
        >
          <Button icon={<UploadOutlined aria-hidden />}>Chọn tệp</Button>
        </Upload>
        {value !== null && value.pages > 1 && (
          <Select<number>
            aria-label="Trang"
            {...searchSelectProps}
            value={value.page}
            onChange={(page) => onChange({ ...value, page })}
            options={Array.from({ length: value.pages }, (_, i) => ({ value: i + 1, label: `Trang ${i + 1}` }))}
            style={{ width: 140 }}
          />
        )}
      </div>
      {label !== null && (
        <div style={{ display: 'flex', alignItems: 'center', gap: space.sm, minWidth: 0 }}>
          <FilePdfOutlined aria-hidden style={{ color: palette.textTertiary, flex: 'none' }} />
          <span style={{ ...type.caption, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {label}
          </span>
        </div>
      )}
      {error !== null && <div role="alert" style={{ ...type.caption, color: palette.error }}>{error}</div>}
    </div>
  )
}
