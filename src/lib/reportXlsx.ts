import type { Worksheet } from 'exceljs'
import { leadEfficiency, recordsWorkOnACoat } from '../domain/effort'
import { deckProgressOf, summariseDeck } from '../domain/progress'
import {
  buildEffortSheetRows, buildEventRows, buildLayoutBlocks, buildOverview, buildPlanRows, type DeckReportInput,
} from '../domain/report'
import type { Work, WorkModel } from '../domain/types'
import {
  DEFAULT_QUANTITY_LABEL, DEFAULT_UNIT, labelOfWorks, MIXED_QUANTITY_LABEL, MIXED_UNIT_SUM_TOOLTIP,
  quantityHeading, unitOfWorks,
} from '../domain/unit'
import { toVNExcelDate } from './format'

/**
 * The XLSX the client already reads, generated in the browser (spec §9).
 *
 * ExcelJS is imported dynamically and nowhere else. It is the largest dependency
 * in the tree, and the foreman's tablet must never download it: the GS screen is
 * opened on a site tether, and this button lives on an admin screen.
 *
 * `Overview`, one sheet per deck, then `Plan`.
 *
 * The per-deck images are rendered by the CALLER and handed in, not produced
 * here. Rendering needs a live canvas; keeping it out means this module and its
 * tests run anywhere, and a deck whose drawing fails to render still gets its
 * numbers rather than taking the whole export down.
 */

/** Percentages are written as real numbers with a percent format, never as
 *  pre-formatted strings: the client sorts and re-totals these columns, and a
 *  string sorts as text and sums to zero. */
const PERCENT_FORMAT = '0.00%'
const AREA_FORMAT = '#,##0.00'
const DATE_FORMAT = 'dd/mm/yyyy'
/*
  Time first, then date, matching the paperwork: on a deck the question is
  almost always "when today", and the date is the part that repeats down the
  column. The cell holds a real date (see toVNExcelDate) rather than a
  preformatted string, so sorting and filtering the column still work.
*/
const DATETIME_FORMAT = 'hh:mm:ss dd/mm/yyyy'
/** Man-hours: "3.5", "12", "0.25" -- one decimal always, a second when it carries information. */
const HOURS_FORMAT = '0.0#'
/** Mhr/m²: three places, since the customer's workbook compares 1.149 with 1.161. */
const RATIO_FORMAT = '0.000'

/** The header tint on the customer's own Dashboard sheet. Matched so the export
 *  drops into a folder of their workbooks without announcing itself. */
const HEADER_FILL = 'FFFAE2D5'

const THIN = { style: 'thin' as const, color: { argb: 'FFBFBFBF' } }

/**
 * Rules the customer's workbook follows and a bare `addRow` does not: every
 * cell ruled, the header tinted and frozen.
 *
 * Freezing is not decoration on these sheets. A deck's bay listing runs to two
 * hundred rows, and a column of numbers with the header scrolled off is a column
 * of numbers nobody can read.
 */
function dressSheet(sheet: Worksheet, headerRows: number): void {
  sheet.views = [{ state: 'frozen', ySplit: headerRows }]
  ruleSheet(sheet, (n) => n <= headerRows)
}

/** Every cell ruled; the rows `isHeader` names tinted, bold and centred. */
function ruleSheet(sheet: Worksheet, isHeader: (rowNumber: number) => boolean): void {
  sheet.eachRow({ includeEmpty: false }, (row: ReturnType<Worksheet['getRow']>, n: number) => {
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.border = { top: THIN, left: THIN, bottom: THIN, right: THIN }
      if (isHeader(n)) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } }
        cell.font = { ...cell.font, bold: true }
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
      }
    })
  })
}

/** Spec §9's disclosure of a prorated area, on a deck of one drawing or per layout block (contract §4.6). */
const PRORATED_NOTE = 'Diện tích từng ô được chia theo tỉ lệ từ tổng diện tích khai báo, không đo từ bản vẽ.'

/**
 * Zero-based columns of a deck sheet's pictures: O, right of the history's
 * last column (Ghi chú, N) -- a picture over a data column hides whatever is
 * written there -- then the pie clear of the 900 px drawing.
 */
const PICTURE_COL = 14
const PIE_COL = 30

/** A work that is on the sheet but not in P (RPT-26): shown, greyed. */
const GREY_FONT = { color: { argb: 'FF8C8C8C' } }
/**
 * The fixed columns of an Overview block, per work (RV6-37): the quantity
 * heading is the block's work's own, and `Đơn vị` sits right after it. Each
 * block is ONE work, so its unit is never in doubt.
 */
const fixedHeaders = (work: Work) => [
  'Mã', 'Sàn', 'Tỉ trọng', quantityHeading(work.quantityLabel, work.unit), 'Đơn vị',
]
const FIXED_COUNT = 5

/**
 * The quantity a scope of several works can be called (RV6-36): the shared
 * label and unit when they agree, `Số lượng` with no unit when they do not,
 * and the m² defaults when no work is in scope at all.
 */
function quantityOf(works: Work[]): { label: string; unit: string | null } {
  if (works.length === 0) return { label: DEFAULT_QUANTITY_LABEL, unit: DEFAULT_UNIT }
  const unit = unitOfWorks(works)
  if (unit === null) return { label: MIXED_QUANTITY_LABEL, unit: null }
  return { label: labelOfWorks(works) ?? MIXED_QUANTITY_LABEL, unit }
}

/**
 * An ISO date-only string as a cell Excel can sort and filter.
 *
 * Anchored at LOCAL NOON, not midnight. ExcelJS converts a Date through the
 * host's offset, and a midnight date east or west of UTC lands on the day
 * before or after -- the same trap domain/plan.ts carries a warning about, one
 * layer down. Noon survives any offset the world actually uses.
 */
function dateCell(iso: string | null): Date | null {
  if (!iso) return null
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d, 12, 0, 0)
}

/** PNG data URLs for one deck, produced by the caller. Either may be null: a
 *  deck with no drawing has no snapshot to take, and a render that failed must
 *  not cost the deck its numbers. */
export interface DeckImages {
  drawingPng: string | null
  piePng: string | null
  /**
   * The drawing's height divided by its width.
   *
   * Excel sizes a picture from the box it is given, so a fixed box stretches
   * every sheet that is not that shape -- the old 520x380 squashed a portrait
   * deck and stretched a landscape one, on the image someone matches against
   * the paper drawing in their hand. The caller knows the real dimensions
   * (`decks.image_w` / `image_h`); this carries them the one number the sizing
   * needs. Absent falls back to a fixed box, so a caller that cannot work it
   * out still gets a picture.
   */
  drawingAspect?: number | null
  /**
   * A deck of several drawings (R8-SAN-13): one drawing and one pie per
   * layout, in seq order, each under a title naming it. When present the
   * deck-level pictures above are not used.
   */
  layouts?: LayoutImages[]
}

/** One layout's pictures, as `DeckImages` carries them for a deck of several drawings. */
export interface LayoutImages {
  layoutId: string
  name: string
  drawingPng: string | null
  piePng: string | null
  drawingAspect?: number | null
}

export interface PlanImage {
  deckName: string
  workName: string
  lastStageName: string
  /** Base64 PNG without the data-URL prefix. */
  png: string
  /** Height over width, so the sheet keeps the drawing's shape. */
  aspect: number
}

export interface ReportInput {
  projectName: string
  projectCode: string
  /**
   * Every work of the project: the bays works with their decks, coats and
   * states, the manual ones with their figure. The Overview is built from
   * these and nothing else, so its blocks are the screens' own numbers.
   */
  works: WorkModel[]
  /** Every deck once, in seq order, with what only its own sheet needs. */
  decks: DeckReportInput[]
  /** Keyed by deck id. Absent entries simply mean no pictures on that sheet. */
  images?: Record<string, DeckImages>
  /**
   * Layout pictures under the Plan table (Feedback Rv2, item 10), one per
   * (deck, work) with a plan, in the order the caller wants them listed.
   * Rendered by the caller like `images`; a pair whose render failed is simply
   * left out of this list.
   */
  planImages?: PlanImage[]
  /**
   * 'deck' is the tablet's export of the one deck tab it has open (Feedback
   * Rv1, item 6) and carries no Overview sheet: one row at 100% weight headed
   * "TỔNG DỰ ÁN" would be a project total that does not exist. Default
   * 'project' -- the admin's, every deck, with the Overview.
   */
  scope?: 'project' | 'deck'
}

/**
 * Excel forbids `[ ] : * ? / \` in a sheet name and caps it at 31 characters,
 * and it silently refuses a workbook with two sheets of one name. A deck code is
 * short and unique within a project, so collisions are near-impossible -- but a
 * report that throws on a deck called `A/B` is worse than one that calls it
 * `A-B`, and a numeric suffix costs nothing.
 */
export function sheetNameFor(code: string, taken: Set<string>): string {
  const cleaned = (code.replace(/[[\]:*?/\\]/g, '-').trim() || 'Deck').slice(0, 31)
  let name = cleaned
  let n = 2
  while (taken.has(name)) {
    const suffix = ` (${n})`
    name = cleaned.slice(0, 31 - suffix.length) + suffix
    n += 1
  }
  taken.add(name)
  return name
}

export async function buildReportWorkbook(input: ReportInput): Promise<Blob> {
  const { Workbook } = await import('exceljs')
  const wb = new Workbook()
  wb.creator = 'paint-progress'

  const overview = wb.addWorksheet('Overview')
  const { blocks, manual, total } = buildOverview(input.works)
  const headerRows = new Set<number>()
  let widestBlock = 0

  /**
   * One block per bays work (RPT-26): a title naming the work and its weight,
   * then the customer's own three header rows -- the coat weight over each
   * stage, the stage name spanning its pair of columns, `m²` and `% Total Deck`
   * under it -- one row per participating deck, and the work's subtotal.
   *
   * Flat headers were readable and wrong for the job. This file lands in a
   * folder beside the workbook it replaces, in front of people who have read
   * that layout for months, and the weights row is not decoration -- it is the
   * only thing on the sheet that explains how `% Progress` was arrived at.
   */
  for (const block of blocks) {
    const firstStageCol = FIXED_COUNT + 1
    const progCol = FIXED_COUNT + block.stageNames.length * 2 + 1
    widestBlock = Math.max(widestBlock, block.stageNames.length)
    const counted = block.work.counts

    const title = overview.addRow([
      `${block.work.name} · trọng số ${counted ? formatPercentText(block.work.weight) : '—'}`
      + ` · ${counted ? 'tính vào tổng' : 'không tính vào tổng'}`,
    ])
    title.font = { bold: true, size: 12, ...(counted ? {} : GREY_FONT) }

    // The weights, each over its stage's percentage column.
    const weightRow = overview.addRow([])
    block.stageNames.forEach((name, i) => {
      const cell = weightRow.getCell(firstStageCol + i * 2 + 1)
      cell.value = block.weights[name]
      cell.numFmt = PERCENT_FORMAT
    })

    // Fixed headers, then each stage name spanning its two columns.
    const nameRow = overview.addRow([...fixedHeaders(block.work), ...block.stageNames.flatMap((n) => [n, ''])])
    nameRow.getCell(progCol).value = '% Progress'
    nameRow.getCell(progCol + 1).value = '% Remain'

    // The pair under each stage.
    const unitRow = overview.addRow(['', '', '', '', '', ...block.stageNames.flatMap(() => [block.work.unit, '% Total Deck'])])
    block.stageNames.forEach((_, i) => {
      const c = firstStageCol + i * 2
      overview.mergeCells(nameRow.number, c, nameRow.number, c + 1)
    })
    // The fixed columns and the two totals span the name and unit rows.
    for (let c = 1; c <= FIXED_COUNT; c += 1) overview.mergeCells(nameRow.number, c, unitRow.number, c)
    overview.mergeCells(nameRow.number, progCol, unitRow.number, progCol)
    overview.mergeCells(nameRow.number, progCol + 1, unitRow.number, progCol + 1)
    unitRow.height = 28
    for (const n of [title.number, weightRow.number, nameRow.number, unitRow.number]) headerRows.add(n)

    for (const row of [...block.rows, block.subtotal]) {
      const values: (string | number | null)[] = [
        row.code, row.name, row.share, row.totalAreaM2, block.work.unit,
      ]
      for (const name of block.stageNames) {
        // Absent, not zero. A stage this deck does not declare leaves the cell
        // EMPTY -- to somebody pricing the work, 0 says "in the spec, none done"
        // and blank says "not in this deck's spec at all".
        const has = name in row.stageAreaM2
        values.push(has ? row.stageAreaM2[name] : null)
        values.push(has ? row.stageRatio[name] : null)
      }
      values.push(row.progress, row.remain)
      const added = overview.addRow(values)
      added.getCell(3).numFmt = PERCENT_FORMAT
      added.getCell(4).numFmt = AREA_FORMAT
      for (let i = 0; i < block.stageNames.length; i += 1) {
        added.getCell(firstStageCol + i * 2).numFmt = AREA_FORMAT
        added.getCell(firstStageCol + i * 2 + 1).numFmt = PERCENT_FORMAT
      }
      added.getCell(progCol).numFmt = PERCENT_FORMAT
      added.getCell(progCol + 1).numFmt = PERCENT_FORMAT
      if (row.isTotal || !counted) added.font = { bold: row.isTotal, ...(counted ? {} : GREY_FONT) }
    }
    overview.addRow([])
  }

  /**
   * The works that are in P but on no deck -- chứng từ, xà lan -- and P
   * itself. A work that does not count is still listed, greyed, so the sheet
   * says what is tracked and what the total is made of; the weights of the
   * counted works are what sums to one.
   */
  const worksHeader = overview.addRow(['', 'Công việc', 'Trọng số', 'Loại', '% Progress'])
  headerRows.add(worksHeader.number)
  for (const m of manual) {
    const row = overview.addRow([
      '',
      m.work.name,
      m.work.counts ? m.work.weight : '—',
      m.work.counts ? 'Nhập tay' : 'Không tính vào tổng',
      m.progress,
    ])
    if (m.work.counts) row.getCell(3).numFmt = PERCENT_FORMAT
    else row.font = { ...GREY_FONT }
    row.getCell(5).numFmt = PERCENT_FORMAT
  }
  const totalRow = overview.addRow([
    '',
    'TỔNG DỰ ÁN',
    input.works.filter((w) => w.work.counts).reduce((sum, w) => sum + w.work.weight, 0),
    '',
    total.progress,
  ])
  totalRow.font = { bold: true }
  totalRow.getCell(3).numFmt = PERCENT_FORMAT
  totalRow.getCell(5).numFmt = PERCENT_FORMAT

  overview.getColumn(1).width = 10
  overview.getColumn(2).width = 24
  overview.getColumn(3).width = 12
  overview.getColumn(4).width = 18
  overview.getColumn(5).width = 9
  for (let i = 0; i < widestBlock; i += 1) {
    overview.getColumn(FIXED_COUNT + 1 + i * 2).width = 14
    overview.getColumn(FIXED_COUNT + 2 + i * 2).width = 13
  }
  overview.getColumn(FIXED_COUNT + widestBlock * 2 + 1).width = 12
  overview.getColumn(FIXED_COUNT + widestBlock * 2 + 2).width = 12
  // No frozen band: the header repeats per block, so there is no one row to
  // pin. Rules and tints as before.
  ruleSheet(overview, (n) => headerRows.has(n))
  // Built and then dropped for a single-deck export, rather than skipped: the
  // blocks are computed above either way, and one path through this function
  // is worth an Overview that is never written out.
  if (input.scope === 'deck') wb.removeWorksheet(overview.id)

  // One sheet per deck, between Overview and Plan: the row-level evidence
  // behind the figures above, in the order the decks are laid out on the
  // platform.
  /**
   * Event, plan and effort rows carry the work's NAME (denormalised on the
   * event so a deleted work's history survives); its unit is looked up here.
   * A name no work has any more reads m², as every work did before 0036.
   */
  const workByName = new Map(input.works.map((m) => [m.work.name, m.work]))
  const unitOfWorkName = (name: string | null | undefined): string =>
    (name ? workByName.get(name)?.unit : undefined) ?? DEFAULT_UNIT
  const baysWorks = input.works.filter((m) => m.work.kind === 'bays').map((m) => m.work)

  const taken = new Set<string>(['Overview', 'Plan'])
  for (const entry of input.decks) {
    const sheet = wb.addWorksheet(sheetNameFor(entry.deck.code, taken))

    // The deck's quantity is its works' (RV6-36): one unit when they agree,
    // `Số lượng` with none when they do not, m² for a deck in no work yet.
    const deckWorks = input.works
      .filter((m) => m.work.kind === 'bays' && m.decks.some((d) => d.deck.id === entry.deck.id))
      .map((m) => m.work)
    const deckQuantity = quantityOf(deckWorks)
    const deckHeading = deckQuantity.unit === null
      ? deckQuantity.label
      : quantityHeading(deckQuantity.label, deckQuantity.unit)

    sheet.addRow([entry.deck.name, `${entry.deck.code}`])
    sheet.getRow(1).font = { bold: true, size: 14 }
    sheet.addRow([
      deckQuantity.unit === null ? `${deckQuantity.label} sàn` : `${deckQuantity.label} sàn (${deckQuantity.unit})`,
      entry.deck.totalAreaM2,
    ])
    sheet.getCell('B2').numFmt = AREA_FORMAT
    // A deck of several drawings carries the caption per layout block instead (§4.6).
    const layoutBlocks = buildLayoutBlocks(entry, input.works)
    if (layoutBlocks.length === 0 && entry.areaSource === 'prorated') {
      // Spec §9 requires this disclosed. A prorated area was divided out of the
      // declared total rather than measured off the drawing, and somebody
      // pricing a variation needs to know which they are looking at.
      sheet.addRow(['Ghi chú', PRORATED_NOTE])
    }
    sheet.addRow([])

    /**
     * The `Dashboard` sheet's rows, once per work the deck is in (RPT-27):
     * the deck's weight in that work, then its coats with m², % Total Deck and
     * % Progress. Then, when there are several, the deck's tổng hợp -- with one
     * work the deck figure IS the work's, and a line repeating it is a second
     * number to keep in step for nothing.
     */
    const views = input.works
      .filter((m) => m.work.kind === 'bays')
      .flatMap((m) => {
        const view = m.decks.find((d) => d.deck.id === entry.deck.id)
        return view ? [{ work: m.work, view }] : []
      })
    if (views.length === 0) {
      sheet.addRow(['Sàn này chưa thuộc công việc nào'])
      sheet.lastRow!.font = { italic: true, ...GREY_FONT }
      sheet.addRow([])
    }
    /** One work's spec block: its weight row, the coats, m², % Total Deck and % Progress. */
    const specBlock = (
      work: Work, weightLabel: string, weight: number,
      stages: { stage: { name: string }; cumulativeAreaM2: number; ratio: number }[], progress: number,
    ) => {
      const title = sheet.addRow(['Công việc', work.name, weightLabel, weight])
      title.font = { bold: true }
      title.getCell(4).numFmt = PERCENT_FORMAT
      sheet.addRow(['', ...stages.map((sp) => sp.stage.name)])
      sheet.lastRow!.font = { bold: true }
      const areaRow = sheet.addRow([work.unit, ...stages.map((sp) => sp.cumulativeAreaM2)])
      const ratioRow = sheet.addRow(['% Total Deck', ...stages.map((sp) => sp.ratio)])
      for (let i = 2; i <= stages.length + 1; i += 1) {
        areaRow.getCell(i).numFmt = AREA_FORMAT
        ratioRow.getCell(i).numFmt = PERCENT_FORMAT
      }
      sheet.addRow(['% Progress', progress]).getCell(2).numFmt = PERCENT_FORMAT
      sheet.addRow([])
    }
    for (const { work, view } of views) {
      // The work's layout weights (R8-SAN-6): the deck's % is weighted, its m² summed.
      const progress = deckProgressOf(view)
      specBlock(work, 'Trọng số sàn', view.weight, progress.stages, progress.progress)
    }
    if (views.length > 1) {
      const summary = summariseDeck(entry.deck.id, input.works)
      const row = sheet.addRow(['% Progress sàn · tổng hợp', summary.progress])
      row.font = { bold: true }
      row.getCell(2).numFmt = PERCENT_FORMAT
      sheet.addRow([])
    }

    /**
     * A deck of several drawings (R8-SAN-13): one block per layout, titled
     * with its name, its quantity and the «prorated» caption by the layout
     * rule (§4.6), then per work its weight w_L and its own figures -- the
     * P_L the deck % above is weighted from.
     */
    for (const block of layoutBlocks) {
      const title = sheet.addRow(['Bản vẽ', block.name])
      title.font = { bold: true }
      const qty = sheet.addRow([
        deckQuantity.unit === null ? `${deckQuantity.label} bản vẽ` : `${deckQuantity.label} bản vẽ (${deckQuantity.unit})`,
        block.totalQty,
      ])
      qty.getCell(2).numFmt = AREA_FORMAT
      if (block.prorated) sheet.addRow(['Ghi chú', PRORATED_NOTE])
      sheet.addRow([])
      for (const figures of block.works) {
        specBlock(figures.work, 'Tỷ trọng bản vẽ', figures.weight, figures.stages, figures.progress)
      }
    }

    // One row per stage change, not per bay (Feedback Rv1, item 8): "100 ô,
    // full 4 lớp = 400 hàng". The note rides on the row of the change it
    // explains, which is the whole reason it can be a single column. The work
    // sits beside the bay: one bay moves in several works now.
    //
    // The effort (Feedback Rv2, item 11) sits between the author and the note:
    // who led, who painted, hours spent, hours lost and why. Hours are numbers
    // or genuinely empty cells -- never a zero standing in for "not recorded",
    // which is what every row before 0030 is.
    // `Đơn vị` right after the quantity (RV6-37): a bay moves in several
    // works now, and each row's unit is that of the work the change belongs to.
    const listHeader = sheet.addRow([
      'Mã ô', deckHeading, 'Đơn vị', 'Công việc', 'Công đoạn', 'Cập nhật lúc', 'Bởi',
      'Nhóm trưởng', 'Thợ chính', 'Giờ công (Mhr)', 'Giờ hao phí (Mhr)', 'Lý do hao phí',
      'Lệnh sản xuất hao phí', 'Ghi chú',
    ])
    listHeader.font = { bold: true }
    // «Mã ô» widens for «<bản vẽ> · <mã ô>» on a deck of several drawings (R8-SAN-7).
    const listWidths = [layoutBlocks.length > 0 ? 22 : 12, 15, 9, 18, 18, 22, 20, 14, 14, 14, 14, 24, 20, 40]
    listWidths.forEach((w, i) => { sheet.getColumn(i + 1).width = w })
    for (const ev of buildEventRows(entry)) {
      const row = sheet.addRow([
        ev.code, ev.areaM2, unitOfWorkName(ev.workName), ev.workName, ev.stageName,
        toVNExcelDate(ev.at) ?? '', ev.byName ?? '',
        ev.leadName, ev.painterName, ev.workHours ?? null, ev.wasteHours ?? null,
        ev.wasteReason, ev.wasteOrder, ev.note,
      ])
      row.getCell(2).numFmt = AREA_FORMAT
      row.getCell(6).numFmt = DATETIME_FORMAT
      row.getCell(10).numFmt = HOURS_FORMAT
      row.getCell(11).numFmt = HOURS_FORMAT
      row.getCell(12).alignment = { wrapText: true, vertical: 'top' }
      row.getCell(14).alignment = { wrapText: true, vertical: 'top' }
    }

    // Frozen at the listing header, and filterable: four hundred updates is a
    // list somebody scrolls looking for one bay, and a header that scrolls
    // away leaves seven unlabelled columns.
    sheet.views = [{ state: 'frozen', ySplit: listHeader.number }]

    /*
      Anchored BELOW the freeze line, not above it.

      They used to sit at row 1, inside the frozen band -- and a 380px image in
      a band a few rows tall is clipped at the split, so scrolling tore the
      drawing in half and left the ring floating over the data. Excel does not
      grow a frozen pane to fit a picture.

      Below the split and to the right of the history's columns they scroll
      with the list, are never clipped, and have the whole width of the sheet
      to be legible in: at 520px the drawing was something you had to zoom into
      to read a bay code off.
    */
    const pictures = input.images?.[entry.deck.id]
    // The filter's last row is the history's: a layout title written below it is not data.
    const listEnd = sheet.rowCount
    if (pictures?.layouts && pictures.layouts.length > 0) {
      /*
        A deck of several drawings: each layout's drawing and pie, stacked,
        each pair under a bold title naming the layout. Anchored past the
        history's columns (Ghi chú is N), so a title cell never lands on a
        row's data; the rows a picture covers are skipped by height (20 px a
        row) so the next title cannot land on it.
      */
      let titleRow = listHeader.number + 1
      for (const layout of pictures.layouts) {
        const titleCell = sheet.getRow(titleRow).getCell(PICTURE_COL + 1)
        titleCell.value = layout.name
        titleCell.font = { bold: true }
        let height = 0
        if (layout.drawingPng) {
          const id = wb.addImage({ base64: layout.drawingPng, extension: 'png' })
          const aspect = layout.drawingAspect
          const h = aspect && aspect > 0 ? Math.round(900 * aspect) : 660
          sheet.addImage(id, { tl: { col: PICTURE_COL, row: titleRow }, ext: { width: 900, height: h } })
          height = h
        }
        if (layout.piePng) {
          const id = wb.addImage({ base64: layout.piePng, extension: 'png' })
          sheet.addImage(id, { tl: { col: PIE_COL, row: titleRow }, ext: { width: 748, height: 442 } })
          height = Math.max(height, 442)
        }
        titleRow += Math.ceil(height / 20) + 2
      }
    } else if (pictures?.drawingPng) {
      const id = wb.addImage({ base64: pictures.drawingPng, extension: 'png' })
      const w = 900
      const aspect = pictures.drawingAspect
      sheet.addImage(id, {
        // Past the history (see PICTURE_COL).
        tl: { col: PICTURE_COL, row: listHeader.number },
        ext: { width: w, height: aspect && aspect > 0 ? Math.round(w * aspect) : 660 },
      })
    }
    if (pictures?.piePng) {
      const id = wb.addImage({ base64: pictures.piePng, extension: 'png' })
      sheet.addImage(id, {
        // Clear of the drawing's 900px, so the two cannot overlap however wide
        // the reader's columns are.
        tl: { col: PIE_COL, row: listHeader.number },
        // 880x520 on the canvas -- the ring plus its key. Sized to that ratio
        // so the key does not come out squashed against the wedges it names.
        ext: { width: 748, height: 442 },
      })
    }
    sheet.autoFilter = {
      from: { row: listHeader.number, column: 1 },
      to: { row: listEnd, column: 8 },
    }
    listHeader.eachCell({ includeEmpty: true }, (c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } }
    })
  }

  // Mirrors the customer's `Kế hoạch tháo GG`: where, what, unit, quantity,
  // days, the window, and a column to write in -- plus the work the coat
  // belongs to (RPT-28). `Đơn vị` is one of their columns; since 0036 it is
  // the coat's work's unit rather than a constant m² (RV6-37).
  const plan = wb.addWorksheet('Plan')
  plan.columns = [
    { header: 'Sàn', key: 'deck', width: 24 },
    { header: 'Khu vực', key: 'zone', width: 22 },
    { header: 'Công việc', key: 'work', width: 18 },
    { header: 'Công đoạn', key: 'stage', width: 20 },
    { header: 'Đơn vị', key: 'unit', width: 9 },
    { header: 'Khối lượng', key: 'area', width: 14, style: { numFmt: AREA_FORMAT } },
    { header: 'Số ngày', key: 'days', width: 10 },
    { header: 'Bắt đầu', key: 'start', width: 14, style: { numFmt: DATE_FORMAT } },
    { header: 'Kết thúc', key: 'finish', width: 14, style: { numFmt: DATE_FORMAT } },
    { header: 'Ghi chú', key: 'note', width: 28 },
  ]

  for (const row of buildPlanRows(input.decks, input.works)) {
    plan.addRow({
      deck: row.deckName,
      zone: row.zoneName,
      work: row.workName,
      stage: row.stageName,
      unit: unitOfWorkName(row.workName),
      area: row.areaM2,
      days: row.days ?? '',
      // Real dates, anchored at local noon -- see dateCell. Written as text
      // before this, which read correctly and sorted as strings, so a client
      // sorting the plan by start date got alphabetical order.
      start: dateCell(row.startDate),
      finish: dateCell(row.finishDate),
      note: '',
    })
  }

  dressSheet(plan, 1)

  /*
    The layouts, under the table: a title row naming the deck, the work and
    the coat the picture reports, then the picture across the sheet's width.
    Row height is 20px at Excel's default, so the rows the picture covers are
    skipped by height, not guessed -- a second picture landing on the first is
    the failure this arithmetic prevents.
  */
  if (input.planImages && input.planImages.length > 0) {
    let row = plan.rowCount + 3
    const width = 900
    for (const image of input.planImages) {
      const title = plan.getRow(row)
      title.getCell(1).value = `${image.deckName} · ${image.workName} · bước cuối: ${image.lastStageName}`
      title.getCell(1).font = { bold: true }
      const height = Math.round(width * image.aspect)
      const id = wb.addImage({ base64: image.png, extension: 'png' })
      plan.addImage(id, { tl: { col: 0, row }, ext: { width, height } })
      row += Math.ceil(height / 20) + 3
    }
  }

  /*
    Năng suất (Feedback Rv2, item 11): Mhr/m² per (deck, work, stage), the way
    Linh's workbook computes it. A sheet of its own rather than a block on each
    deck sheet, because those sheets freeze at the listing header and a totals
    block above it would grow the frozen band past a laptop screen -- and
    because item 13's forecast columns (m² còn lại, Mhr còn cần, số ngày) belong
    on the same row as these figures when they come. Always present, even
    empty: a manager who cannot find the sheet reads "not built yet", not
    "nothing recorded".
  */
  /*
    The sheet spans every bays work of the project, so its headings carry the
    unit only when the works share one (RV6-36): `Tổng tấn`, `Mhr/tấn`, `tấn
    còn lại`. Works of different units read `Tổng số lượng`, `Mhr/đơn vị`,
    `Số lượng còn lại`, and each stage row -- always one work's -- names its
    own unit in the `Đơn vị` column beside its figure (RV6-37).
  */
  const sheetUnit = quantityOf(baysWorks).unit
  const totalHeading = sheetUnit === null ? 'Tổng số lượng' : `Tổng ${sheetUnit}`
  const perUnitHeading = `Mhr/${sheetUnit ?? 'đơn vị'}`
  const effort = wb.addWorksheet('Năng suất')
  effort.columns = [
    { header: 'Sàn', key: 'deck', width: 24 },
    { header: 'Công việc', key: 'work', width: 18 },
    { header: 'Công đoạn', key: 'stage', width: 20 },
    { header: 'Số ngày có số liệu', key: 'days', width: 12 },
    { header: 'Tổng Mhr', key: 'hours', width: 12, style: { numFmt: HOURS_FORMAT } },
    { header: totalHeading, key: 'area', width: 12, style: { numFmt: AREA_FORMAT } },
    { header: 'Đơn vị', key: 'unit', width: 9 },
    { header: `Hiệu suất TB (${perUnitHeading})`, key: 'ratio', width: 16, style: { numFmt: RATIO_FORMAT } },
    { header: 'Mhr TB/ngày', key: 'perDay', width: 12, style: { numFmt: HOURS_FORMAT } },
    { header: 'Giờ hao phí (Mhr)', key: 'waste', width: 14, style: { numFmt: HOURS_FORMAT } },
    // Columns M-O of Linh's workbook: what is left, what it will cost and how
    // long it takes at the measured rate (Feedback Rv2, item 13).
    { header: sheetUnit === null ? 'Số lượng còn lại' : `${sheetUnit} còn lại`, key: 'remaining', width: 12, style: { numFmt: AREA_FORMAT } },
    { header: 'Mhr còn cần', key: 'needed', width: 13, style: { numFmt: HOURS_FORMAT } },
    { header: 'Số ngày cần', key: 'daysNeeded', width: 12 },
  ]
  const definition = effort.addRow({
    deck: `Hiệu suất TB là trung bình cộng của hiệu suất từng ngày (Mhr trong ngày / ${sheetUnit ?? 'số lượng'} trong ngày), `
      + 'theo cách tính trong bảng của Linh. Chỉ tính các lần cập nhật có ghi giờ công. '
      + 'Số ngày của sàn là ngày lớn nhất trong các công đoạn, không phải tổng: các công đoạn thi công song song.',
  })
  definition.getCell(1).font = GREY_FONT
  for (const row of buildEffortSheetRows(input.decks, input.works)) {
    effort.addRow({
      deck: row.deckName,
      work: row.workName,
      stage: row.stageName,
      days: row.days,
      hours: row.totalHours,
      area: row.totalAreaM2,
      unit: unitOfWorkName(row.workName),
      ratio: row.avgMhrPerM2 ?? null,
      perDay: row.avgHoursPerDay ?? null,
      waste: row.wasteHours,
      remaining: row.remainingAreaM2 ?? null,
      needed: row.mhrNeeded ?? null,
      daysNeeded: row.daysNeeded ?? null,
    })
  }

  /*
    Năng suất theo nhóm trưởng (Feedback Rv5, item 6), a second block UNDER the
    stage table rather than a sheet of its own: Linh asked for it "vào sheet
    năng suất trong file báo cáo dự án luôn ... không cần nút xuất riêng", so the
    crew figures travel inside the workbook she already hands on, and there is
    no separate download button to remember to press.

    The whole project, always (RV5-15). The Năng suất screen's Công việc / Sàn /
    date filters and its search box (RV5-11) shape what a manager is looking at
    at that moment; the workbook is the record, and a record that silently
    covers four of eleven decks is worse than no record at all. Nothing is read
    for this: `DeckReportInput` already carries the deck's `events`, so the
    block is an assembly of what the caller loaded.

    The blank-name lead is dropped for the reason the screen drops it (RV5-09):
    it is where updates that named no nhóm trưởng collect, not a crew, and it
    can carry no Mhr/m². Filtered BEFORE the length test, so a project whose
    only updates named nobody gets no empty block either.

    Events carrying no coat are dropped as well (RV5-35). RV5-32 kept the
    `Chưa bắt đầu` bucket off the stage table above by filtering on the STAGE
    dimension; this block groups by crew and has no stage row to drop, so the
    same hours came straight back in -- 370,0 Mhr against a screen reading
    366,0. Hours exist only where a coat does (Q10), and a figure in the
    workbook the customer is handed must not differ from the screen's. The
    per-deck history sheets still list every event, removals included.

    Columns 1-6 of the sheet, deliberately: the widths the stage table needs
    (Sàn 24, Công việc 18, Công đoạn 20) are the widest ones, so the block reads
    without touching them.
  */
  const leads = leadEfficiency(
    input.decks.flatMap((d) => d.events).filter(recordsWorkOnACoat),
  ).filter((row) => row.leadName !== '')
  let leadHeaderRow = 0
  if (leads.length > 0) {
    effort.addRow([])
    const title = effort.addRow(['Năng suất theo nhóm trưởng'])
    title.font = { bold: true, size: 12 }
    const header = effort.addRow([
      'Nhóm trưởng', 'Lần cập nhật', 'Tổng Mhr', totalHeading, perUnitHeading, 'Giờ hao phí',
    ])
    leadHeaderRow = header.number
    for (const row of leads) {
      const added = effort.addRow([
        row.leadName, row.updates, row.totalHours,
        // A crew's quantity is summed over every work it touched, so across
        // works of different units it is no figure at all (RV6-36): blank, and
        // the note under the block says why. Hours add up whatever the unit.
        sheetUnit === null ? null : row.totalAreaM2,
        // Empty, not zero, when the crew's updates carried no hours -- the same
        // choice the stage rows make for `avgMhrPerM2`. A 0 there reads as work
        // done for free rather than as work whose hours were never recorded.
        sheetUnit === null ? null : row.mhrPerM2 ?? null,
        row.wasteHours,
      ])
      added.getCell(3).numFmt = HOURS_FORMAT
      added.getCell(4).numFmt = AREA_FORMAT
      added.getCell(5).numFmt = RATIO_FORMAT
      added.getCell(6).numFmt = HOURS_FORMAT
    }
    if (sheetUnit === null) {
      const note = effort.addRow([MIXED_UNIT_SUM_TOOLTIP])
      note.getCell(1).font = GREY_FONT
    }
  }
  /*
    dressSheet's freeze and its tint are one row number; here they differ. The
    freeze stays on row 1 -- the stage table is the long list somebody scrolls,
    and pinning a band down to the crew block would eat the screen -- while the
    crew block's own header still has to be tinted, bold and centred, or it
    reads as data.
  */
  effort.views = [{ state: 'frozen', ySplit: 1 }]
  ruleSheet(effort, (n) => n === 1 || n === leadHeaderRow)

  const buffer = await wb.xlsx.writeBuffer()
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

/** "50,00%" for a block title -- text, since it sits inside a sentence. */
function formatPercentText(ratio: number): string {
  return `${(ratio * 100).toFixed(2).replace('.', ',')}%`
}

/** The filename the admin will be looking at in a folder of these next year. */
export function reportFileName(projectCode: string, today: string): string {
  return `tien-do-${projectCode}-${today}.xlsx`
}
