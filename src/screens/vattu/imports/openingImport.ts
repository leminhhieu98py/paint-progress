import { parseOpening } from '../../../domain/vattu/imports/opening'
import type { OpeningImportRow } from '../../../domain/vattu/imports/types'
import { formatDay, formatQty } from '../../../domain/vattu/format'
import { codeKey } from '../../../domain/vattu/text'
import { importOpening, listBatches, listMovements, type VtImportResult } from '../../../lib/vattuApi'
import type { VtImportSpec } from '../components/vtImport'
import { upsertCounts } from './previewParts'

/**
 * Tồn đầu import (STK-3, B9, B16, B29): one quantity per material ×
 * warehouse × location × batch, dated Ngày tồn đầu; a key that already has
 * an opening row gets the file's quantity. The preview reads the opening
 * rows of that day.
 */
export const openingSpec: VtImportSpec<OpeningImportRow, VtImportResult> = {
  kind: 'opening',
  title: 'Tồn đầu',
  importText: 'Nhập Tồn đầu',
  parse: (wb, ctx) => parseOpening(wb, ctx),
  preview: async (rows, ctx) => {
    const day = ctx.settings.openingDate
    const [movements, batches] = await Promise.all([
      day === null ? Promise.resolve([]) : listMovements({ from: day, to: day }),
      ctx.batches ? Promise.resolve(ctx.batches) : listBatches(),
    ])
    const batchNo = new Map(batches.map((b) => [b.id, b.batchNo]))
    const keyOf = (materialId: string, warehouseId: string, locationId: string | null, batch: string | null) =>
      [materialId, warehouseId, locationId ?? '', batch === null ? '' : codeKey(batch)].join('|')
    const stored = new Map<string, number>()
    for (const m of movements) {
      if (m.kind !== 'opening' || m.cancelled) continue
      const k = keyOf(m.materialId, m.warehouseId, m.locationId, m.batchId === null ? null : (batchNo.get(m.batchId) ?? m.batchId))
      stored.set(k, (stored.get(k) ?? 0) + m.qty)
    }
    const materials = new Map(ctx.materials.map((m) => [m.id, m.code]))
    const warehouses = new Map(ctx.warehouses.map((w) => [w.id, w.name]))
    const locations = new Map(ctx.locations.map((l) => [l.id, l.name]))
    const label = (r: OpeningImportRow) => [
      `${materials.get(r.materialId) ?? r.materialId} · ${warehouses.get(r.warehouseId) ?? r.warehouseId}`
        + (r.locationId === null ? '' : ` / ${locations.get(r.locationId) ?? r.locationId}`),
      ...(r.batch === null ? [] : [`Lô ${r.batch.batchNo}`]),
    ].join(' · ')
    const lines = []
    let added = 0
    let changed = 0
    let unchanged = 0
    for (const r of rows) {
      const old = stored.get(keyOf(r.materialId, r.warehouseId, r.locationId, r.batch?.batchNo ?? null))
      if (old === undefined) {
        added += 1
        lines.push({ key: `add:${r.row}`, change: 'added' as const, label: label(r), from: null, to: formatQty(r.qty) })
      } else if (old !== r.qty) {
        changed += 1
        lines.push({ key: `chg:${r.row}`, change: 'changed' as const, label: label(r), from: formatQty(old), to: formatQty(r.qty) })
      } else {
        unchanged += 1
      }
    }
    return {
      counts: upsertCounts(added, changed, unchanged),
      lines,
      warnings: [],
      notes: [],
      consequences: [`Tồn đầu ghi vào ngày ${formatDay(day)}`],
    }
  },
  commit: ({ rows, fileName, summary }) => importOpening({ rows, fileName, summary }),
}
