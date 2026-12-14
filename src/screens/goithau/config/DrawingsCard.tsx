import { Alert, App, Button, Form, Input, Modal, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { modalProps } from '../../../components/modalChrome'
import { useTablePagination } from '../../../components/tablePagination'
import { APP_BASE_PATH } from '../../../config'
import { GT_MSG } from '../../../domain/goithau/messages'
import { flattenTree, itemLabel } from '../../../domain/goithau/tree'
import type { GtDrawing } from '../../../domain/goithau/types'
import { deleteDrawing, renameDrawing } from '../../../lib/goithauApi/drawings'
import { MISSING, formatAreaM2 } from '../../../lib/format'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtPackage } from '../package/usePackageData'
import { useGtCan } from '../useGtCan'
import { CopyDeckModal } from './CopyDeckModal'
import { DrawingUploadModal } from './DrawingUploadModal'

interface Row {
  drawing: GtDrawing
  items: string[]
  zoneCount: number
  areaM2: number
}

/** «Đổi tên bản vẽ»: the name only; the server's refusal stays in the dialog. */
function RenameDrawingModal({ drawing, onClose, onSaved }: {
  drawing: GtDrawing
  onClose: () => void
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const [name, setName] = useState(drawing.name)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  const nameError = name.trim() === '' ? GT_MSG.drawingNameRequired : null

  const save = async () => {
    if (nameError !== null || busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      await renameDrawing(drawing.id, name.trim())
      message.success(`Đã đổi tên bản vẽ thành ${name.trim()}`)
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
      open
      title="Đổi tên bản vẽ"
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} onClick={() => void save()}>Lưu</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <Form.Item
          label="Tên bản vẽ"
          required
          {...(nameError !== null ? { validateStatus: 'error' as const, help: nameError } : {})}
        >
          <Input aria-label="Tên bản vẽ" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </Form.Item>
      </Form>
    </Modal>
  )
}

/**
 * «Bản vẽ» of Cấu hình (GT-CFG-4): each drawing with the items on it (by
 * STT and name), its zone count and total m². The admin adds a drawing from
 * a PDF/PNG/JPG or copies one from a Sàn deck, opens the drawing editor,
 * renames and deletes (refused while a zone has progress). Everybody else
 * reads the list only.
 */
export function DrawingsCard() {
  const { message } = App.useApp()
  const navigate = useNavigate()
  const phone = useFieldPhone()
  const { data, nodes, reload } = useGtPackage()
  const { can } = useGtCan(data.pkg)
  const editable = can('config')
  const [adding, setAdding] = useState(false)
  const [copying, setCopying] = useState(false)
  const [renaming, setRenaming] = useState<GtDrawing | null>(null)
  const [deleting, setDeleting] = useState<GtDrawing | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  const rows = useMemo<Row[]>(() => {
    const ordered = flattenTree(nodes)
    return data.drawings.map((drawing) => {
      const zones = data.zones.filter((z) => z.drawingId === drawing.id)
      const onIt = new Set([
        ...data.items.filter((i) => i.drawingId === drawing.id).map((i) => i.id),
        ...zones.map((z) => z.itemId).filter((id): id is string => id !== null),
      ])
      return {
        drawing,
        items: ordered.filter((n) => onIt.has(n.item.id)).map(itemLabel),
        zoneCount: zones.length,
        areaM2: zones.reduce((s, z) => s + z.areaM2, 0),
      }
    })
  }, [data, nodes])
  const pagination = useTablePagination(rows.length, data.pkg.id)

  const done = () => {
    setAdding(false)
    setCopying(false)
    setRenaming(null)
    void reload()
  }

  const confirmDelete = async () => {
    if (deleting === null || deleteBusy) return
    const target = deleting
    setDeleteBusy(true)
    try {
      const { fileRemoved } = await deleteDrawing(target.id)
      if (fileRemoved) message.success(`Đã xoá bản vẽ ${target.name}`)
      else message.warning(`Đã xoá bản vẽ ${target.name} nhưng chưa xoá được tệp ảnh`)
      void reload()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setDeleteBusy(false)
      setDeleting(null)
    }
  }

  const columns: ColumnsType<Row> = [
    { title: 'Tên bản vẽ', key: 'name', fixed: phone ? 'left' : undefined, render: (_v, r) => r.drawing.name },
    {
      title: 'Hạng mục trên bản vẽ',
      key: 'items',
      render: (_v, r) => (r.items.length === 0 ? MISSING : r.items.join(', ')),
    },
    { title: 'Số zone', key: 'zones', align: 'center', render: (_v, r) => String(r.zoneCount) },
    { title: 'Tổng m²', key: 'area', align: 'center', render: (_v, r) => formatAreaM2(r.areaM2) },
    ...(editable ? [{
      title: 'Thao tác',
      key: 'actions',
      align: 'center' as const,
      fixed: 'right' as const,
      width: 150,
      render: (_v: unknown, r: Row) => (
        <span style={{ display: 'inline-flex', gap: 8 }}>
          {/* The drawing editor is desktop only (spec §7), so a phone is not sent to it. */}
          {!phone && (
            <IconAction
              verb="open"
              label="Mở bản vẽ"
              onClick={() => navigate(`${APP_BASE_PATH}/goi-thau/${data.pkg.id}/cau-hinh/ban-ve/${r.drawing.id}`)}
            />
          )}
          <IconAction verb="edit" label="Đổi tên bản vẽ" onClick={() => setRenaming(r.drawing)} />
          <IconAction verb="delete" label="Xoá bản vẽ" danger onClick={() => setDeleting(r.drawing)} />
        </span>
      ),
    }] : []),
  ]

  return (
    <SectionCard
      title="Bản vẽ"
      bodyPadding={rows.length === 0 ? undefined : 0}
      extra={editable && (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm }}>
          <IconAction verb="copyFromDeck" label="Sao chép bản vẽ từ màn Sàn" onClick={() => setCopying(true)} />
          <Button type="primary" onClick={() => setAdding(true)}>Thêm bản vẽ</Button>
        </span>
      )}
    >
      {rows.length === 0 ? <EmptyState title="Gói chưa có bản vẽ" /> : (
        <Table<Row>
          rowKey={(r) => r.drawing.id}
          dataSource={rows}
          columns={columns}
          pagination={pagination}
          scroll={{ x: 'max-content' }}
        />
      )}

      {editable && adding && (
        <DrawingUploadModal open packageId={data.pkg.id} onClose={() => setAdding(false)} onSaved={done} />
      )}
      {editable && copying && (
        <CopyDeckModal open pkg={data.pkg} onClose={() => setCopying(false)} onSaved={done} />
      )}
      {editable && renaming !== null && (
        <RenameDrawingModal drawing={renaming} onClose={() => setRenaming(null)} onSaved={done} />
      )}
      {editable && (
        <ConsequenceModal
          open={deleting !== null}
          tone="danger"
          title={`Xoá bản vẽ ${deleting?.name ?? ''}?`}
          consequences={['Xoá mọi zone của bản vẽ', 'Hạng mục đang gắn bản vẽ này trở thành chưa có bản vẽ']}
          okText="Xoá bản vẽ"
          confirmLoading={deleteBusy}
          onOk={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        />
      )}
    </SectionCard>
  )
}
