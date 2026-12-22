import { Alert, App, Button, Form, Input, Modal } from 'antd'
import { useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { GT_MSG } from '../../../domain/goithau/messages'
import {
  DRAWING_MAX_BYTES, DRAWING_TOO_LARGE, RASTER_READ_ERROR, drawingFileToPng, isPdfFile,
} from '../../../lib/goithau/rasterToPng'
import { addDrawing } from '../../../lib/goithauApi/drawings'
import { space } from '../../../theme'
import { PDF_READ_ERROR, PdfDrawingPicker, type PickedDrawing } from '../components/PdfDrawingPicker'

const FILE_REQUIRED = 'Chọn tệp bản vẽ'

/** A file's name without its extension: the drawing's name until the admin types one. */
const baseName = (file: File) => file.name.replace(/\.[^.]+$/, '')

/**
 * «Thêm bản vẽ» (GT-CFG-4): a name and a PDF (one of its pages), PNG or JPG,
 * turned into a PNG in the browser -- like the deck flow -- and stored as a
 * new drawing of the package. A file that cannot be read, or a PNG over the
 * bucket's 25 MB, is said in the dialog, which stays open; so is the
 * server's refusal.
 */
export function DrawingUploadModal({ open, packageId, onClose, onSaved }: {
  open: boolean
  packageId: string
  onClose: () => void
  onSaved: (id: string) => void
}) {
  const { message } = App.useApp()
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<PickedDrawing | null>(null)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  const nameError = name.trim() === '' ? GT_MSG.drawingNameRequired : null
  const fileError = picked === null ? FILE_REQUIRED : null
  const shown = (p: string | null) => (p !== null && tried ? { validateStatus: 'error' as const, help: p } : {})

  const pick = (next: PickedDrawing | null) => {
    // The name as it is now: a PDF is read for a while, and the admin may type meanwhile.
    if (next !== null) setName((typed) => (typed.trim() === '' ? baseName(next.file) : typed))
    setPicked(next)
  }

  const save = async () => {
    setTried(true)
    if (nameError !== null || picked === null || busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    const trimmed = name.trim()
    try {
      let png
      try {
        png = await drawingFileToPng(picked.file, picked.page)
      } catch {
        throw new Error(isPdfFile(picked.file) ? PDF_READ_ERROR : RASTER_READ_ERROR)
      }
      // The bucket would refuse it in English; say it here, before a drawing row is made.
      if (png.blob.size > DRAWING_MAX_BYTES) throw new Error(DRAWING_TOO_LARGE)
      const id = await addDrawing(packageId, trimmed, png, {
        name: picked.file.name,
        page: picked.pages > 1 ? picked.page : null,
      })
      message.success(`Đã thêm bản vẽ ${trimmed}`)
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
      title="Thêm bản vẽ"
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} onClick={() => void save()}>Lưu</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <Form.Item label="Tên bản vẽ" required {...shown(nameError)}>
          <Input aria-label="Tên bản vẽ" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </Form.Item>
        <Form.Item label="Tệp bản vẽ" required {...shown(fileError)}>
          <PdfDrawingPicker value={picked} onChange={pick} />
        </Form.Item>
      </Form>
    </Modal>
  )
}
