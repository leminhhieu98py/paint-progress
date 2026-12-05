import { codeKey } from '../text'
import { ASSET_GROUPS } from '../types'
import {
  addUnknownCode,
  cellAt,
  checkMaterial,
  dataRows,
  emptyResult,
  findHeader,
  finishResult,
  indexBy,
  findEmployeeCode,
  findPerson,
  nfcText,
  noteFirst,
  readDay,
  refuseFuture,
  TOO_MANY_ROWS,
  VT_MAX_IMPORT_ROWS,
  type ImportIssue,
  type VtColumn,
  type VtImportContext,
  type VtParseResult,
} from './common'
import type { AssetImportRow, VtWorkbook } from './types'

/**
 * Tài sản import (AST-2, C11, CR-8, CR-10): Linh's DIM_MMTB register. A
 * "Dự án" naming a warehouse (KXDVTH…) puts the asset in stock there; any
 * other value is a project code (unknown ones go to the "Mã dự án lạ" step).
 * A "Ngày trả" up to today means returned to stock; one after today is the
 * return due date of a still-issued asset (R-MMTBDUE). Otherwise the asset is issued
 * to "Mã nhân viên" / "Tên người nhận" -- which the server matches, or (admin
 * only) creates. A storekeeper cannot create people, so for one the holder of
 * an issued asset must already exist. Existing Mã quản lý are skipped.
 */

export const ASSET_COLUMNS = {
  grp: { label: 'Phân loại', aliases: [] },
  team: { label: 'Tổ sử dụng', aliases: [] },
  code: { label: 'Mã VTTB', aliases: ['Mã vật tư'] },
  mgmtCode: { label: 'Mã quản lý', aliases: [], required: true },
  name: { label: 'Tên vật tư', aliases: [], required: true },
  fullName: { label: 'Tên VTTH', aliases: [] },
  model: { label: 'Model', aliases: [] },
  maker: { label: 'Hãng sản xuất', aliases: [] },
  unit: { label: 'Đơn vị', aliases: [] },
  qty: { label: 'Số lượng', aliases: [] },
  requestNo: { label: 'Số phiếu đề xuất', aliases: [] },
  issueRequestNo: { label: 'Số yêu cầu xuất kho', aliases: [] },
  demandNo: { label: 'Số yêu cầu', aliases: [] },
  dept: { label: 'Bộ phận Sử Dụng', aliases: [] },
  handover: { label: 'Biên bản bàn giao', aliases: [] },
  receivedOn: { label: 'Ngày nhận', aliases: [] },
  returnedOn: { label: 'Ngày trả', aliases: [] },
  holderCode: { label: 'Mã nhân viên', aliases: [] },
  holderName: { label: 'Tên người nhận', aliases: [] },
  usingUnit: { label: 'Tổ sử dụng/Bộ phận sử dụng/ Kho Xưởng', aliases: [] },
  project: { label: 'Dự án', aliases: [] },
  facility: { label: 'Facility', aliases: [] },
  discipline: { label: 'Discipline', aliases: [] },
  usage: { label: 'Mô tả sử dụng', aliases: [] },
  place: { label: 'Vị trí sử dụng/lưu kho', aliases: [] },
  remark: { label: 'Remark', aliases: [] },
} satisfies Record<string, VtColumn>

const C = ASSET_COLUMNS

export function parseAssets(wb: VtWorkbook, ctx: VtImportContext): VtParseResult<AssetImportRow> {
  const found = findHeader(wb.sheets, C, 'DIM_MMTB')
  if ('error' in found) return emptyResult(null, [found.error])
  const { sheet, headerRow, index } = found
  const data = dataRows(sheet, headerRow, index)
  if (data.length > VT_MAX_IMPORT_ROWS) return emptyResult(sheet.name, [TOO_MANY_ROWS], data.length)

  const materials = indexBy(ctx.materials, (m) => m.code)
  const warehouses = indexBy(ctx.warehouses, (w) => w.name)
  const known = new Set(ctx.projects.map((p) => codeKey(p.code)))
  const existing = new Set((ctx.assets ?? []).map((a) => codeKey(a.mgmtCode)))
  const errors: ImportIssue[] = []
  const rows: AssetImportRow[] = []
  const seen = new Map<string, number>()
  const unknownProjectCodes: string[] = []
  const unknownSeen = new Set<string>()
  let skipped = 0
  for (const { row, cells } of data) {
    const at = (col: number) => cellAt(cells, col)
    const before = errors.length
    const mgmtCode = nfcText(at(index.mgmtCode))
    if (mgmtCode !== null && existing.has(codeKey(mgmtCode))) {
      skipped += 1
      continue
    }
    if (mgmtCode === null) errors.push({ row, message: `Thiếu ${C.mgmtCode.label}` })
    const name = nfcText(at(index.name))
    if (name === null) errors.push({ row, message: `Thiếu ${C.name.label}` })
    const code = nfcText(at(index.code))
    const m = code === null ? null : checkMaterial(code, null, materials, row, errors)
    if (m && !ASSET_GROUPS.includes(m.grp)) errors.push({ row, message: `${C.code.label} ${code} không phải CCDC/MMTB` })
    const receivedOn = readDay(at(index.receivedOn), C.receivedOn.label, row, errors)
    refuseFuture(receivedOn, C.receivedOn.label, ctx.today, row, errors)
    const returnDay = readDay(at(index.returnedOn), C.returnedOn.label, row, errors)
    const returnedOn = returnDay && returnDay > ctx.today ? null : returnDay
    const returnDueOn = returnDay && returnDay > ctx.today ? returnDay : null
    if (returnedOn && receivedOn && returnedOn < receivedOn) errors.push({ row, message: 'Ngày trả trước ngày nhận' })
    const projectText = nfcText(at(index.project))
    const kx = projectText === null ? undefined : warehouses.get(codeKey(projectText))
    const place = nfcText(at(index.place))
    const holderCode = nfcText(at(index.holderCode))
    const holderName = nfcText(at(index.holderName))
    // An issued asset's holder, found as the server finds it: by Mã nhân viên, then by name (R-PERSONCODE).
    if (!kx && returnedOn === null && (holderCode !== null || holderName !== null)) {
      let holder = holderCode === null ? null : findEmployeeCode(holderCode, ctx.people, holderName)
      if (holder !== null && 'ambiguous' in holder) errors.push({ row, message: `mã nhân viên ${holderCode} khớp nhiều người` })
      else if (holder === null && holderName !== null) {
        holder = findPerson(holderName, ctx.people, holderCode)
        if (holder !== null && 'ambiguous' in holder) errors.push({ row, message: `tên "${holderName}" khớp nhiều người` })
      }
      if (holder === null && !ctx.isAdmin) errors.push({ row, message: `người ${holderName ?? holderCode} chưa có trong Nhân lực` })
    }
    // Issued to nobody on no project: the server cannot place it either.
    // In stock: in the KX… warehouse, else the place named, else KXDVTH -- one in use (as the server places it).
    if (kx || returnedOn !== null) {
      const wh = kx ?? (place === null ? undefined : warehouses.get(codeKey(place))) ?? warehouses.get(codeKey('KXDVTH'))
      if (!wh) errors.push({ row, message: 'Không tìm thấy kho KXDVTH' })
      else if (!wh.active) errors.push({ row, message: 'Kho đã ngưng sử dụng' })
    }
    if (!kx && returnedOn === null && holderCode === null && holderName === null && projectText === null) {
      errors.push({ row, message: 'thiếu người nhận và dự án' })
    }
    if (mgmtCode !== null) {
      const first = noteFirst(seen, codeKey(mgmtCode), row)
      if (first !== null) errors.push({ row, message: `Mã quản lý ${mgmtCode} lặp ở dòng ${first}, ${row}` })
    }
    if (errors.length > before || mgmtCode === null || name === null || (code !== null && !m)) continue
    if (receivedOn === undefined || returnedOn === undefined) continue

    const projectCode = projectText !== null && !kx ? projectText : null
    if (projectCode !== null && !known.has(codeKey(projectCode))) addUnknownCode(unknownProjectCodes, unknownSeen, projectCode)
    rows.push({
      row,
      mgmtCode,
      materialId: m?.id ?? null,
      name,
      fullName: nfcText(at(index.fullName)),
      model: nfcText(at(index.model)),
      maker: nfcText(at(index.maker)),
      unit: nfcText(at(index.unit)),
      team: nfcText(at(index.team)),
      dept: nfcText(at(index.dept)),
      remark: nfcText(at(index.remark)),
      projectCode,
      kxWarehouseId: kx?.id ?? null,
      receivedOn,
      returnedOn,
      returnDueOn,
      holderCode,
      holderName,
      placeWarehouseId: place === null ? null : (warehouses.get(codeKey(place))?.id ?? null),
    })
  }
  const notes = skipped > 0 ? [`${skipped} mã quản lý đã có, bỏ qua`] : []
  return finishResult(sheet.name, rows, data.length, errors, [], notes, unknownProjectCodes)
}
