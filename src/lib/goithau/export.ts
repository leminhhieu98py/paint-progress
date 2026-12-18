import { addDays, formatDay } from '../../domain/goithau/dates'
import { convertedByItem } from '../../domain/goithau/convertedArea'
import {
  MATERIAL_GROUP_LABEL, PACKAGE_STATUS_LABEL, PAINT_STATUS_LABEL, RECEIPT_STATUS_LABEL, SHIFT_LABEL, THINNER_STATUS_LABEL,
} from '../../domain/goithau/format'
import { NOT_STARTED_LABEL } from '../../domain/goithau/historyRows'
import { gtWeightedKpiSeries, stepKpiEntries } from '../../domain/goithau/kpi'
import { latestLive } from '../../domain/goithau/latestLive'
import { computedPlans, materialPlans, paintControl, thinnerControl, type GtPaintStatus } from '../../domain/goithau/paint'
import { gtComputedPlanArea } from '../../domain/goithau/plan'
import { hoursByLeaf, itemProductivity, leafProductivity } from '../../domain/goithau/productivity'
import { leafProgressOf, packageProgress, treeProgress, type LeafProgress } from '../../domain/goithau/progress'
import { convertedByDay, cumulativeStepArea, stepDayFigures } from '../../domain/goithau/stepAreas'
import { stockSummary } from '../../domain/goithau/stock'
import { buildItemTree, flattenTree, itemLabel, leafNodes, type GtItemNode } from '../../domain/goithau/tree'
import type { DayKey, GtPackageData, GtReportExtra, GtShift, GtStockRow, GtZoneState } from '../../domain/goithau/types'
import { wasteByLeaf, wasteRows, type GtWasteRow } from '../../domain/goithau/waste'
import { dayRange, kpiSeries, planDays, type ActualStageDay } from '../../domain/kpi'
import { gtDrawingImages, type GtDrawingImage } from './exportImages'

/**
 * «Xuất Excel» of a package (GT-XLS-2, contract-p23 §5.10, R8-XLS): the
 * report of a range, thirteen sheets, one table each (CR3-18), from the rows
 * the package page has read plus `GtReportExtra`. Figures use the current
 * zone and item areas (CR-14), as the screens do; cumulative columns count
 * from the package start and every «as of» figure (Tổng quan, Tiến độ lũy
 * kế, Zone, Năng suất, Vật tư) is replayed to the range end from the events
 * and entries dated up to it. Plan figures of materials come from
 * `materialPlans` only (AC-9): a non-admin's file has no computed / override
 * columns. Percentages and areas are real numbers under a number format,
 * dates real date cells, so the reader can sort and re-total them
 * (reportXlsx). Tổng quan ends with a picture of each zones-mode drawing
 * (`exportImages`, R8-XLS-2). The screen saves the Blob with
 * `downloadWorkbook` under `gtReportFileName`.
 *
 * ExcelJS is imported dynamically: nothing downloads it until somebody
 * presses «Xuất Excel».
 */

const PERCENT_FMT = '0.00%'
const AREA_FMT = '#,##0.00'
const DATE_FMT = 'dd/mm/yyyy'
/** Quantities of materials: one decimal at least, up to 3 as numeric(14,3) keeps them (AM3-18: «32,0», not «32.»). */
const QTY_FMT = '#,##0.0##'
const HOURS_FMT = '#,##0.00'
/** Giờ/m², three decimals as the screen prints it (formatMhrPerM2). */
const RATIO_FMT = '0.000'
/** A signed difference in percentage points. */
const POINTS_FMT = '+0.00;-0.00;0.00'
/** The header tint and rule of the app's other exports (reportXlsx, Vật tư). */
const HEADER_FILL = 'FFFAE2D5'
const THIN = { style: 'thin' as const, color: { argb: 'FFBFBFBF' } }
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

type Value = string | number | Date | null
type ExcelWorkbook = InstanceType<typeof import('exceljs').Workbook>
type ExcelSheet = ExcelWorkbook['worksheets'][number]

interface Column<T> {
  header: string
  value: (row: T) => Value
  width: number
  numFmt?: string
}

/** The report's file (GT-XLS-2): `GoiThau_<code>_<from yyyymmdd>_<to yyyymmdd>.xlsx`. */
export function gtReportFileName(code: string, from: DayKey, to: DayKey): string {
  return `GoiThau_${code}_${from.replaceAll('-', '')}_${to.replaceAll('-', '')}.xlsx`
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
function addTableSheet<T>(wb: ExcelWorkbook, name: string, title: string, columns: Column<T>[], rows: T[]): ExcelSheet {
  const sheet = wb.addWorksheet(name)
  writeTitle(sheet, title)
  writeTable(sheet, 2, columns, rows)
  sheet.views = [{ state: 'frozen', ySplit: 2 }]
  return sheet
}

interface Figures {
  nodes: GtItemNode[]
  leaves: Map<string, LeafProgress>
  progress: Map<string, number>
  /** m² tương ứng per item: a leaf's own, a group's the sum of its leaves'. */
  converted: Map<string, number>
}

function figuresOf(data: GtPackageData): Figures {
  const nodes = buildItemTree(data.items)
  const leaves = new Map(leafNodes(nodes).map((n) => [n.item.id, leafProgressOf(n, data)]))
  return { nodes, leaves, progress: treeProgress(nodes, leaves), converted: convertedByItem(nodes, leaves) }
}

/** The picture's width on the sheet; rows are 20 px at Excel's default height (reportXlsx). */
const PICTURE_WIDTH = 900
const ROW_PX = 20

/**
 * Info rows, then the item tree (STT, Hạng mục indented by level, Cấp,
 * Tỉ trọng, Diện tích, then the screen's Tiến độ, m² tương ứng and Năng suất
 * from `ratios`, blank without hours; R8-OV-1), then each zones-mode drawing under a
 * bold title, its picture or the line saying why there is none (R8-XLS-2).
 * Not frozen: the info rows would hold the screen. «Đến ngày» tells which
 * day the figures are of.
 */
function addOverviewSheet(
  wb: ExcelWorkbook,
  data: GtPackageData,
  f: Figures,
  today: DayKey,
  asOf: DayKey,
  ratios: Map<string, number | null>,
  images: GtDrawingImage[],
): void {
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
    ['Đến ngày', dayCell(asOf), DATE_FMT],
    ['Tiến độ gói', packageProgress(f.nodes, f.leaves), PERCENT_FMT],
    ['m² tương ứng', total, AREA_FMT],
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
    {
      header: 'Diện tích (m²)',
      // A percent item's own area (blank until entered), a zones item's Σ of its zones; a group none.
      value: (n) => (!n.isLeaf ? null : n.item.mode === 'percent' ? n.item.areaM2 : (f.leaves.get(n.item.id)?.areaM2 ?? 0)),
      width: 16,
      numFmt: AREA_FMT,
    },
    { header: 'Tiến độ (%)', value: (n) => f.progress.get(n.item.id) ?? 0, width: 14, numFmt: PERCENT_FMT },
    { header: 'm² tương ứng', value: (n) => f.converted.get(n.item.id) ?? 0, width: 16, numFmt: AREA_FMT },
    { header: 'Năng suất (giờ/m²)', value: (n) => ratios.get(n.item.id) ?? null, width: 20, numFmt: RATIO_FMT },
  ]
  const headerRow = 2 + info.length + 1
  const flat = flattenTree(f.nodes)
  writeTable(sheet, headerRow, columns, flat)
  flat.forEach((n, i) => {
    sheet.getRow(headerRow + 1 + i).getCell(2).alignment = { indent: n.item.level - 1 }
  })
  sheet.getColumn(1).width = Math.max(sheet.getColumn(1).width ?? 0, 14)

  // The drawings, a blank row under the tree, each title then its picture below it.
  let row = headerRow + flat.length + 2
  for (const image of images) {
    const title = sheet.getCell(row, 1)
    title.value = image.title
    title.font = { bold: true }
    if (image.jpeg === null) {
      sheet.getCell(row + 1, 1).value = image.note
      row += 3
      continue
    }
    const height = Math.round(PICTURE_WIDTH * image.aspect)
    const id = wb.addImage({ base64: image.jpeg, extension: 'jpeg' })
    // `tl.row` is zero-based: the picture starts on the row under its title.
    sheet.addImage(id, { tl: { col: 0, row }, ext: { width: PICTURE_WIDTH, height } })
    row += Math.ceil(height / ROW_PX) + 3
  }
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
 * is on Tiến độ lũy kế).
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
        step: zonesItem ? (step?.name ?? NOT_STARTED_LABEL) : null,
        day: zonesItem && step !== undefined ? (state?.workDate ?? null) : null,
      }
    }))
}

const STEP_COLUMNS: Column<StepRow>[] = [
  { header: 'STT', value: (r) => r.node.stt, width: 10 },
  { header: 'Hạng mục', value: (r) => r.node.item.name, width: 32 },
  { header: 'Bước', value: (r) => r.step, width: 20 },
  { header: 'Tỉ trọng bước (%)', value: (r) => r.weight, width: 16, numFmt: PERCENT_FMT },
  { header: 'Tiến độ (%)', value: (r) => r.ratio, width: 14, numFmt: PERCENT_FMT },
  { header: 'Diện tích cộng dồn (m²)', value: (r) => r.areaM2, width: 22, numFmt: AREA_FMT },
]

const ZONE_COLUMNS: Column<ZoneRow>[] = [
  { header: 'Bản vẽ', value: (r) => r.drawing, width: 28 },
  { header: 'Zone', value: (r) => r.code, width: 10 },
  { header: 'Hạng mục', value: (r) => r.item, width: 32 },
  { header: 'Diện tích (m²)', value: (r) => r.areaM2, width: 16, numFmt: AREA_FMT },
  { header: 'Bước hiện tại', value: (r) => r.step, width: 18 },
  { header: 'Ngày thi công', value: (r) => dayCell(r.day), width: 16, numFmt: DATE_FMT },
]

/**
 * The package's report of `extra`'s range (GT-XLS-2, R8-XLS). `urls` are
 * the signed drawing URLs the package page holds, by drawing id: Tổng quan
 * paints each zones-mode drawing from them (a drawing without one gets the
 * «Không tải được bản vẽ» line).
 */
export async function buildGtWorkbook(
  data: GtPackageData,
  today: DayKey,
  extra: GtReportExtra,
  urls: Record<string, string> = {},
): Promise<Blob> {
  const { Workbook } = await import('exceljs')
  const wb = new Workbook()
  wb.creator = 'paint-progress'
  const f = figuresOf(data)
  const images = await gtDrawingImages(data, f.nodes, urls)
  addReportSheets(wb, data, f, today, extra, images)
  const buffer = await wb.xlsx.writeBuffer()
  return new Blob([buffer], { type: XLSX_TYPE })
}

// ---------------------------------------------------------------------------
// The report's sheets (GT-XLS-2, contract-p23 §5.10, R8-XLS)
// ---------------------------------------------------------------------------

const byDay = <T extends { day: DayKey }>(a: T, b: T): number => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)
const SHIFT_ORDER: Record<GtShift, number> = { day: 0, night: 1 }

/**
 * Each leaf as of `to` (CR3-18): a step's cumulative area is Aᵢ(to) from the
 * events by work date (`cumulativeStepArea`, current areas CR-14); a percent
 * leaf's share is its entered % as of `to` (Σ of its live changes), so a
 * leaf whose area is not entered keeps its progress, as `percentLeafProgress`.
 */
function leafAsOf(node: GtItemNode, live: LeafProgress, rows: ActualStageDay[], data: GtPackageData, to: DayKey): LeafProgress {
  const pctOf = new Map<string, number>()
  if (node.item.mode === 'percent') {
    for (const e of data.pctEvents) {
      if (e.itemId !== node.item.id || e.undoneAt !== null || e.workDate > to) continue
      pctOf.set(e.stepId, (pctOf.get(e.stepId) ?? 0) + e.toPct - e.fromPct)
    }
  }
  const stages = live.stages.map((sp) => {
    if (node.item.mode === 'percent') {
      const ratio = (pctOf.get(sp.stage.id) ?? 0) / 100
      return { ...sp, ratio, cumulativeAreaM2: live.areaM2 * ratio }
    }
    const area = cumulativeStepArea(rows, sp.stage.id, to)
    return { ...sp, ratio: live.areaM2 > 0 ? area / live.areaM2 : 0, cumulativeAreaM2: area }
  })
  return {
    ...live,
    stages,
    progress: stages.reduce((sum, sp) => sum + sp.stage.weight * sp.ratio, 0),
    convertedM2: stages.reduce((sum, sp) => sum + sp.stage.weight * sp.cumulativeAreaM2, 0),
  }
}

/** The tree's figures replayed to `to`. */
function figuresAsOf(data: GtPackageData, f: Figures, rowsByLeaf: Map<string, ActualStageDay[]>, to: DayKey): Figures {
  const leaves = new Map(leafNodes(f.nodes).map((n) => [
    n.item.id,
    leafAsOf(n, f.leaves.get(n.item.id) as LeafProgress, rowsByLeaf.get(n.item.id) ?? [], data, to),
  ]))
  return { nodes: f.nodes, leaves, progress: treeProgress(f.nodes, leaves), converted: convertedByItem(f.nodes, leaves) }
}

/**
 * The zone states as of `to`: each zone's latest live event dated up to it
 * (dates only go forward per zone, CR-17); none → not started.
 */
function statesAsOf(data: GtPackageData, to: DayKey): GtZoneState[] {
  const latest = latestLive(data.zoneEvents.filter((e) => e.workDate <= to), (e) => e.zoneId)
  return [...latest.values()].map((e) => ({
    zoneId: e.zoneId,
    packageId: e.packageId,
    stepId: e.toStepId,
    workDate: e.toStepId === null ? null : e.workDate,
    note: e.note,
    updatedAt: e.createdAt,
    updatedByName: e.createdByName,
  }))
}

interface PlanRow { node: GtItemNode; step: string; start: DayKey; end: DayKey; days: number; areaM2: number; computed: boolean }

interface KpiRow { day: DayKey; plan: number[]; actual: number[] }

interface StepKpiRow { day: DayKey; label: string; step: string; planM2: number; actualM2: number; planCum: number; actualCum: number }

interface ManpowerRow {
  day: DayKey
  shift: GtShift
  indirectPeople: number
  indirectHours: number
  leaves: { people: number; hours: number }[]
  otHours: number
  totalHours: number
  directCum: number
  totalCum: number
  note: string
}

interface ProductivityRow { stt: string | null; name: string; hours: number; m2: number; ratio: number | null; waste: number }

interface MaterialDayRow { day: DayKey; name: string; unit: string; received: number; issued: number; receivedCum: number; issuedCum: number }

interface SummaryRow {
  name: string
  unit: string
  group: string
  computed: number | null
  override: number | null
  plan: number | null
  received: number
  receivedPct: number | null
  issued: number
  stock: number
  remaining: number | null
  status: string | null
}

interface PaintRow {
  label: string
  step: string | null
  paint: string | null
  /** «KL thi công (m²)» (R8-VT-3); blank on a Cộng row, as doneM2. */
  builtM2: number | null
  doneM2: number | null
  requiredL: number
  theoreticalL: number
  issuedL: number
  lfTheory: number | null
  lfActual: number | null
  deltaL: number
  status: GtPaintStatus
  total: boolean
}

interface ThinnerSheetRow {
  label: string
  thinner: string
  paintL: number
  thinnerL: number
  ratio: number | null
  norm: number
  points: number | null
  status: string
}

/**
 * Each item's sum of a per-leaf figure over its leaves (a leaf absent reads
 * 0), and the package's, unrounded: a group or the package adds its leaves,
 * not its children's rounded sums (as ProductivityTreeTable).
 */
function sumOverLeaves(nodes: GtItemNode[], own: Map<string, number>): { byItem: Map<string, number>; total: number } {
  const byItem = new Map<string, number>()
  const visit = (node: GtItemNode): number => {
    const value = node.isLeaf ? (own.get(node.item.id) ?? 0) : node.children.reduce((sum, c) => sum + visit(c), 0)
    byItem.set(node.item.id, value)
    return value
  }
  const total = nodes.reduce((sum, n) => sum + visit(n), 0)
  return { byItem, total }
}

/** Hours are numeric(8,2): a sum is shown back at cents, so 0,1 + 0,2 reads 0,3. */
const cents = (h: number): number => Math.round(h * 100) / 100

function addReportSheets(
  wb: ExcelWorkbook,
  data: GtPackageData,
  f: Figures,
  today: DayKey,
  extra: GtReportExtra,
  images: GtDrawingImage[],
): void {
  const { pkg } = data
  const { from, to } = extra
  const asOf = `đến ngày ${formatDay(to)}`
  const span = `từ ${formatDay(from)} đến ${formatDay(to)}`
  const inRange = (day: DayKey) => day >= from && day <= to
  const leafList = leafNodes(f.nodes)
  const stepsOf = (itemId: string) => data.steps.filter((s) => s.itemId === itemId).sort((a, b) => a.seq - b.seq)
  const areaOf = (itemId: string) => f.leaves.get(itemId)?.areaM2 ?? 0
  // Every leaf's actual by work date, all dates (GT-CALC-9); each sheet reads it up to its own day.
  const rowsByLeaf = new Map(leafList.map((n) => [n.item.id, stepDayFigures(data, n.item)]))
  const at = figuresAsOf(data, f, rowsByLeaf, to)
  const materialById = new Map(extra.materials.map((m) => [m.id, m]))

  // Năng suất to `to` (Tổng quan's column and its own sheet): hours and giờ/m² over leaves with hours (AM3-1).
  const hours = hoursByLeaf(extra.hours)
  const NONE = new Map<DayKey, number>()
  const sums = itemProductivity(f.nodes, new Map(leafList.map((node) => [
    node.item.id,
    leafProductivity(
      hours.get(node.item.id) ?? NONE,
      convertedByDay(rowsByLeaf.get(node.item.id) ?? [], stepsOf(node.item.id)),
      to,
    ),
  ])))
  const ratios = new Map([...sums.byItem].map(([id, s]) => [id, s.ratio]))

  // 1. Tổng quan, 2. Tiến độ lũy kế (as of `to`).
  addOverviewSheet(wb, data, at, today, to, ratios, images)
  addTableSheet<StepRow>(wb, 'Tiến độ lũy kế', `Tiến độ lũy kế ${asOf}`, STEP_COLUMNS, stepRows(at))

  // 3. Kế hoạch: each plan, leaves in tree order × steps by seq; no area → the computed one (CR3-6).
  const planOf = new Map(extra.plans.map((p) => [p.stepId, p]))
  const planRows: PlanRow[] = leafList.flatMap((node) => stepsOf(node.item.id).flatMap((step) => {
    const plan = planOf.get(step.id)
    if (!plan) return []
    const computed = plan.plannedAreaM2 === null
    return [{
      node,
      step: step.name,
      start: plan.startDate,
      end: plan.endDate,
      days: planDays(plan),
      areaM2: plan.plannedAreaM2
        ?? gtComputedPlanArea(areaOf(node.item.id), rowsByLeaf.get(node.item.id) ?? [], step.id, plan.startDate),
      computed,
    }]
  }))
  addTableSheet<PlanRow>(wb, 'Kế hoạch', 'Kế hoạch', [
    { header: 'STT', value: (r) => r.node.stt, width: 10 },
    { header: 'Hạng mục', value: (r) => r.node.item.name, width: 32 },
    { header: 'Bước', value: (r) => r.step, width: 20 },
    { header: 'Bắt đầu', value: (r) => dayCell(r.start), width: 14, numFmt: DATE_FMT },
    { header: 'Kết thúc', value: (r) => dayCell(r.end), width: 14, numFmt: DATE_FMT },
    { header: 'Số ngày', value: (r) => r.days, width: 10 },
    { header: 'Diện tích kế hoạch (m²)', value: (r) => r.areaM2, width: 22, numFmt: AREA_FMT },
    { header: 'Tự tính', value: (r) => (r.computed ? 'Có' : null), width: 10 },
  ], planRows)

  // 4. KPI: the weighted % of the package and of each level-1 item, every plan of the package (AM3-15).
  const scopes: (GtItemNode | null)[] = [null, ...f.nodes]
  const series = scopes.map((node) => gtWeightedKpiSeries({
    nodes: f.nodes, leaves: f.leaves, steps: data.steps, plans: extra.plans, rowsByLeaf,
    scopeId: node === null ? null : node.item.id, from, to, today: to,
  }))
  const kpiRows: KpiRow[] = dayRange(from, to).map((day, k) => ({
    day,
    plan: series.map((s) => s[k]?.planCumShare ?? 0),
    actual: series.map((s) => s[k]?.actualCumShare ?? 0),
  }))
  addTableSheet<KpiRow>(wb, 'KPI', `KPI ${span}`, [
    { header: 'Ngày', value: (r) => dayCell(r.day), width: 14, numFmt: DATE_FMT },
    ...scopes.flatMap((node, i): Column<KpiRow>[] => [
      {
        header: node === null ? 'Kế hoạch gói (%)' : `${itemLabel(node)} kế hoạch (%)`,
        value: (r) => r.plan[i], width: 18, numFmt: PERCENT_FMT,
      },
      {
        header: node === null ? 'Thực hiện gói (%)' : `${itemLabel(node)} thực hiện (%)`,
        value: (r) => r.actual[i], width: 18, numFmt: PERCENT_FMT,
      },
    ]),
  ], kpiRows)

  // 5. KPI theo bước: the main KPI series of each planned leaf × step, its days inside the range. The series
  // leaves out the work before the plan start (RV5-36), so both cumulative columns start from Aᵢ(start − 1):
  // they are Aᵢ(d) and PAᵢ(d) (clamped at the leaf area, CR3-7), the curves of the «KPI» sheet (CR3-18).
  const stepKpiRows: StepKpiRow[] = leafList.flatMap((node) => stepsOf(node.item.id).flatMap((step) => {
    const plan = planOf.get(step.id)
    if (!plan) return []
    const rows = rowsByLeaf.get(node.item.id) ?? []
    const leafAreaM2 = areaOf(node.item.id)
    const entries = stepKpiEntries({ node, steps: data.steps, plans: extra.plans, rows, leafAreaM2, stepId: step.id })
    let planCum = cumulativeStepArea(rows, step.id, addDays(plan.startDate, -1))
    let actualCum = planCum
    return kpiSeries(entries, to).flatMap((d) => {
      planCum += d.planM2
      actualCum += d.actualM2 ?? 0
      if (!inRange(d.day)) return []
      return [{
        day: d.day, label: itemLabel(node), step: step.name, planM2: d.planM2, actualM2: d.actualM2 ?? 0,
        planCum: Math.min(leafAreaM2, planCum), actualCum,
      }]
    })
  })).sort(byDay)
  addTableSheet<StepKpiRow>(wb, 'KPI theo bước', `KPI theo bước ${span}`, [
    { header: 'Ngày', value: (r) => dayCell(r.day), width: 14, numFmt: DATE_FMT },
    { header: 'Hạng mục', value: (r) => r.label, width: 32 },
    { header: 'Bước', value: (r) => r.step, width: 20 },
    { header: 'Kế hoạch (m²)', value: (r) => r.planM2, width: 16, numFmt: AREA_FMT },
    { header: 'Thực hiện (m²)', value: (r) => r.actualM2, width: 16, numFmt: AREA_FMT },
    { header: 'Kế hoạch lũy kế (m²)', value: (r) => r.planCum, width: 20, numFmt: AREA_FMT },
    { header: 'Thực hiện lũy kế (m²)', value: (r) => r.actualCum, width: 20, numFmt: AREA_FMT },
  ], stepKpiRows)

  // 6. Nhân lực: per day × shift; a leaf's hours are its headcount × hours per shift + its OT (CR3-9).
  const sheetKey = (day: DayKey, shift: GtShift) => `${day}|${shift}`
  const people = new Map<string, number>()
  for (const m of extra.manpower) {
    if (m.itemId === null) continue
    const key = `${sheetKey(m.workDate, m.shift)}|${m.itemId}`
    people.set(key, (people.get(key) ?? 0) + m.headcount)
  }
  const overtime = new Map<string, number>()
  for (const o of extra.overtime) {
    const key = `${sheetKey(o.workDate, o.shift)}|${o.itemId}`
    overtime.set(key, (overtime.get(key) ?? 0) + o.hours)
  }
  let directCum = 0
  let totalCum = 0
  const manpowerRows: ManpowerRow[] = []
  const sheets = [...extra.days].sort((a, b) =>
    (a.workDate < b.workDate ? -1 : a.workDate > b.workDate ? 1 : SHIFT_ORDER[a.shift] - SHIFT_ORDER[b.shift]))
  for (const d of sheets) {
    if (d.workDate > to) break
    const totalHours = d.indirectHours + d.directHours + d.otHours
    directCum += d.directHours + d.otHours
    totalCum += totalHours
    if (d.workDate < from) continue
    manpowerRows.push({
      day: d.workDate,
      shift: d.shift,
      indirectPeople: d.indirectPeople,
      indirectHours: d.indirectHours,
      leaves: leafList.map((n) => {
        const key = `${sheetKey(d.workDate, d.shift)}|${n.item.id}`
        const count = people.get(key) ?? 0
        return { people: count, hours: count * pkg.hoursPerShift + (overtime.get(key) ?? 0) }
      }),
      otHours: d.otHours,
      totalHours,
      directCum,
      totalCum,
      note: d.note,
    })
  }
  addTableSheet<ManpowerRow>(wb, 'Nhân lực', `Nhân lực ${span}`, [
    { header: 'Ngày', value: (r) => dayCell(r.day), width: 14, numFmt: DATE_FMT },
    { header: 'Ca', value: (r) => SHIFT_LABEL[r.shift], width: 10 },
    { header: 'Gián tiếp (người)', value: (r) => r.indirectPeople, width: 16 },
    { header: 'Giờ gián tiếp', value: (r) => r.indirectHours, width: 14, numFmt: HOURS_FMT },
    ...leafList.flatMap((n, i): Column<ManpowerRow>[] => [
      { header: `${itemLabel(n)} (người)`, value: (r) => r.leaves[i].people, width: 18 },
      { header: `${itemLabel(n)} (giờ, gồm tăng ca)`, value: (r) => r.leaves[i].hours, width: 18, numFmt: HOURS_FMT },
    ]),
    { header: 'Tăng ca (giờ)', value: (r) => r.otHours, width: 14, numFmt: HOURS_FMT },
    { header: 'Tổng giờ', value: (r) => r.totalHours, width: 14, numFmt: HOURS_FMT },
    { header: 'Giờ trực tiếp lũy kế', value: (r) => r.directCum, width: 20, numFmt: HOURS_FMT },
    { header: 'Tổng giờ lũy kế', value: (r) => r.totalCum, width: 18, numFmt: HOURS_FMT },
    { header: 'Ghi chú', value: (r) => (r.note === '' ? null : r.note), width: 30 },
  ], manpowerRows)

  // 7. Năng suất to `to`: hours and giờ/m² over leaves with hours (AM3-1), m² over all leaves (AM3-16), and each
  // item's live waste (R8-WASTE-3: a group and Cả gói the sum of their leaves; giờ/m² leaves it out).
  const waste = sumOverLeaves(f.nodes, wasteByLeaf(data, to))
  const productivityRows: ProductivityRow[] = [
    ...flattenTree(f.nodes).map((node) => {
      const own = sums.byItem.get(node.item.id)
      return {
        stt: node.stt, name: node.item.name, hours: own?.totalHours ?? 0, m2: at.converted.get(node.item.id) ?? 0,
        ratio: own?.ratio ?? null, waste: cents(waste.byItem.get(node.item.id) ?? 0),
      }
    }),
    {
      stt: null, name: 'Cả gói', hours: sums.package.totalHours,
      m2: f.nodes.reduce((sum, n) => sum + (at.converted.get(n.item.id) ?? 0), 0), ratio: sums.package.ratio,
      waste: cents(waste.total),
    },
  ]
  addTableSheet<ProductivityRow>(wb, 'Năng suất', `Năng suất ${asOf}`, [
    { header: 'STT', value: (r) => r.stt, width: 10 },
    { header: 'Hạng mục', value: (r) => r.name, width: 32 },
    { header: 'Giờ công trực tiếp', value: (r) => r.hours, width: 18, numFmt: HOURS_FMT },
    { header: 'm² tương ứng', value: (r) => r.m2, width: 16, numFmt: AREA_FMT },
    { header: 'Giờ/m²', value: (r) => r.ratio, width: 12, numFmt: RATIO_FMT },
    { header: 'Giờ hao phí', value: (r) => r.waste, width: 14, numFmt: HOURS_FMT },
  ], productivityRows)

  // 8. Hao phí (R8-XLS-3): each live event with waste dated in the range; a hidden (admin) name reads «-».
  addTableSheet<GtWasteRow>(wb, 'Hao phí', `Hao phí ${span}`, [
    { header: 'Ngày', value: (r) => dayCell(r.day), width: 14, numFmt: DATE_FMT },
    { header: 'Hạng mục', value: (r) => r.itemLabel, width: 32 },
    { header: 'Zone / %', value: (r) => r.target, width: 18 },
    { header: 'Giờ hao phí', value: (r) => r.hours, width: 14, numFmt: HOURS_FMT },
    { header: 'Lý do', value: (r) => r.reason, width: 30 },
    { header: 'Người cập nhật', value: (r) => r.who, width: 22 },
  ], wasteRows(data, f.nodes).filter((r) => inRange(r.day)))

  // 9. Vật tư theo ngày: each day in range × material with a receipt or an issue, cumulative from the start.
  const moves = new Map<string, { received: number; issued: number }>()
  const move = (day: DayKey, materialId: string) => {
    const key = `${day}|${materialId}`
    const found = moves.get(key) ?? { received: 0, issued: 0 }
    moves.set(key, found)
    return found
  }
  for (const r of extra.receipts) move(r.workDate, r.materialId).received += r.qty
  for (const i of extra.issues) move(i.workDate, i.materialId).issued += i.qty
  const materialsBySeq = [...extra.materials].sort((a, b) => a.seq - b.seq)
  const moveDays = [...new Set([...extra.receipts, ...extra.issues].map((e) => e.workDate))].sort()
  const cum = new Map<string, { received: number; issued: number }>()
  const materialDayRows: MaterialDayRow[] = []
  for (const day of moveDays) {
    if (day > to) break
    for (const m of materialsBySeq) {
      const moved = moves.get(`${day}|${m.id}`)
      if (!moved) continue
      const c = cum.get(m.id) ?? { received: 0, issued: 0 }
      c.received += moved.received
      c.issued += moved.issued
      cum.set(m.id, c)
      if (day < from) continue
      materialDayRows.push({
        day, name: m.name, unit: m.unit, received: moved.received, issued: moved.issued,
        receivedCum: c.received, issuedCum: c.issued,
      })
    }
  }
  addTableSheet<MaterialDayRow>(wb, 'Vật tư theo ngày', `Vật tư theo ngày ${span}`, [
    { header: 'Ngày', value: (r) => dayCell(r.day), width: 14, numFmt: DATE_FMT },
    { header: 'Vật tư', value: (r) => r.name, width: 36 },
    { header: 'ĐVT', value: (r) => r.unit, width: 8 },
    { header: 'Nhận', value: (r) => r.received, width: 12, numFmt: QTY_FMT },
    { header: 'Xuất', value: (r) => r.issued, width: 12, numFmt: QTY_FMT },
    { header: 'Nhận lũy kế', value: (r) => r.receivedCum, width: 14, numFmt: QTY_FMT },
    { header: 'Xuất lũy kế', value: (r) => r.issuedCum, width: 14, numFmt: QTY_FMT },
  ], materialDayRows)

  // 10. Tổng hợp vật tư at `to`: plans through `materialPlans` only (AC-9), computed from the current leaf areas.
  const leafArea = new Map(leafList.map((n) => [n.item.id, areaOf(n.item.id)]))
  const computed = computedPlans({
    systems: extra.systems, materials: extra.materials, leafArea, packageNormPct: pkg.thinnerNormPct,
  })
  const plans = materialPlans(extra.materials, computed, extra.isAdmin)
  const stockAt: GtStockRow[] = extra.materials.map((m) => ({
    materialId: m.id,
    received: extra.receipts.filter((r) => r.materialId === m.id && r.workDate <= to).reduce((s, r) => s + r.qty, 0),
    issued: extra.issues.filter((i) => i.materialId === m.id && i.workDate <= to).reduce((s, i) => s + i.qty, 0),
  }))
  const summaryRows: SummaryRow[] = stockSummary(extra.materials, stockAt, plans).map((r) => {
    const m = materialById.get(r.materialId)
    const plan = plans.get(r.materialId)
    return {
      name: m?.name ?? '',
      unit: m?.unit ?? '',
      group: m ? MATERIAL_GROUP_LABEL[m.grp] : '',
      computed: plan?.computed ?? null,
      override: plan?.override ?? null,
      plan: r.plan,
      received: r.received,
      receivedPct: r.receivedPct,
      issued: r.issued,
      stock: r.stock,
      remaining: r.remaining,
      status: r.status === null ? null : RECEIPT_STATUS_LABEL[r.status],
    }
  })
  addTableSheet<SummaryRow>(wb, 'Tổng hợp vật tư', `Tổng hợp vật tư ${asOf}`, [
    { header: 'Tên vật tư', value: (r) => r.name, width: 36 },
    { header: 'ĐVT', value: (r) => r.unit, width: 8 },
    { header: 'Nhóm vật tư', value: (r) => r.group, width: 14 },
    ...(extra.isAdmin
      ? [
        { header: 'Tính theo định mức', value: (r: SummaryRow) => r.computed, width: 18, numFmt: QTY_FMT },
        { header: 'PMC chốt', value: (r: SummaryRow) => r.override, width: 12, numFmt: QTY_FMT },
      ]
      : []),
    { header: 'PMC dự kiến cấp', value: (r) => r.plan, width: 16, numFmt: QTY_FMT },
    { header: 'Đã nhận', value: (r) => r.received, width: 12, numFmt: QTY_FMT },
    { header: '% đã nhận', value: (r) => r.receivedPct, width: 12, numFmt: PERCENT_FMT },
    { header: 'Đã xuất', value: (r) => r.issued, width: 12, numFmt: QTY_FMT },
    { header: 'Tồn kho', value: (r) => r.stock, width: 12, numFmt: QTY_FMT },
    { header: 'SL còn phải cấp', value: (r) => r.remaining, width: 16, numFmt: QTY_FMT },
    { header: 'Trạng thái', value: (r) => r.status, width: 20 },
  ], summaryRows)

  // 11. Kiểm soát sơn at `to` (R8-VT-3): each leaf step with a system, then the leaf's Cộng row (KL cells blank,
  // its weighted LF lý thuyết); LF thực tế may be negative.
  const doneByStep = new Map<string, number>()
  for (const leaf of at.leaves.values()) for (const sp of leaf.stages) doneByStep.set(sp.stage.id, sp.cumulativeAreaM2)
  const nodeById = new Map(leafList.map((n) => [n.item.id, n]))
  const paintRows: PaintRow[] = paintControl({
    nodes: f.nodes, steps: data.steps, systems: extra.systems, materials: extra.materials, issues: extra.issues,
    doneByStep, leafArea, warnPct: pkg.warnPct, upTo: to,
  }).flatMap((leaf) => {
    const node = nodeById.get(leaf.itemId) as GtItemNode
    return [
      ...leaf.rows.map((r): PaintRow => ({
        label: itemLabel(node), step: r.stepName, paint: r.paintName, builtM2: r.builtM2, doneM2: r.doneM2,
        requiredL: r.requiredL,
        theoreticalL: r.theoreticalL, issuedL: r.issuedL, lfTheory: r.lfTheory, lfActual: r.lfActual, deltaL: r.deltaL,
        status: r.status, total: false,
      })),
      {
        label: `Cộng ${itemLabel(node)}`, step: null, paint: null, builtM2: null, doneM2: null,
        requiredL: leaf.total.requiredL, theoreticalL: leaf.total.theoreticalL, issuedL: leaf.total.issuedL,
        lfTheory: leaf.total.lfTheory, lfActual: leaf.total.lfActual,
        deltaL: leaf.total.deltaL, status: leaf.total.status, total: true,
      },
    ]
  })
  const paintSheet = addTableSheet<PaintRow>(wb, 'Kiểm soát sơn', `Kiểm soát sơn ${asOf}`, [
    { header: 'Hạng mục', value: (r) => r.label, width: 32 },
    { header: 'Bước', value: (r) => r.step, width: 14 },
    { header: 'Sơn', value: (r) => r.paint, width: 36 },
    { header: 'KL thi công (m²)', value: (r) => r.builtM2, width: 16, numFmt: AREA_FMT },
    { header: 'KL hoàn thành (m²)', value: (r) => r.doneM2, width: 18, numFmt: AREA_FMT },
    { header: 'Lượng cần (L)', value: (r) => r.requiredL, width: 14, numFmt: QTY_FMT },
    { header: 'Lý thuyết theo KL (L)', value: (r) => r.theoreticalL, width: 20, numFmt: QTY_FMT },
    { header: 'Đã xuất (L)', value: (r) => r.issuedL, width: 12, numFmt: QTY_FMT },
    { header: 'LF lý thuyết', value: (r) => r.lfTheory, width: 12, numFmt: PERCENT_FMT },
    { header: 'LF thực tế', value: (r) => r.lfActual, width: 12, numFmt: PERCENT_FMT },
    { header: 'Chênh lượng (L)', value: (r) => r.deltaL, width: 16, numFmt: QTY_FMT },
    { header: 'Đánh giá', value: (r) => PAINT_STATUS_LABEL[r.status], width: 22 },
  ], paintRows)
  paintRows.forEach((r, i) => {
    if (r.total) paintSheet.getRow(3 + i).eachCell((cell) => { cell.font = { bold: true } })
  })

  // 12. Thinner at `to`: per leaf and thinner, then the package («Cả gói», «Chung cả gói» issues included).
  const thinner = thinnerControl({
    nodes: f.nodes, systems: extra.systems, materials: extra.materials, issues: extra.issues, pkg, upTo: to,
  })
  const thinnerRows: ThinnerSheetRow[] = [...thinner.leaf, ...thinner.package].map((r) => ({
    label: r.itemId === null ? 'Cả gói' : itemLabel(nodeById.get(r.itemId) as GtItemNode),
    thinner: materialById.get(r.thinnerId)?.name ?? '',
    paintL: r.paintIssuedL,
    thinnerL: r.thinnerIssuedL,
    ratio: r.ratio,
    norm: r.normPct / 100,
    points: r.ratio === null ? null : r.ratio * 100 - r.normPct,
    status: THINNER_STATUS_LABEL[r.status],
  }))
  addTableSheet<ThinnerSheetRow>(wb, 'Thinner', `Thinner ${asOf}`, [
    { header: 'Hạng mục', value: (r) => r.label, width: 32 },
    { header: 'Thinner', value: (r) => r.thinner, width: 16 },
    { header: 'Sơn đã xuất (L)', value: (r) => r.paintL, width: 16, numFmt: QTY_FMT },
    { header: 'Thinner đã xuất (L)', value: (r) => r.thinnerL, width: 18, numFmt: QTY_FMT },
    { header: 'Thinner / sơn thực tế (%)', value: (r) => r.ratio, width: 22, numFmt: PERCENT_FMT },
    { header: 'Định mức (%)', value: (r) => r.norm, width: 14, numFmt: PERCENT_FMT },
    { header: 'Chênh (điểm %)', value: (r) => r.points, width: 16, numFmt: POINTS_FMT },
    { header: 'Đánh giá', value: (r) => r.status, width: 24 },
  ], thinnerRows)

  // 13. Zone as of `to`.
  addTableSheet<ZoneRow>(wb, 'Zone', `Zone ${asOf}`, ZONE_COLUMNS, zoneRows({ ...data, states: statesAsOf(data, to) }, at))
}
