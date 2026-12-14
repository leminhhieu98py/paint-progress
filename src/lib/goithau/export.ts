import { formatDay } from '../../domain/goithau/dates'
import { ITEM_MODE_LABEL, PACKAGE_STATUS_LABEL, formatPctValue } from '../../domain/goithau/format'
import { leafProgressOf, packageProgress, treeProgress, type LeafProgress } from '../../domain/goithau/progress'
import { buildItemTree, flattenTree, itemLabel, leafNodes, type GtItemNode } from '../../domain/goithau/tree'
import type { DayKey, GtPackageData } from '../../domain/goithau/types'
import { toVNExcelDate } from '../format'

/**
 * «Xuất Excel» of a package (GT-XLS-1, contract §6.9): Tổng quan, Theo bước,
 * Zone and Lịch sử, from the rows the package page has read. Figures use the
 * current zone and item areas (CR-14), as the screens do. Percentages and
 * areas are real numbers under a number format, dates real date cells, so
 * the reader can sort and re-total them (reportXlsx). The screen saves the
 * Blob with `downloadWorkbook` under `gtExportFileName`.
 *
 * ExcelJS is imported dynamically: nothing downloads it until somebody
 * presses «Xuất Excel».
 */

const PERCENT_FMT = '0.00%'
const AREA_FMT = '#,##0.00'
const DATE_FMT = 'dd/mm/yyyy'
/** The history's moment as the screen prints it, «dd/mm/yyyy HH:mm». */
const MOMENT_FMT = 'dd/mm/yyyy hh:mm'
/** The header tint and rule of the app's other exports (reportXlsx, Vật tư). */
const HEADER_FILL = 'FFFAE2D5'
const THIN = { style: 'thin' as const, color: { argb: 'FFBFBFBF' } }
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const NOT_STARTED = 'Chưa bắt đầu'

type Value = string | number | Date | null
type ExcelWorkbook = InstanceType<typeof import('exceljs').Workbook>
type ExcelSheet = ExcelWorkbook['worksheets'][number]

interface Column<T> {
  header: string
  value: (row: T) => Value
  width: number
  numFmt?: string
}

/** `GoiThau_<code>_<yyyymmdd>.xlsx`. */
export function gtExportFileName(code: string, today: DayKey): string {
  return `GoiThau_${code}_${today.replaceAll('-', '')}.xlsx`
}

/** A day as an Excel date cell: midnight UTC, that calendar day in any time zone (vtDayCell). */
function dayCell(day: DayKey | null): Date | null {
  if (day === null) return null
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

/** Codes as a reader orders them: S2 before S10. */
const byCode = (a: string, b: string): number => a.localeCompare(b, 'vi', { numeric: true })

function styleHeader(sheet: ExcelSheet, rowNumber: number, headers: string[]): void {
  const row = sheet.getRow(rowNumber)
  headers.forEach((h, n) => {
    const cell = row.getCell(n + 1)
    cell.value = h
    cell.border = { top: THIN, left: THIN, bottom: THIN, right: THIN }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } }
    cell.font = { bold: true }
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
  })
}

function writeTitle(sheet: ExcelSheet, title: string): void {
  const cell = sheet.getCell(1, 1)
  cell.value = title
  cell.font = { bold: true, size: 13 }
}

/** The header band at `headerRow`, one ruled row per item under it; null is a blank cell. */
function writeTable<T>(sheet: ExcelSheet, headerRow: number, columns: Column<T>[], rows: T[]): void {
  columns.forEach((c, n) => {
    sheet.getColumn(n + 1).width = Math.max(sheet.getColumn(n + 1).width ?? 0, c.width)
  })
  styleHeader(sheet, headerRow, columns.map((c) => c.header))
  rows.forEach((item, r) => {
    const row = sheet.getRow(headerRow + 1 + r)
    columns.forEach((c, n) => {
      const cell = row.getCell(n + 1)
      const value = c.value(item)
      cell.value = value
      cell.border = { top: THIN, left: THIN, bottom: THIN, right: THIN }
      if (value !== null && c.numFmt !== undefined) cell.numFmt = c.numFmt
    })
  })
}

/** A table sheet: title in row 1, the frozen header band in row 2, rows from 3. */
function addTableSheet<T>(wb: ExcelWorkbook, name: string, title: string, columns: Column<T>[], rows: T[]): void {
  const sheet = wb.addWorksheet(name)
  writeTitle(sheet, title)
  writeTable(sheet, 2, columns, rows)
  sheet.views = [{ state: 'frozen', ySplit: 2 }]
}

interface Figures {
  nodes: GtItemNode[]
  leaves: Map<string, LeafProgress>
  progress: Map<string, number>
  /** m² quy đổi per item: a leaf's own, a group's the sum of its leaves'. */
  converted: Map<string, number>
}

function figuresOf(data: GtPackageData): Figures {
  const nodes = buildItemTree(data.items)
  const leaves = new Map(leafNodes(nodes).map((n) => [n.item.id, leafProgressOf(n, data)]))
  const converted = new Map<string, number>()
  const visit = (node: GtItemNode): number => {
    const value = node.isLeaf
      ? (leaves.get(node.item.id)?.convertedM2 ?? 0)
      : node.children.reduce((sum, c) => sum + visit(c), 0)
    converted.set(node.item.id, value)
    return value
  }
  nodes.forEach(visit)
  return { nodes, leaves, progress: treeProgress(nodes, leaves), converted }
}

/** Info rows, then the item tree (STT, Hạng mục indented by level, …). Not frozen: the info rows would hold the screen. */
function addOverviewSheet(wb: ExcelWorkbook, data: GtPackageData, f: Figures, today: DayKey): void {
  const { pkg } = data
  const sheet = wb.addWorksheet('Tổng quan')
  writeTitle(sheet, `Gói thầu ${pkg.name} (${pkg.code}) — ngày ${formatDay(today)}`)
  const total = f.nodes.reduce((sum, n) => sum + (f.converted.get(n.item.id) ?? 0), 0)
  const info: [string, Value, string?][] = [
    ['Mã gói', pkg.code],
    ['Tên gói', pkg.name],
    ['Dự án', `${pkg.projectName} (${pkg.projectCode})`],
    ['Nhà thầu', pkg.contractorName],
    ['Bắt đầu', dayCell(pkg.startDate), DATE_FMT],
    ['Kết thúc', dayCell(pkg.endDate), DATE_FMT],
    ['Trạng thái', PACKAGE_STATUS_LABEL[pkg.status]],
    ['Tiến độ gói', packageProgress(f.nodes, f.leaves), PERCENT_FMT],
    ['m² quy đổi', total, AREA_FMT],
  ]
  info.forEach(([label, value, numFmt], i) => {
    const row = sheet.getRow(2 + i)
    row.getCell(1).value = label
    row.getCell(1).font = { bold: true }
    row.getCell(2).value = value
    if (numFmt !== undefined) row.getCell(2).numFmt = numFmt
  })

  const columns: Column<GtItemNode>[] = [
    { header: 'STT', value: (n) => n.stt, width: 10 },
    { header: 'Hạng mục', value: (n) => n.item.name, width: 36 },
    { header: 'Cấp', value: (n) => n.item.level, width: 8 },
    { header: 'Tỉ trọng (%)', value: (n) => n.item.weight, width: 14, numFmt: PERCENT_FMT },
    { header: 'Loại', value: (n) => (n.isLeaf && n.item.mode !== null ? ITEM_MODE_LABEL[n.item.mode] : null), width: 12 },
    {
      header: 'Diện tích (m²)',
      // A percent item's own area (blank until entered), a zones item's Σ of its zones; a group none.
      value: (n) => (!n.isLeaf ? null : n.item.mode === 'percent' ? n.item.areaM2 : (f.leaves.get(n.item.id)?.areaM2 ?? 0)),
      width: 16,
      numFmt: AREA_FMT,
    },
    { header: 'Tiến độ (%)', value: (n) => f.progress.get(n.item.id) ?? 0, width: 14, numFmt: PERCENT_FMT },
    { header: 'm² quy đổi', value: (n) => f.converted.get(n.item.id) ?? 0, width: 16, numFmt: AREA_FMT },
  ]
  const headerRow = 2 + info.length + 1
  const flat = flattenTree(f.nodes)
  writeTable(sheet, headerRow, columns, flat)
  flat.forEach((n, i) => {
    sheet.getRow(headerRow + 1 + i).getCell(2).alignment = { indent: n.item.level - 1 }
  })
  sheet.getColumn(1).width = Math.max(sheet.getColumn(1).width ?? 0, 14)
}

interface StepRow { node: GtItemNode; step: string; weight: number; ratio: number; areaM2: number }

/** GT-CALC-4: per leaf (tree order) and step (seq), the cumulative share and m². */
function stepRows(f: Figures): StepRow[] {
  return leafNodes(f.nodes).flatMap((node) => (f.leaves.get(node.item.id)?.stages ?? []).map((sp) => ({
    node, step: sp.stage.name, weight: sp.stage.weight, ratio: sp.ratio, areaM2: sp.cumulativeAreaM2,
  })))
}

interface ZoneRow { drawing: string; code: string; item: string | null; areaM2: number; step: string | null; day: DayKey | null }

/**
 * Every zone, drawings in their order and codes as numbers within one. A
 * zones item's zone names its current step («Chưa bắt đầu» before any); an
 * unassigned zone or a percent item's has no step of its own (the item's %
 * is on Theo bước).
 */
function zoneRows(data: GtPackageData, f: Figures): ZoneRow[] {
  const nodeById = new Map(flattenTree(f.nodes).map((n) => [n.item.id, n]))
  const stepById = new Map(data.steps.map((s) => [s.id, s]))
  const stateByZone = new Map(data.states.map((s) => [s.zoneId, s]))
  const drawings = [...data.drawings].sort((a, b) => a.seq - b.seq || (a.id < b.id ? -1 : 1))
  return drawings.flatMap((d) => data.zones
    .filter((z) => z.drawingId === d.id)
    .sort((a, b) => byCode(a.code, b.code))
    .map((z): ZoneRow => {
      const node = z.itemId === null ? undefined : nodeById.get(z.itemId)
      const zonesItem = node !== undefined && node.item.mode !== 'percent'
      const state = stateByZone.get(z.id)
      const step = state?.stepId ? stepById.get(state.stepId) : undefined
      return {
        drawing: d.name,
        code: z.code,
        item: node === undefined ? null : itemLabel(node),
        areaM2: z.areaM2,
        step: zonesItem ? (step?.name ?? NOT_STARTED) : null,
        day: zonesItem && step !== undefined ? (state?.workDate ?? null) : null,
      }
    }))
}

interface HistoryRow {
  createdAt: string
  id: number
  workDate: DayKey
  target: string
  change: string
  areaM2: number
  who: string | null
  note: string
  undone: boolean
}

/** Lịch sử as its tab lists it (contract §6.8): zones and percent steps together, newest first. */
function historyRows(data: GtPackageData, f: Figures): HistoryRow[] {
  const nodeById = new Map(flattenTree(f.nodes).map((n) => [n.item.id, n]))
  const zoneById = new Map(data.zones.map((z) => [z.id, z]))
  const labelOf = (id: string): string => {
    const node = nodeById.get(id)
    return node ? itemLabel(node) : '-'
  }
  const zones = data.zoneEvents.map((e): HistoryRow => {
    const zone = zoneById.get(e.zoneId)
    return {
      createdAt: e.createdAt,
      id: e.id,
      workDate: e.workDate,
      target: `${zone?.code ?? e.zoneCode} · ${labelOf(e.itemId)}`,
      change: `${e.fromStepName ?? NOT_STARTED} → ${e.toStepName ?? NOT_STARTED}`,
      areaM2: zone?.areaM2 ?? e.areaM2,
      who: e.createdByName,
      note: e.note,
      undone: e.undoneAt !== null,
    }
  })
  const pcts = data.pctEvents.map((e): HistoryRow => ({
    createdAt: e.createdAt,
    id: e.id,
    workDate: e.workDate,
    target: labelOf(e.itemId),
    change: `${e.stepName}: ${formatPctValue(e.fromPct)} → ${formatPctValue(e.toPct)}`,
    areaM2: ((e.toPct - e.fromPct) / 100) * (nodeById.get(e.itemId)?.item.areaM2 ?? e.areaM2 ?? 0),
    who: e.createdByName,
    note: e.note,
    undone: e.undoneAt !== null,
  }))
  return [...zones, ...pcts].sort((a, b) => (
    a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.id - a.id
  ))
}

/** The package's workbook: Tổng quan, Theo bước, Zone, Lịch sử. */
export async function buildGtWorkbook(data: GtPackageData, today: DayKey): Promise<Blob> {
  const { Workbook } = await import('exceljs')
  const wb = new Workbook()
  wb.creator = 'paint-progress'
  const f = figuresOf(data)

  addOverviewSheet(wb, data, f, today)
  addTableSheet<StepRow>(wb, 'Theo bước', 'Tiến độ theo bước · cộng dồn', [
    { header: 'STT', value: (r) => r.node.stt, width: 10 },
    { header: 'Hạng mục', value: (r) => r.node.item.name, width: 32 },
    { header: 'Bước', value: (r) => r.step, width: 20 },
    { header: 'Tỉ trọng bước (%)', value: (r) => r.weight, width: 16, numFmt: PERCENT_FMT },
    { header: 'Tiến độ (%)', value: (r) => r.ratio, width: 14, numFmt: PERCENT_FMT },
    { header: 'Diện tích cộng dồn (m²)', value: (r) => r.areaM2, width: 22, numFmt: AREA_FMT },
  ], stepRows(f))
  addTableSheet<ZoneRow>(wb, 'Zone', 'Zone', [
    { header: 'Bản vẽ', value: (r) => r.drawing, width: 28 },
    { header: 'Zone', value: (r) => r.code, width: 10 },
    { header: 'Hạng mục', value: (r) => r.item, width: 32 },
    { header: 'Diện tích (m²)', value: (r) => r.areaM2, width: 16, numFmt: AREA_FMT },
    { header: 'Bước hiện tại', value: (r) => r.step, width: 18 },
    { header: 'Ngày thi công', value: (r) => dayCell(r.day), width: 16, numFmt: DATE_FMT },
  ], zoneRows(data, f))
  addTableSheet<HistoryRow>(wb, 'Lịch sử', 'Lịch sử cập nhật', [
    { header: 'Ngày thi công', value: (r) => dayCell(r.workDate), width: 16, numFmt: DATE_FMT },
    { header: 'Zone / Hạng mục', value: (r) => r.target, width: 32 },
    { header: 'Thay đổi', value: (r) => r.change, width: 30 },
    { header: 'Diện tích (m²)', value: (r) => r.areaM2, width: 16, numFmt: AREA_FMT },
    { header: 'Người cập nhật', value: (r) => r.who, width: 22 },
    { header: 'Thời điểm', value: (r) => toVNExcelDate(r.createdAt), width: 18, numFmt: MOMENT_FMT },
    { header: 'Ghi chú', value: (r) => (r.note === '' ? null : r.note), width: 30 },
    { header: 'Đã hoàn tác', value: (r) => (r.undone ? 'Có' : null), width: 12 },
  ], historyRows(data, f))

  const buffer = await wb.xlsx.writeBuffer()
  return new Blob([buffer], { type: XLSX_TYPE })
}
