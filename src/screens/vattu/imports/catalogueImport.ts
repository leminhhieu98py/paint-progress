import { diffCatalogue, parseCatalogue } from '../../../domain/vattu/imports/catalogue'
import type { CatalogueRow, FieldChange } from '../../../domain/vattu/imports/types'
import { formatMoney, formatQty, GROUP_LABEL, MISSING } from '../../../domain/vattu/format'
import { codeKey } from '../../../domain/vattu/text'
import type { MaterialGroup } from '../../../domain/vattu/types'
import {
  importMaterials, materialImagePath, setMaterialImages, uploadVattuFile, type VtImportResult,
} from '../../../lib/vattuApi'
import type { VtImportSpec } from '../components/vtImport'
import { upsertCounts } from './previewParts'

export interface CatalogueImportResult extends VtImportResult {
  ids: Record<string, string>
  /** Images uploaded and linked to their material. */
  images: number
  /** One line per image that was not saved: "<code>: <reason>". */
  imageFailures: string[]
}

/** How many images are resized and uploaded at once. */
const UPLOADS_AT_ONCE = 4

/** How far the image uploads of a confirmed catalogue import are; null when none is running. */
export interface ImageUploadProgress {
  done: number
  total: number
}

let progress: ImageUploadProgress | null = null
const listeners = new Set<() => void>()

function setProgress(next: ImageUploadProgress | null): void {
  progress = next
  for (const listener of listeners) listener()
}

/** The progress of the running image uploads, for `useSyncExternalStore` ("Đang tải ảnh N/M"). */
export const imageUploadProgress = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  get: (): ImageUploadProgress | null => progress,
}

/** A changed field's value as the preview shows it. */
function fieldText(field: string, v: FieldChange['from']): string {
  if (v === null) return MISSING
  if (field === 'Đơn giá' && typeof v === 'number') return formatMoney(v)
  if (typeof v === 'number') return formatQty(v)
  if (field === 'Trạng thái') return v ? 'Đang sử dụng' : 'Ngừng sử dụng'
  if (typeof v === 'boolean') return v ? 'Có' : 'Không'
  if (field === 'Phân loại') return GROUP_LABEL[v as MaterialGroup] ?? v
  return v
}

/**
 * Danh mục import (CAT-3, C3, B25): upsert by code, never deleting. The
 * images embedded in the Hình ảnh column are uploaded after the rows are
 * saved -- each resized to a JPEG and stored as `materials/<id>.jpg` -- and
 * an image that fails is reported, never undoing the import.
 */
export const catalogueSpec: VtImportSpec<CatalogueRow, CatalogueImportResult> = {
  kind: 'catalogue',
  title: 'Danh mục',
  importText: 'Nhập Danh mục',
  withImages: true,
  parse: (wb, ctx) => parseCatalogue(wb, ctx),
  preview: (rows, ctx) => {
    const d = diffCatalogue(rows, ctx.materials)
    const images = rows.filter((r) => r.image !== null).length
    return {
      counts: upsertCounts(d.added.length, d.changed.length, d.unchanged.length),
      lines: [
        ...d.added.map((r) => ({ key: `add:${r.code}`, change: 'added' as const, label: `${r.code} · ${r.name}`, from: null, to: null })),
        ...d.changed.flatMap(({ row, fields }) => fields.map((f) => ({
          key: `chg:${row.code}:${f.field}`,
          change: 'changed' as const,
          label: `${row.code} · ${f.field}`,
          from: fieldText(f.field, f.from),
          to: fieldText(f.field, f.to),
        }))),
      ],
      warnings: [],
      notes: [],
      consequences: images > 0 ? [`${images} ảnh được nén và tải lên`] : [],
    }
  },
  commit: async ({ rows, fileName, summary }) => {
    const result = await importMaterials({ rows: rows.map(({ image: _image, ...row }) => row), fileName, summary })
    const withImage = rows.filter((r) => r.image !== null)
    const failures: string[] = []
    const items: Array<{ code: string; materialId: string; path: string }> = []
    if (withImage.length > 0) {
      let done = 0
      setProgress({ done, total: withImage.length })
      try {
        const { resizeToJpeg } = await import('../../../lib/vattu/image')
        const queue = [...withImage]
        const upload = async (r: CatalogueRow) => {
          const id = result.ids[codeKey(r.code)]
          if (id === undefined || r.image === null) {
            failures.push(`${r.code}: không tìm thấy mã sau khi import`)
            return
          }
          try {
            const jpeg = await resizeToJpeg(new Blob([new Uint8Array(r.image.data)], { type: `image/${r.image.extension}` }))
            const path = materialImagePath(id)
            await uploadVattuFile(path, jpeg, 'image/jpeg')
            items.push({ code: r.code, materialId: id, path })
          } catch (e) {
            failures.push(`${r.code}: ${(e as Error).message}`)
          }
        }
        const work = async () => {
          for (let r = queue.shift(); r !== undefined; r = queue.shift()) {
            await upload(r)
            done += 1
            setProgress({ done, total: withImage.length })
          }
        }
        await Promise.all(Array.from({ length: Math.min(UPLOADS_AT_ONCE, withImage.length) }, work))
      } finally {
        setProgress(null)
      }
    }
    // File order, whatever order the uploads finished in.
    const order = new Map(withImage.map((r, i) => [r.code, i]))
    items.sort((a, b) => (order.get(a.code) ?? 0) - (order.get(b.code) ?? 0))
    failures.sort((a, b) => (order.get(a.split(':')[0]) ?? 0) - (order.get(b.split(':')[0]) ?? 0))
    let images = 0
    if (items.length > 0) {
      try {
        await setMaterialImages(items.map(({ materialId, path }) => ({ materialId, path })))
        images = items.length
      } catch (e) {
        for (const item of items) failures.push(`${item.code}: ${(e as Error).message}`)
      }
    }
    return { ...result, images, imageFailures: failures }
  },
}
