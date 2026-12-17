import { Alert, App, Button, Form, Input, Modal, Select, Space } from 'antd'
import { useEffect, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import type { GtDrawing, GtPackage, GtZone } from '../../../domain/goithau/types'
import { LAYOUT_MSG, fillMsg } from '../../../domain/layouts'
import { copyGtDrawingToDeck, type DeckRow } from '../../../lib/decksApi'
import { listPackages, loadPackageData } from '../../../lib/goithauApi/packages'
import { LayoutWeightPreview } from './LayoutWeightPreview'
import type { WorkWeightPreview } from './weightPreview'

/**
 * «Sao chép từ gói thầu» (R8-SAN-12, contract §5.3): a package of the deck's
 * project, one of its drawings that has an image and zones, and the new
 * layout's name (the drawing's by default). The server creates the layout
 * from the drawing's zones (code, geometry, quantity = zone area, typed) with
 * no progress; the picture is then copied (`copyGtDrawingToDeck`). The
 * weights the add will give each work are shown before the call (R8-RUL-4).
 */
export function CopyFromGtModal({
  open,
  deck,
  otherNames,
  preview,
  onCancel,
  onDone,
}: {
  open: boolean
  deck: DeckRow
  /** The deck's layout names (a name is unique per deck, case-insensitive). */
  otherNames: readonly string[]
  /** Each work's weights once a layout of this name and quantity is added. */
  preview: (name: string, qty: number) => WorkWeightPreview[]
  onCancel: () => void
  onDone: () => void
}) {
  const { message } = App.useApp()
  const fullOptions = useFullOptionsProps()
  const [packages, setPackages] = useState<GtPackage[] | null>(null)
  const [packageId, setPackageId] = useState<string | null>(null)
  const [drawings, setDrawings] = useState<GtDrawing[]>([])
  const [zones, setZones] = useState<GtZone[]>([])
  const [drawingId, setDrawingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    listPackages()
      .then((rows) => { if (!cancelled) setPackages(rows.filter((p) => p.projectId === deck.projectId)) })
      .catch((e: Error) => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [open, deck.projectId])

  const pickPackage = async (id: string) => {
    setPackageId(id)
    setDrawingId(null)
    setDrawings([])
    setZones([])
    setError(null)
    try {
      const data = await loadPackageData(id)
      setDrawings(data.drawings)
      setZones(data.zones)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  /** Only a drawing the server can copy: it has an image and at least one zone. */
  const copyable = drawings.filter((d) => d.imagePath && zones.some((z) => z.drawingId === d.id))
  const chosen = copyable.find((d) => d.id === drawingId) ?? null
  const qty = chosen ? zones.filter((z) => z.drawingId === chosen.id).reduce((s, z) => s + z.areaM2, 0) : 0

  const submit = async () => {
    if (!chosen) return
    const trimmed = name.trim()
    const refused = trimmed === ''
      ? LAYOUT_MSG.nameRequired
      : trimmed.length > 100
        ? LAYOUT_MSG.nameTooLong
        : otherNames.some((n) => n.trim().toLowerCase() === trimmed.toLowerCase())
          ? fillMsg(LAYOUT_MSG.nameDuplicate, trimmed)
          : null
    setError(refused)
    if (refused) return
    setBusy(true)
    try {
      const { drawingCopied } = await copyGtDrawingToDeck({
        deck: { id: deck.id },
        projectId: deck.projectId,
        drawing: {
          id: chosen.id, imagePath: chosen.imagePath, imageW: chosen.imageW, imageH: chosen.imageH,
          drawingName: chosen.drawingName, drawingPage: chosen.drawingPage,
        },
        name: trimmed,
      })
      message.success(`Đã sao chép bản vẽ «${trimmed}»`)
      if (!drawingCopied) message.warning('Đã sao chép, nhưng chưa sao chép được ảnh bản vẽ. Tải bản vẽ lên như thường.')
      onDone()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      title="Sao chép từ gói thầu"
      onCancel={onCancel}
      {...modalProps}
      footer={[
        <Button key="cancel" onClick={onCancel}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={busy} disabled={!chosen} onClick={() => void submit()}>Sao chép</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        <Form.Item label="Gói thầu" required>
          <Select
            aria-label="Gói thầu"
            {...searchSelectProps}
            {...fullOptions}
            loading={packages === null}
            value={packageId ?? undefined}
            onChange={(id: string) => void pickPackage(id)}
            options={(packages ?? []).map((p) => ({ value: p.id, label: `${p.name} (${p.code})` }))}
          />
        </Form.Item>
        <Form.Item label="Bản vẽ" required>
          <Select
            aria-label="Bản vẽ"
            {...searchSelectProps}
            {...fullOptions}
            disabled={packageId === null}
            value={drawingId ?? undefined}
            onChange={(id: string) => {
              setDrawingId(id)
              setName(copyable.find((d) => d.id === id)?.name ?? '')
            }}
            options={copyable.map((d) => ({ value: d.id, label: d.name }))}
          />
        </Form.Item>
        <Form.Item label="Tên bản vẽ" htmlFor="copy-layout-name" required>
          <Input id="copy-layout-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </Form.Item>
      </Form>
      <Space direction="vertical" style={{ width: '100%' }}>
        {chosen && <LayoutWeightPreview preview={preview(name.trim() || chosen.name, qty)} />}
        {error && <Alert type="error" showIcon message={error} />}
      </Space>
    </Modal>
  )
}
