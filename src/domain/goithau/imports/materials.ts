import type { VtImportPreview } from '../../../screens/vattu/components/vtImport'
import {
  cellAt,
  dataRows,
  emptyResult,
  findHeader,
  finishResult,
  nfcText,
  type CellValue,
  type ImportIssue,
  type VtColumn,
  type VtParseResult,
} from '../../vattu/imports/common'
import type { VtWorkbook } from '../../vattu/imports/types'
import { MATERIAL_GROUP_LABEL } from '../format'
import { GT_MSG } from '../messages'
import { formatGtQty } from '../stock'
import type { GtMaterial, GtMaterialGroup } from '../types'

/**
 * The materials import of a package (GT-MAT-1, R3-13, CR3-15): Linh's list,
 * upserted by normalised name (gt_import_materials). Parsed with the Vật tư
 * readers so VtImportFlow runs it; any row error refuses the whole file, and
 * the errors are the server's texts without the «Dòng N: » prefix (the flow
 * adds the row). A blank optional cell keeps the stored value.
 */

/** The template columns, in order. */
export const GT_MATERIAL_COLUMNS = {
  code: { label: 'Mã VT', aliases: ['Mã vật tư', 'Mã'] },
  name: { label: 'Tên', aliases: ['Tên vật tư', 'Vật tư'], required: true },
  unit: { label: 'ĐVT', aliases: ['Đơn vị', 'Đơn vị tính'], required: true },
  grp: { label: 'Nhóm', aliases: ['Loại'], required: true },
  thinner: { label: 'Thinner dùng', aliases: ['Thinner'] },
  planQty: { label: 'Kế hoạch', aliases: ['PMC dự kiến cấp', 'Kế hoạch toàn gói'] },
} satisfies Record<string, VtColumn>

const C = GT_MATERIAL_COLUMNS

/** Lowercase, no tones, Đ as D, no spaces/underscores/dashes/dots. */
function foldWord(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[\s_.-]+/g, '')
}

/** «Sơn», «Thinner», «Dung môi», «Khác» by their folded spelling. */
export const GROUP_OF_TEXT: Readonly<Record<string, GtMaterialGroup>> = {
  son: 'paint',
  thinner: 'thinner',
  dungmoi: 'solvent',
  khac: 'other',
}

/** The group of a «Nhóm» cell, tone- and case-insensitive; null when it is none of the four. */
export function materialGroupOf(text: string): GtMaterialGroup | null {
  return GROUP_OF_TEXT[foldWord(text)] ?? null
}

export interface GtMaterialImportRow {
  row: number
  code: string | null
  name: string
  unit: string
  grp: GtMaterialGroup
  /** A thinner NAME (of the list or of this file). */
  thinner: string | null
  planQty: number | null
}

export interface GtMaterialImportContext {
  isAdmin: true
  projects: []
  materials: GtMaterial[]
}

/** How gt_import_materials matches a name: `lower(btrim(normalize(name, NFC)))`. */
const nameKey = (name: string): string => name.normalize('NFC').trim().toLowerCase()
const codeKey = (code: string): string => code.trim().toLowerCase()

const MAX_ROWS = 2000
const MAX_PLAN = 99_999_999_999.999

/** vi-VN as `formatGtQty` prints it: "." groups thousands (by 3), "," is the decimal. */
const VI_QTY = /^\d{1,3}(\.\d{3})*(,\d+)?$|^\d+(,\d+)?$/

/**
 * A plan quantity, kept as numeric(14,3) keeps it (AM3-6): up to 3 decimals,
 * more is refused rather than rounded. Text is read strictly as vi-VN, the
 * inverse of `formatGtQty` (AM3-9): «2,125» is 2,125 and «1.540» is 1 540 --
 * no Vật tư thousands heuristic. A number cell is its number. Blank is null;
 * undefined = invalid.
 */
function readPlan(v: CellValue): number | null | undefined {
  let value: number
  if (v === null) return null
  if (typeof v === 'number') value = v
  else if (typeof v === 'string') {
    const text = v.replace(/\s+/g, '')
    if (text === '') return null
    if (!VI_QTY.test(text)) return undefined
    value = Number(text.replace(/\./g, '').replace(',', '.'))
  } else return undefined
  if (value < 0 || value > MAX_PLAN || Number(value.toFixed(3)) !== value) return undefined
  return value
}

export function parseGtMaterials(wb: VtWorkbook, ctx: GtMaterialImportContext): VtParseResult<GtMaterialImportRow> {
  const found = findHeader(wb.sheets, C)
  if ('error' in found) return emptyResult(null, [found.error])
  const { sheet, headerRow, index } = found
  const data = dataRows(sheet, headerRow, index)
  if (data.length > MAX_ROWS) return emptyResult(sheet.name, [{ row: null, message: GT_MSG.importTooMany }], data.length)

  const read = data.map(({ row, cells }) => {
    const grpText = nfcText(cellAt(cells, index.grp))
    return {
      row,
      code: nfcText(cellAt(cells, index.code)),
      name: nfcText(cellAt(cells, index.name)),
      unit: nfcText(cellAt(cells, index.unit)),
      grp: grpText === null ? null : materialGroupOf(grpText),
      thinner: nfcText(cellAt(cells, index.thinner)),
      planQty: readPlan(cellAt(cells, index.planQty)),
    }
  })

  const stored = new Map(ctx.materials.map((m) => [nameKey(m.name), m]))
  const fileGroup = new Map<string, GtMaterialGroup | null>()
  for (const r of read) if (r.name !== null && !fileGroup.has(nameKey(r.name))) fileGroup.set(nameKey(r.name), r.grp)
  /** Thinners a paint may name: stored ones the file does not turn into another group, and the file's own. */
  const thinners = new Set<string>()
  for (const m of ctx.materials) {
    const k = nameKey(m.name)
    if (m.grp === 'thinner' && (!fileGroup.has(k) || fileGroup.get(k) === 'thinner')) thinners.add(k)
  }
  for (const [k, grp] of fileGroup) if (grp === 'thinner') thinners.add(k)
  const namedAsThinner = new Set(ctx.materials.map((m) => m.thinnerId).filter((id) => id !== null))

  const errors: ImportIssue[] = []
  const rows: GtMaterialImportRow[] = []
  const seenNames = new Set<string>()
  const seenCodes = new Set<string>()
  for (const r of read) {
    const error = ((): string | null => {
      if (r.name === null) return GT_MSG.importNameRequired
      const key = nameKey(r.name)
      if (seenNames.has(key)) return GT_MSG.importNameDuplicate(r.name)
      seenNames.add(key)
      if (r.unit === null) return GT_MSG.importUnitRequired
      if (r.grp === null) return GT_MSG.importGroupInvalid
      const own = stored.get(key)
      if (r.code !== null) {
        if (r.code.length > 50) return GT_MSG.materialCodeTooLong
        const ck = codeKey(r.code)
        const taken = ctx.materials.some((m) => m.code !== null && codeKey(m.code) === ck && nameKey(m.name) !== key)
        if (taken || seenCodes.has(ck)) return GT_MSG.materialCodeDuplicate(r.code)
        seenCodes.add(ck)
      }
      if (r.name.length > 200) return GT_MSG.materialNameTooLong
      if (r.unit.length > 20) return GT_MSG.materialUnitTooLong
      if (own && own.grp === 'thinner' && r.grp !== 'thinner' && namedAsThinner.has(own.id)) return GT_MSG.materialGroupLockedThinner
      // The save rules (plan included) before the thinner rules, as gt_import_materials (§2.7, AM3-6).
      if (r.planQty === undefined) return GT_MSG.materialPlanInvalid
      if (r.thinner !== null && r.grp !== 'paint') return GT_MSG.thinnerPaintOnly
      if (r.thinner !== null && !thinners.has(nameKey(r.thinner))) return GT_MSG.importThinnerUnknown(r.thinner)
      return null
    })()
    if (error !== null) {
      errors.push({ row: r.row, message: error })
      continue
    }
    rows.push({
      row: r.row,
      code: r.code,
      name: r.name as string,
      unit: r.unit as string,
      grp: r.grp as GtMaterialGroup,
      thinner: r.thinner,
      planQty: r.planQty ?? null,
    })
  }
  return finishResult(sheet.name, rows, data.length, errors, [], [])
}

const summary = (unit: string, grp: GtMaterialGroup, plan: number | null): string =>
  `${unit} · ${MATERIAL_GROUP_LABEL[grp]} · ${plan === null ? '-' : formatGtQty(plan)}`

/**
 * What the confirm changes, matched by normalised name: a new material, a
 * changed one (its spelling, code, unit, group, thinner or plan; a blank
 * optional cell keeps the stored value) or an unchanged one.
 */
export function previewGtMaterials(rows: GtMaterialImportRow[], ctx: GtMaterialImportContext): VtImportPreview {
  const stored = new Map(ctx.materials.map((m) => [nameKey(m.name), m]))
  const byId = new Map(ctx.materials.map((m) => [m.id, m]))
  const counts = { added: 0, changed: 0, skipped: 0 }
  const lines: VtImportPreview['lines'] = rows.map((r) => {
    const m = stored.get(nameKey(r.name))
    if (!m) {
      counts.added += 1
      return { key: `add:${r.row}`, change: 'added', label: r.name, from: null, to: summary(r.unit, r.grp, r.planQty) }
    }
    const storedThinner = m.thinnerId === null ? null : (byId.get(m.thinnerId)?.name ?? null)
    const plan = r.planQty ?? m.planQty
    const changed = r.name !== m.name.normalize('NFC')
      || (r.code !== null && r.code !== m.code)
      || r.unit !== m.unit
      || r.grp !== m.grp
      || (r.thinner !== null && (storedThinner === null || nameKey(r.thinner) !== nameKey(storedThinner)))
      || plan !== m.planQty
    if (!changed) {
      counts.skipped += 1
      return { key: `skip:${m.id}`, change: 'skipped', label: r.name, from: null, to: null }
    }
    counts.changed += 1
    return {
      key: `chg:${m.id}`,
      change: 'changed',
      label: r.name,
      from: summary(m.unit, m.grp, m.planQty),
      to: summary(r.unit, r.grp, plan),
    }
  })
  return {
    counts: [
      { label: 'thêm', value: counts.added },
      { label: 'sửa', value: counts.changed },
      { label: 'không đổi', value: counts.skipped },
    ],
    lines,
    warnings: [],
    notes: [],
  }
}
