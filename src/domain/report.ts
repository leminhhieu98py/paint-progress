import dayjs from 'dayjs'
import { NOT_STARTED_STAGE, dailyEffort, stageEfficiency, stageOrder } from './effort'
import { deckForecast, deckQuantityOf, type DeckForecast } from './forecast'
import { zoneColorMap } from './lens'
import { everyStep, stageNameKey, stagesOfLayout } from './layoutStages'
import { cellsOfLayout, layoutCodeLabel, layoutDenominator, sharesCeiling } from './layouts'
import { computeProjectProgress, computeWorkProgress, deckProgressOf } from './progress'
import type { Cell, Deck, DeckEvent, DeckLayout, Stage, StageProgress, Work, WorkModel, Zone } from './types'

/**
 * The report's data model, and nothing about spreadsheets.
 *
 * Kept pure and separate from the ExcelJS layer for the reason spec §10 gives
 * for every number in this app: a silent bug here corrupts a document the client
 * makes payment decisions from, and a workbook is a poor thing to assert
 * against. What the sheets do is arrange these rows.
 *
 * Since 0024 progress is recorded per WORK (Sơn, Tháo giáo, ...), so the
 * Overview is one block per bays work and the deck sheet repeats its spec block
 * per work the deck is in. The figures come from the same `WorkModel` the
 * screens compute from, through the same domain functions.
 */

export interface DeckReportInput {
  /**
   * The deck and its mesh. The cells carry no state here: where a bay stands
   * is a per-work fact, and it lives in the work models handed in beside this.
   */
  deck: Deck
  zones: Zone[]
  /** Every stage change on the deck, across its works; the deck sheet lists them one per row. */
  events: DeckEvent[]
  /** Optional; defaults to 'guides'. 'prorated' is disclosed on the sheet. */
  areaSource?: 'guides' | 'prorated'
  /** Optional: user id -> display name, for the "Bởi" column. */
  userNames?: Record<string, string>
}

/** One stage change, as the deck sheet prints it. */
export interface EventRow {
  code: string
  areaM2: number
  /** The work the change belongs to, as named when it happened. */
  workName: string
  /** The coat the bay moved to, or "Chưa bắt đầu". */
  stageName: string
  at: string
  byName: string | null
  /** What the XLSX prints: the report copy if the admin wrote one, nothing if
   *  she hid it, the foreman's words otherwise. */
  note: string
  /** The effort recorded with the change (0030); blanks and nulls on rows before it. */
  leadName: string
  painterName: string
  workHours: number | null
  wasteHours: number | null
  wasteReason: string
  /** Lệnh sản xuất the lost hours were booked against (Feedback Rv4). */
  wasteOrder: string
}

export interface OverviewRow {
  code: string
  name: string
  /** D_wd: this deck's weight in the work. Σ D on the subtotal row. */
  share: number
  totalAreaM2: number
  /** Cumulative area at each stage, keyed by stage NAME. A stage this deck does
   *  not declare is ABSENT, never 0 -- see buildOverview. */
  stageAreaM2: Record<string, number>
  /** The same figures as a share of this deck's declared area. */
  stageRatio: Record<string, number>
  progress: number
  remain: number
  isTotal: boolean
}

/** One bays work on the Overview: its own stage columns, a row per deck, its P_w. */
export interface OverviewBlock {
  work: Work
  /** The union of the block's decks' coats, by name, in work order. */
  stageNames: string[]
  /** The coat weight shown over each column, from the first deck declaring the name. */
  weights: Record<string, number>
  rows: OverviewRow[]
  /** P_w = Σ D·P_wd, with the block's stage areas summed. */
  subtotal: OverviewRow
}

export interface Overview {
  blocks: OverviewBlock[]
  /** The manual works (chứng từ, xà lan, ...): a figure, no decks. */
  manual: { work: Work; progress: number }[]
  /** P over the counted works. */
  total: { progress: number; remain: number }
}

export interface PlanRow {
  deckName: string
  zoneName: string
  /** The work whose coat the zone plans; a zone is planned against a coat, and a coat belongs to a (work, deck). */
  workName: string
  stageName: string
  areaM2: number
  /** Inclusive of both ends, or null when either date is unknown. */
  days: number | null
  startDate: string | null
  finishDate: string | null
}

/**
 * The stage columns one block carries, in work order.
 *
 * A union across the decks, keyed by NAME (`stageNameKey`). A coat list belongs to a (work, deck),
 * so two decks of one work can carry different coat systems -- but the block
 * keeps one row per deck, because that is the shape the client already reads.
 * Keying on id would give two near-duplicate columns for what is plainly the
 * same coat under two rows.
 *
 * Ordered by the earliest seq any deck gives a name. Sorting by name would put
 * "Tháo giáo" first, which is the reverse of the work.
 */
export function reportStageColumns(entries: { stages: Stage[] }[]): string[] {
  const firstSeq = new Map<string, number>()
  for (const entry of entries) {
    for (const stage of entry.stages) {
      const name = stageNameKey(stage.name)
      const seen = firstSeq.get(name)
      if (seen === undefined || stage.seq < seen) firstSeq.set(name, stage.seq)
    }
  }
  return [...firstSeq.entries()]
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .map(([name]) => name)
}

/**
 * The Overview: a block per bays work, the manual works, then P (RPT-26).
 *
 * Every figure comes from `deckProgressOf`, `computeWorkProgress` and
 * `computeProjectProgress` -- the functions the screens use, the first of them
 * asserted against the customer's own spreadsheet to 1e-9 (spec §3.3). Nothing
 * is recomputed: a second implementation of P is a second thing that can
 * disagree with the screen the admin just approved.
 *
 * A stage a deck does not declare is left OUT of that deck's maps rather than
 * written as 0. To somebody pricing the work those mean different things -- 0 is
 * "in the spec, none done", absent is "not in this deck's spec at all" -- and
 * the sheet renders the difference as a blank cell.
 *
 * A work with `counts = false` still gets its block: it is real work someone
 * tracks, it is simply not in P. The sheet greys it.
 */
export function buildOverview(models: WorkModel[]): Overview {
  const blocks: OverviewBlock[] = models
    .filter((m) => m.work.kind === 'bays')
    .map((model) => {
      const stageNames = reportStageColumns(model.decks)
      const weights: Record<string, number> = {}
      for (const name of stageNames) {
        for (const entry of model.decks) {
          const stage = entry.stages.find((s) => stageNameKey(s.name) === name)
          if (stage) { weights[name] = stage.weight; break }
        }
      }

      /** Per deck, what each of its steps is counted over: the drawings that have it (0065). */
      const stageTotals: Record<string, number>[] = []
      const rows: OverviewRow[] = model.decks.map((entry) => {
        // The work's layout weights (R8-SAN-6): the deck row's % is weighted,
        // its m² summed across the layouts.
        const progress = deckProgressOf(entry)
        const stageAreaM2: Record<string, number> = {}
        const stageRatio: Record<string, number> = {}
        const totals: Record<string, number> = {}
        for (const sp of progress.stages) {
          stageAreaM2[stageNameKey(sp.stage.name)] = sp.cumulativeAreaM2
          stageRatio[stageNameKey(sp.stage.name)] = sp.ratio
          totals[stageNameKey(sp.stage.name)] = sp.totalM2 ?? entry.deck.totalAreaM2
        }
        stageTotals.push(totals)
        return {
          code: entry.deck.code,
          name: entry.deck.name,
          share: entry.weight,
          totalAreaM2: entry.deck.totalAreaM2,
          stageAreaM2,
          stageRatio,
          progress: progress.progress,
          remain: 1 - progress.progress,
          isTotal: false,
        }
      })

      // The subtotal's per-stage areas are plain sums across the block's decks:
      // an area is an area, whatever spec produced it. Its ratios divide by the
      // block's total declared area, less the drawings that lack the step on a
      // deck that has it (0065).
      const totalArea = model.decks.reduce((sum, e) => sum + e.deck.totalAreaM2, 0)
      const stageAreaM2: Record<string, number> = {}
      for (const row of rows) {
        for (const [name, area] of Object.entries(row.stageAreaM2)) {
          stageAreaM2[name] = (stageAreaM2[name] ?? 0) + area
        }
      }
      const stageRatio: Record<string, number> = {}
      for (const [name, area] of Object.entries(stageAreaM2)) {
        const total = model.decks.reduce((sum, e, i) => sum + (stageTotals[i][name] ?? e.deck.totalAreaM2), 0)
        stageRatio[name] = total === 0 ? 0 : area / total
      }
      const work = computeWorkProgress(model)

      return {
        work: model.work,
        stageNames,
        weights,
        rows,
        subtotal: {
          code: '',
          name: `Cộng · ${model.work.name}`,
          share: model.decks.reduce((sum, e) => sum + e.weight, 0),
          totalAreaM2: totalArea,
          stageAreaM2,
          stageRatio,
          progress: work.progress,
          remain: 1 - work.progress,
          isTotal: true,
        },
      }
    })

  const project = computeProjectProgress(models)
  return {
    blocks,
    manual: project.works
      .filter((w) => w.work.kind === 'manual')
      .map((w) => ({ work: w.work, progress: w.progress })),
    total: { progress: project.progress, remain: 1 - project.progress },
  }
}

/**
 * The `Kế hoạch tháo GG` sheet: every zone across every deck.
 *
 * The day count is INCLUSIVE of both ends: 1 Sep to 7 Sep is seven days on
 * site, not six. Null when either end is unknown, rather than a guess.
 *
 * Do not "fix" this to a plain difference after reading the customer's own
 * workbook. That sheet disagrees with ITSELF -- its zone rows count 15/11 to
 * 20/11 as 5 while its deck row counts 15/11 to 13/01 as 60, which is
 * inclusive -- and its author confirmed on 2026-08-28 that the zone rows are
 * the mistake and this is the count she wants.
 *
 * A zone is planned against a coat, and a coat belongs to a (work, deck), which
 * is how the row learns its work. A cell id the deck does not carry contributes
 * nothing, and a coat no work declares renders as a dash. Neither should arise
 * -- `zone_cells` and `zones.stage_id` both cascade -- but a report that throws
 * takes the whole export with it, and the admin loses the sheets that were fine.
 */
export function buildPlanRows(decks: DeckReportInput[], models: WorkModel[]): PlanRow[] {
  const coats = new Map<string, { workName: string; stageName: string }>()
  for (const model of models) {
    for (const entry of model.decks) {
      for (const stage of everyStep(entry)) {
        coats.set(stage.id, { workName: model.work.name, stageName: stage.name })
      }
    }
  }

  const rows: PlanRow[] = []
  for (const input of decks) {
    const areaById = new Map(input.deck.cells.map((c) => [c.id, c.areaM2]))
    const layoutName = multiLayoutNames(input.deck)
    for (const zone of input.zones) {
      const days = zone.startDate && zone.finishDate
        ? dayjs(zone.finishDate).diff(dayjs(zone.startDate), 'day') + 1
        : null
      const coat = coats.get(zone.stageId)
      // A zone is on one layout (R8-SAN-8): named «sàn · bản vẽ» on a deck of several.
      const onLayout = zone.layoutId === undefined ? undefined : layoutName.get(zone.layoutId)
      rows.push({
        deckName: onLayout === undefined ? input.deck.name : `${input.deck.name} · ${onLayout}`,
        zoneName: zone.name,
        workName: coat?.workName ?? '—',
        stageName: coat?.stageName ?? '—',
        areaM2: zone.cellIds.reduce((sum, id) => sum + (areaById.get(id) ?? 0), 0),
        days,
        startDate: zone.startDate,
        finishDate: zone.finishDate,
      })
    }
  }
  return rows
}

/**
 * The deck sheet's list: one row per stage change, in bay order and then in
 * the order they happened, so reading down a bay shows the steps it went
 * through -- in every work it is in. A bay nobody has touched has no row --
 * Linh, on the report: "GS cập nhật ô nào thì report có thêm 1 hàng. Không
 * thì thôi."
 *
 * The note column is where 0023's decisions land and nowhere else: the
 * admin's report copy if she wrote one, nothing if she hid the note, the
 * foreman's words otherwise. The screens never apply either.
 *
 * An unknown `updated_by` renders as the raw id rather than blank: the id is
 * still traceable in `cell_events`, and a blank would read as "nobody".
 */
export function buildEventRows(input: DeckReportInput): EventRow[] {
  // On a deck of several drawings a code is unique per layout only (R8-SAN-7):
  // rows go layout by layout (seq order) and read «<bản vẽ> · <mã ô>».
  const names = multiLayoutNames(input.deck)
  const seqOf = new Map((input.deck.layouts ?? []).map((l) => [l.id, l.seq]))
  const layoutSeq = (ev: DeckEvent) => (names.size === 0 || ev.layoutId === undefined ? 0 : seqOf.get(ev.layoutId) ?? 0)
  const codeOf = (ev: DeckEvent) => {
    const name = ev.layoutId === undefined ? undefined : names.get(ev.layoutId)
    return name === undefined ? ev.cellCode : layoutCodeLabel(name, ev.cellCode, true)
  }
  return [...input.events]
    .sort((a, b) => layoutSeq(a) - layoutSeq(b) || a.cellCode.localeCompare(b.cellCode) || a.at.localeCompare(b.at))
    .map((ev) => ({
      code: codeOf(ev),
      areaM2: ev.cellAreaM2,
      workName: ev.workName ?? '',
      stageName: ev.toStageName ?? 'Chưa bắt đầu',
      at: ev.at,
      // The id is still traceable through cell_events; a blank would read as
      // "nobody did this", which is a different and wrong claim.
      byName: ev.byId === null ? null : input.userNames?.[ev.byId] ?? ev.byId,
      note: ev.reportHidden ? '' : ev.reportNote ?? ev.note,
      leadName: ev.effort.leadName,
      painterName: ev.effort.painterName,
      workHours: ev.effort.workHours,
      wasteHours: ev.effort.wasteHours,
      wasteReason: ev.effort.wasteReason,
      wasteOrder: ev.effort.wasteOrder,
    }))
}

/**
 * One row of the Năng suất sheet (Feedback Rv2, item 11): a (deck, work,
 * stage) with the workbook's figures for it. The numbers come from
 * domain/effort.ts and nowhere else, so this sheet, the dashboard and the
 * coming forecast cannot disagree.
 */
export interface EffortSheetRow {
  deckName: string
  workName: string
  stageName: string
  days: number
  totalHours: number
  totalAreaM2: number
  avgMhrPerM2: number | null
  avgHoursPerDay: number | null
  wasteHours: number
  /** What is left of this coat on this deck (Feedback Rv2, item 13). */
  remainingAreaM2: number | null
  mhrNeeded: number | null
  daysNeeded: number | null
}

/**
 * Measured efficiency and the forecast that follows from it, per (deck, work,
 * coat) -- columns G through O of Linh's workbook on one row.
 *
 * The rows are driven by the EVENTS, not by the current coat list: a coat
 * renamed since the hours were recorded still has hours against its old name
 * and still belongs on the sheet. Such a row carries no forecast, because
 * nothing on the deck answers to that name any more.
 */
export function buildEffortSheetRows(decks: DeckReportInput[], models: WorkModel[]): EffortSheetRow[] {
  const order = stageOrder(models)
  const rows: EffortSheetRow[] = []
  for (const entry of decks) {
    const efficiency = stageEfficiency(dailyEffort(entry.events), order)
    // One forecast per work covering this deck, keyed by work name so an
    // efficiency row can find its own.
    const forecasts = new Map<string, DeckForecast>()
    for (const model of models) {
      const wd = model.decks.find((d) => d.deck.id === entry.deck.id)
      if (!wd) continue
      // m² against Σ D_L, as the screens forecast it (R8-SAN-6).
      const progress = deckProgressOf(wd)
      forecasts.set(model.work.name, deckForecast({
        totalAreaM2: deckQuantityOf(wd.deck, progress),
        stages: wd.stages,
        stageProgress: progress.stages,
        efficiency: efficiency.filter((e) => e.workName === model.work.name),
        // The sheet reports what is LEFT; whether a date is missed is a
        // question for a screen, where the reader knows what day it is.
        deadline: null,
        today: '1970-01-01',
      }))
    }
    for (const stage of efficiency) {
      // The move-back-to-nothing placeholder is not a công đoạn, and the hours
      // recorded against it are a mis-entry (Feedback Rv5, Q10: "User cập nhật
      // nhầm. Có công đoạn mới có giờ công."). Dropped here rather than in
      // `stageEfficiency` above, because `deckForecast` reads that output to
      // work out what is left. The Năng suất screen drops it at its own
      // consumers for the same reason, so the sheet and the screen agree
      // (RV5-32).
      if (stage.stageName === NOT_STARTED_STAGE) continue
      const ahead = forecasts.get(stage.workName)?.stages.find((s) => stageNameKey(s.stageName) === stageNameKey(stage.stageName))
      rows.push({
        deckName: entry.deck.name,
        ...stage,
        remainingAreaM2: ahead?.remainingAreaM2 ?? null,
        mhrNeeded: ahead?.mhrNeeded ?? null,
        daysNeeded: ahead?.daysNeeded ?? null,
      })
    }
  }
  return rows
}

/**
 * One layout picture for the Plan sheet (Feedback Rv2, item 10): a deck as one
 * of its works sees it, with the work's zones on top.
 */
export interface PlanImagePair {
  deckId: string
  workId: string
  deckName: string
  workName: string
  /**
   * The drawing pictured, on a deck of several (R8-SAN-13): its bays and its
   * zones only, on its image. Absent: the deck's one drawing, as in 4.1.0.
   */
  layoutId?: string
  layoutName?: string
  /** The last row of A3.2 for this (work, deck): the coat the picture reports. */
  lastStage: Stage
  stages: Stage[]
  /** The bays with THIS work's states. */
  cells: Cell[]
  /** The zones of this deck planned on this work's coats, in seq order. */
  zones: Zone[]
  /** Same colours as A3.4 and the GS screen: chosen, else palette off the coats. */
  zoneColors: Record<string, string>
}

/**
 * Which (deck, work) pairs get a picture: every bays work on the deck that has
 * at least one zone planned on one of its coats. A deck with a plan on Sơn
 * and none on Tháo giáo gets one picture, not two, and a deck with no plan
 * gets none -- the Plan sheet is the plan, and a picture of nothing planned
 * would only pad it. Order: decks as given, works in model order.
 */
export function planImagePairs(decks: DeckReportInput[], models: WorkModel[]): PlanImagePair[] {
  const pairs: PlanImagePair[] = []
  for (const input of decks) {
    for (const model of models) {
      if (model.work.kind !== 'bays') continue
      const entry = model.decks.find((d) => d.deck.id === input.deck.id)
      if (!entry || entry.stages.length === 0) continue
      // The zones of every drawing: each is planned on its own drawing's step.
      const steps = everyStep(entry)
      const stageIds = new Set(steps.map((st) => st.id))
      const zones = input.zones.filter((z) => stageIds.has(z.stageId))
      if (zones.length === 0) continue
      const lastOf = (stages: Stage[]) => stages.reduce((a, b) => (b.seq > a.seq ? b : a))
      const base = {
        deckId: input.deck.id,
        workId: model.work.id,
        deckName: input.deck.name,
        workName: model.work.name,
      }
      const layouts = [...(input.deck.layouts ?? [])].sort((a, b) => a.seq - b.seq)
      if (layouts.length < 2) {
        pairs.push({
          ...base,
          lastStage: lastOf(entry.stages),
          stages: entry.stages,
          cells: entry.deck.cells,
          zones,
          zoneColors: zoneColorMap(zones, entry.stages.map((st) => st.color)),
        })
        continue
      }
      // One picture per layout with a plan (R8-SAN-13). The zone colours are
      // the deck's, so a zone keeps its colour whichever picture it is on.
      const zoneColors = zoneColorMap(zones, steps.map((st) => st.color))
      for (const layout of layouts) {
        const own = zones.filter((z) => z.layoutId === layout.id)
        const stages = stagesOfLayout(entry, layout.id)
        if (own.length === 0 || stages.length === 0) continue
        pairs.push({
          ...base,
          lastStage: lastOf(stages),
          stages,
          layoutId: layout.id,
          layoutName: layout.name,
          cells: cellsOfLayout(entry.deck, layout.id),
          zones: own,
          zoneColors,
        })
      }
    }
  }
  return pairs
}

/** Layout id -> name on a deck of two or more drawings; empty for one drawing (the 4.1.0 output). */
function multiLayoutNames(deck: Deck): Map<string, string> {
  const layouts = deck.layouts ?? []
  return layouts.length < 2 ? new Map() : new Map(layouts.map((l) => [l.id, l.name]))
}

/** One work's figures on one layout, for the deck sheet's layout block. */
export interface LayoutWorkFigures {
  work: Work
  /** w_L of this work. */
  weight: number
  stages: StageProgress[]
  /** P_L. */
  progress: number
}

/** One drawing of a deck of several, as the deck sheet prints it (R8-SAN-13). */
export interface LayoutReportBlock {
  layoutId: string
  name: string
  /** D_L, the layout's quantity. */
  totalQty: number
  /**
   * The «prorated» caption (contract §4.6): the layout's bays were divided
   * out of its total -- mode area or even -- and not drawn by the GS.
   */
  prorated: boolean
  /** One per bays work containing the deck, in model order. */
  works: LayoutWorkFigures[]
}

/**
 * The deck sheet's per-layout blocks: on a deck of two or more drawings, one
 * per layout in seq order, titled with its name, with its quantity, its
 * caption rule and, per work, its weight, its coats' m² and ratios and P_L --
 * the very `LayoutProgress` the deck % is weighted from. A deck of one
 * drawing gets none: its sheet is the 4.1.0 sheet.
 */
export function buildLayoutBlocks(input: DeckReportInput, models: WorkModel[]): LayoutReportBlock[] {
  const layouts: DeckLayout[] = [...(input.deck.layouts ?? [])].sort((a, b) => a.seq - b.seq)
  if (layouts.length < 2) return []
  const perWork = models.flatMap((m) => {
    if (m.work.kind !== 'bays') return []
    const entry = m.decks.find((d) => d.deck.id === input.deck.id)
    return entry ? [{ work: m.work, progress: deckProgressOf(entry) }] : []
  })
  return layouts.map((layout) => {
    const works = perWork.flatMap(({ work, progress }) => {
      const own = progress.layouts?.find((l) => l.layoutId === layout.id)
      return own ? [{ work, weight: own.weight, stages: own.stages, progress: own.progress }] : []
    })
    return {
      layoutId: layout.id,
      name: layout.name,
      totalQty: layoutDenominator(layout, cellsOfLayout(input.deck, layout.id)),
      prorated: layout.gsEdit ? sharesCeiling(layout) : layout.qtyMode !== 'manual',
      works,
    }
  })
}
