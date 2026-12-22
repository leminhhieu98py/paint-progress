import { HolderOutlined, PlusOutlined } from '@ant-design/icons'
import { App, Button, Space, Table } from 'antd'
import { useRef, useState } from 'react'
import { CategoryBadge } from '../../../components/CategoryBadge'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { StatusPill } from '../../../components/StatusPill'
import { LAYOUT_MSG, sharesCeiling, splitLayoutQuantities } from '../../../domain/layouts'
import { polyOf } from '../../../domain/shape'
import type { DeckLayout, WorkLayout } from '../../../domain/types'
import {
  createLayout, deleteLayout, layoutImpact, listLayoutCells, reorderLayouts, saveLayoutCells,
  updateLayout, uploadLayoutDrawing, type DeckRow, type LayoutCellInput, type LayoutImpact,
} from '../../../lib/decksApi'
import { MISSING, formatAreaM2, formatHours } from '../../../lib/format'
import type { DeckWork } from '../../../lib/gsApi'
import { renderPdfPage } from '../../../lib/pdfToPng'
import { palette, type, visuallyHidden } from '../../../theme'
import { CopyFromGtModal } from './CopyFromGtModal'
import { LayoutModal, type LayoutFormValues } from './LayoutModal'
import { LayoutUploadModal, type LayoutUpload } from './LayoutUploadModal'
import {
  QTY_MODE_LABEL, QTY_MODE_TONE, WEIGHTS_CHANGE_TITLE, drawingLabelOf, effectiveQtyMode,
} from './layoutCopy'
import {
  denominatorOf, previewAddWeights, previewDeleteWeights, weightPreviewItems, type LayoutCellSums,
} from './weightPreview'

/**
 * «Bản vẽ» (R8-SAN-1, contract §5.3): the deck's drawings in seq order, each
 * with its total, how the total is split, whether the GS draws its bays and
 * the ceiling. In Sửa: add, «Sao chép từ gói thầu», edit (a total or split
 * change re-shares that layout's bays only), «Vẽ ô» (the editor below),
 * «Tải bản vẽ», delete (the typed name when it has progress or hours,
 * R8-RUL-1), and drag order (ORD-01, one `reorder_deck_layouts` call). Adds
 * and deletes show each work's new weights first (R8-RUL-4). Every write is
 * followed by `onChanged`, which reloads the deck.
 */
export function LayoutListCard({
  deck,
  editable,
  works,
  weights,
  cellSums,
  onChanged,
  onDraw,
  confirmDrop = (_layoutId, then) => then(),
  onImageChanged,
}: {
  deck: DeckRow
  editable: boolean
  /** The deck's works (names for the weight previews); null while loading. */
  works: DeckWork[] | null
  /** Stored (work, deck, layout) weights; other decks' rows are ignored. */
  weights: readonly WorkLayout[]
  /** Σ quantity and count of each layout's bays (needed for GS layouts). */
  cellSums: LayoutCellSums
  onChanged: () => void
  /** «Vẽ ô»: open this layout in the cell editor. */
  onDraw: (layoutId: string) => void
  /**
   * Before a write that rewrites or removes a layout's bays (a new total,
   * split or GS setting; a delete): the screen asks first when that layout is
   * open in the cell editor with unsaved bays, and runs `then` only if the
   * admin drops them. Absent: straight through.
   */
  confirmDrop?: (layoutId: string, then: () => void) => void
  /** A layout's picture may have changed (an upload, a copy from a package): before `onChanged`. */
  onImageChanged?: () => void
}) {
  const { message } = App.useApp()
  // The list as stored, until a drag moves a row ahead of the reload; a new
  // read replaces it (React's "state from the previous render" pattern).
  const [rows, setRows] = useState<DeckLayout[]>(deck.layouts ?? [])
  const [rowsOf, setRowsOf] = useState(deck.layouts)
  if (rowsOf !== deck.layouts) {
    setRowsOf(deck.layouts)
    setRows(deck.layouts ?? [])
  }

  const deckWeights = weights.filter((w) => w.deckId === deck.id)
  const workNames = (works ?? []).map((w) => ({ id: w.work.id, name: w.work.name }))
  const previewInput = { layouts: rows, weights: deckWeights, works: workNames, cellSums }

  // Add / edit.
  const [editing, setEditing] = useState<{ layout: DeckLayout | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const openEditor = (layout: DeckLayout | null) => {
    setError(null)
    setEditing({ layout })
  }

  const saveLayout = async (v: LayoutFormValues) => {
    if (!editing) return
    setBusy(true)
    setError(null)
    try {
      const orig = editing.layout
      if (!orig) {
        await createLayout({
          deckId: deck.id, name: v.name, totalQty: v.totalQty, qtyMode: v.qtyMode, gsEdit: v.gsEdit, gsCeilingQty: v.gsCeilingQty,
          gsAreaSplit: v.gsAreaSplit,
        })
        message.success(`Đã thêm bản vẽ «${v.name}»`)
      } else {
        // A new total or split re-shares THIS layout's bays (contract §5.3):
        // read them, split, and refuse before any write when the typed bays
        // exceed the new total (the server's own words).
        const resplit = !orig.gsEdit && !v.gsEdit && (v.totalQty !== orig.totalQty || v.qtyMode !== orig.qtyMode)
        let split: LayoutCellInput[] | null = null
        if (resplit) {
          const stored = await listLayoutCells(orig.id)
          const out = splitLayoutQuantities(v.qtyMode, v.totalQty, stored.map((c) => ({
            code: c.code, x: c.x, y: c.y, w: c.w, h: c.h, ...polyOf(c), areaM2: c.areaM2, qtyManual: c.qtyManual,
          })))
          if (out.error) throw new Error(out.error)
          split = out.cells
        }
        if (v.name !== orig.name || v.gsEdit !== orig.gsEdit || v.gsCeilingQty !== orig.gsCeilingQty
          || v.gsAreaSplit !== sharesCeiling(orig)) {
          await updateLayout({
            layoutId: orig.id, name: v.name, gsEdit: v.gsEdit, gsCeilingQty: v.gsCeilingQty, gsAreaSplit: v.gsAreaSplit,
          })
        }
        if (split) await saveLayoutCells(orig.id, split, { totalQty: v.totalQty, qtyMode: v.qtyMode })
        message.success(`Đã lưu bản vẽ «${v.name}»`)
      }
      setEditing(null)
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // Upload.
  const [uploading, setUploading] = useState<DeckLayout | null>(null)
  const [uploadBusy, setUploadBusy] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const upload = async ({ file, page, pages }: LayoutUpload) => {
    if (!uploading) return
    setUploadBusy(true)
    setUploadError(null)
    try {
      const rendered = await renderPdfPage(file, page)
      await uploadLayoutDrawing({
        layout: { id: uploading.id, deckId: deck.id },
        projectId: deck.projectId,
        png: rendered.blob,
        width: rendered.width,
        height: rendered.height,
        origin: { name: file.name, page: pages > 1 ? page : null },
      })
      message.success(`Đã tải bản vẽ «${uploading.name}»`)
      setUploading(null)
      onImageChanged?.()
      onChanged()
    } catch (e) {
      setUploadError((e as Error).message)
    } finally {
      setUploadBusy(false)
    }
  }

  // Delete.
  const [removing, setRemoving] = useState<{ layout: DeckLayout; impact: LayoutImpact } | null>(null)
  const [removeBusy, setRemoveBusy] = useState(false)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const askRemove = async (layout: DeckLayout) => {
    setRemoveError(null)
    try {
      setRemoving({ layout, impact: await layoutImpact(layout.id) })
    } catch (e) {
      message.error((e as Error).message)
    }
  }
  const remove = async () => {
    if (!removing) return
    setRemoveBusy(true)
    setRemoveError(null)
    try {
      // The dialog armed only on the exact name, so the stored name is what was typed.
      const { drawingRemoved } = await deleteLayout(removing.layout.id, removing.layout.name)
      message.success(`Đã xoá bản vẽ «${removing.layout.name}»`)
      if (!drawingRemoved) message.warning('Đã xoá, nhưng chưa dọn được file bản vẽ trên kho lưu trữ')
      setRemoving(null)
      onChanged()
    } catch (e) {
      setRemoveError((e as Error).message)
    } finally {
      setRemoveBusy(false)
    }
  }
  /** Progress or any logged hours (work or waste, R8-RUL-1): the delete needs the exact name. */
  const withData = removing !== null
    && (removing.impact.cellsWithProgress > 0 || removing.impact.workHours > 0 || removing.impact.wasteHours > 0)
  const removePreview = removing
    ? weightPreviewItems(previewDeleteWeights({ ...previewInput, layoutId: removing.layout.id }))
    : []

  // Reorder (ORD-01): the whole new order in one call; the real one re-read on failure.
  const [reordering, setReordering] = useState(false)
  const dragging = useRef<number | null>(null)
  const move = async (from: number, to: number) => {
    if (reordering || from === to || from < 0 || to < 0 || from >= rows.length || to >= rows.length) return
    const next = [...rows]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    setRows(next)
    setReordering(true)
    try {
      await reorderLayouts(deck.id, next.map((l) => l.id))
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setReordering(false)
      onChanged()
    }
  }

  const [copying, setCopying] = useState(false)

  return (
    <SectionCard
      code="A3.9"
      title="Bản vẽ"
      facts={[{ value: rows.length, label: 'bản vẽ' }]}
      collapsible
      bodyPadding={0}
      extra={editable ? (
        <Space size={8}>
          <Button onClick={() => setCopying(true)}>Sao chép từ gói thầu</Button>
          <Button type="primary" icon={<PlusOutlined aria-hidden />} onClick={() => openEditor(null)}>
            Thêm bản vẽ
          </Button>
        </Space>
      ) : undefined}
    >
      <Table<DeckLayout>
        rowKey="id"
        size="small"
        pagination={false}
        scroll={{ x: 'max-content' }}
        dataSource={rows}
        onRow={(_row, index) => (editable ? {
          draggable: !reordering,
          onDragStart: () => { dragging.current = index ?? null },
          onDragOver: (e: { preventDefault: () => void }) => e.preventDefault(),
          onDrop: () => {
            const from = dragging.current
            dragging.current = null
            if (from !== null) void move(from, index ?? 0)
          },
        } : {})}
        columns={[
          ...(editable ? [{
            title: <span style={visuallyHidden}>Kéo để sắp xếp</span>,
            key: 'handle',
            align: 'center' as const,
            width: 44,
            render: (_v: unknown, layout: DeckLayout, index: number) => (
              <button
                type="button"
                className="pp-drag-handle"
                aria-label={`Sắp xếp ${layout.name}`}
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                aria-disabled={reordering}
                onKeyDown={(e) => {
                  if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
                  e.preventDefault()
                  void move(index, e.key === 'ArrowUp' ? index - 1 : index + 1)
                }}
                style={{
                  border: 0, background: 'none', padding: 4, cursor: reordering ? 'not-allowed' : 'grab',
                  color: palette.iconMuted, display: 'inline-flex',
                }}
              >
                <HolderOutlined aria-hidden />
              </button>
            ),
          }] : []),
          {
            title: 'Tên bản vẽ',
            key: 'name',
            // The name, and beneath it what the drawing came from (UI-03).
            render: (_v: unknown, layout: DeckLayout) => (
              <div>
                <div style={type.body}>{layout.name}</div>
                <div style={{ ...type.caption, color: palette.textTertiary }}>{drawingLabelOf(layout)}</div>
              </div>
            ),
          },
          {
            title: 'Tổng khối lượng',
            key: 'total',
            align: 'center' as const,
            render: (_v: unknown, layout: DeckLayout) => formatAreaM2(denominatorOf(layout, cellSums)),
          },
          {
            title: 'Cách chia',
            key: 'mode',
            align: 'center' as const,
            render: (_v: unknown, layout: DeckLayout) => {
              const mode = effectiveQtyMode(layout)
              return <StatusPill tone={QTY_MODE_TONE[mode]}>{QTY_MODE_LABEL[mode]}</StatusPill>
            },
          },
          {
            title: 'GS tự vẽ ô',
            key: 'gs',
            align: 'center' as const,
            render: (_v: unknown, layout: DeckLayout) => <CategoryBadge category="counts" value={layout.gsEdit ? 'Có' : 'Không'} />,
          },
          {
            title: 'Khối lượng trần',
            key: 'ceiling',
            align: 'center' as const,
            render: (_v: unknown, layout: DeckLayout) =>
              (layout.gsEdit && layout.gsCeilingQty !== null ? formatAreaM2(layout.gsCeilingQty) : MISSING),
          },
          ...(editable ? [{
            title: 'Thao tác',
            key: 'actions',
            align: 'center' as const,
            fixed: 'right' as const,
            width: 200,
            render: (_v: unknown, layout: DeckLayout) => (
              <Space size={6}>
                <IconAction verb="edit" label="Sửa" onClick={() => openEditor(layout)} />
                <IconAction verb="editMode" label="Vẽ ô" onClick={() => onDraw(layout.id)} />
                <IconAction
                  verb="upload"
                  label="Tải bản vẽ"
                  onClick={() => {
                    setUploadError(null)
                    setUploading(layout)
                  }}
                />
                <IconAction
                  verb="delete"
                  label="Xoá"
                  tooltip={rows.length <= 1 ? LAYOUT_MSG.lastLayout : undefined}
                  danger
                  disabled={rows.length <= 1}
                  onClick={() => void askRemove(layout)}
                />
              </Space>
            ),
          }] : []),
        ]}
      />

      {editing && (
        <LayoutModal
          layout={editing.layout}
          otherNames={rows.filter((l) => l.id !== editing.layout?.id).map((l) => l.name)}
          preview={editing.layout ? undefined : (v) => previewAddWeights({
            ...previewInput,
            newLayout: { name: v.name, qty: v.gsEdit ? (v.gsCeilingQty ?? 0) : v.totalQty },
          })}
          busy={busy}
          error={error}
          onCancel={() => setEditing(null)}
          onSubmit={(v) => {
            const orig = editing.layout
            // Bays re-split or retyped server-side: the editor's unsaved bays of it would go.
            const rewritesBays = orig !== null && (v.gsEdit !== orig.gsEdit || v.gsAreaSplit !== sharesCeiling(orig)
              || (v.gsAreaSplit && v.gsCeilingQty !== orig.gsCeilingQty)
              || (!orig.gsEdit && !v.gsEdit && (v.totalQty !== orig.totalQty || v.qtyMode !== orig.qtyMode)))
            if (orig && rewritesBays) confirmDrop(orig.id, () => void saveLayout(v))
            else void saveLayout(v)
          }}
        />
      )}

      {uploading && (
        <LayoutUploadModal
          layout={uploading}
          busy={uploadBusy}
          error={uploadError}
          onCancel={() => setUploading(null)}
          onSubmit={(u) => void upload(u)}
        />
      )}

      {copying && (
        <CopyFromGtModal
          open
          deck={deck}
          otherNames={rows.map((l) => l.name)}
          preview={(name, qty) => previewAddWeights({ ...previewInput, newLayout: { name, qty } })}
          onCancel={() => setCopying(false)}
          onDone={() => {
            setCopying(false)
            onImageChanged?.()
            onChanged()
          }}
        />
      )}

      <ConsequenceModal
        open={removing !== null}
        tone="danger"
        tag="Thao tác phá huỷ"
        title={removing ? `Xoá bản vẽ «${removing.layout.name}»${withData ? '' : '?'}` : ''}
        description={removing ? (
          <>
            {withData && (
              `Bản vẽ này có ${removing.impact.cellsWithProgress} ô đã cập nhật tiến độ, ${formatHours(removing.impact.workHours)} giờ công và `
              + `${formatHours(removing.impact.wasteHours)} giờ hao phí đã ghi. Xoá bản vẽ sẽ xoá toàn bộ ô, tiến độ và giờ đã ghi trên `
              + 'bản vẽ này; % sàn sẽ được tính lại.'
            )}
            {/* Its own since 0065: they go with it, with progress or without. */}
            <span style={{ display: 'block', marginTop: withData ? 8 : 0 }}>
              {removing.impact.zones > 0
                ? `Các bước thi công, kế hoạch KPI và ${removing.impact.zones} zone kế hoạch của bản vẽ cũng bị xoá.`
                : 'Các bước thi công và kế hoạch KPI của bản vẽ cũng bị xoá.'}
            </span>
            {/* The heading of the weight rows below (contract §5.3). */}
            {removePreview.length > 0 && (
              <span style={{ display: 'block', marginTop: 8, ...type.label, color: palette.text }}>
                {WEIGHTS_CHANGE_TITLE}
              </span>
            )}
          </>
        ) : undefined}
        items={removePreview}
        okText={withData ? 'Xoá bản vẽ' : 'Xoá'}
        confirmText={withData ? removing?.layout.name : undefined}
        placeholder="Gõ đúng tên bản vẽ để xác nhận"
        confirmLoading={removeBusy}
        error={removeError}
        onCancel={() => setRemoving(null)}
        onOk={() => { if (removing) confirmDrop(removing.layout.id, () => void remove()) }}
      />
    </SectionCard>
  )
}
