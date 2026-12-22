import { renderDeckDrawing, renderDeckPie, renderPlanDrawing } from '../canvas/deckSnapshot'
import { stagesOfLayout, type StepLists } from '../domain/layoutStages'
import { cellsOfLayout, layoutDenominator } from '../domain/layouts'
import { planImagePairs, type PlanImagePair } from '../domain/report'
import type { Cell, DeckLayout } from '../domain/types'
import { getDrawingUrl } from './decksApi'
import { listDeckEvents } from './progressApi'
import { buildReportWorkbook, type DeckImages, type PlanImage } from './reportXlsx'
import type { ProjectModel } from './workModel'
import { listDeckZones } from './zonesApi'

/**
 * Where a deck's drawings are: its layouts in seq order (5.0.0) and the
 * legacy single drawing, read only when the deck came without its layouts.
 */
export interface DeckDrawingSource {
  layouts?: DeckLayout[]
  imagePath: string | null
  imageW: number | null
  imageH: number | null
}

/** A drawing to render: its path and size, null when there is no image. */
interface DrawingRef { path: string; w: number; h: number }

const drawingOf = (d: { imagePath: string | null; imageW: number | null; imageH: number | null }): DrawingRef | null =>
  d.imagePath && d.imageW && d.imageH ? { path: d.imagePath, w: d.imageW, h: d.imageH } : null

/** The deck's one drawing: its only layout's image, or the legacy one when read without layouts. */
const singleDrawingOf = (source: DeckDrawingSource): DrawingRef | null =>
  drawingOf(source.layouts && source.layouts.length > 0 ? source.layouts[0] : source)

/** A deck in no bays work. */
const NO_STEPS: StepLists = { stages: [], layoutStages: undefined }

/** A signed URL, or null: a drawing that cannot be fetched costs only its picture. */
const urlOf = async (ref: DrawingRef | null): Promise<string | null> =>
  ref ? getDrawingUrl(ref.path).catch(() => null) : null

/**
 * The deck sheet's pictures. A deck of several drawings (R8-SAN-13): one
 * drawing and one pie per layout, in seq order, each of its own bays over its
 * own D_L, in its own steps (0065), and named for its title -- a code repeats across layouts, so one
 * picture of every bay would colour the wrong ones. A deck of one drawing:
 * the deck pictures as in 4.1.0, off its layout's image (a deck created in
 * 5.0.0 has no legacy one). Never throws for a picture; null is "none".
 */
export async function deckReportImages(
  source: DeckDrawingSource, totalAreaM2: number, cells: Cell[], steps: StepLists,
): Promise<DeckImages> {
  const layouts = [...(source.layouts ?? [])].sort((a, b) => a.seq - b.seq)
  if (layouts.length < 2) {
    const ref = singleDrawingOf(source)
    const url = await urlOf(ref)
    return {
      drawingPng: url && ref ? await renderDeckDrawing(url, ref.w, ref.h, cells, steps.stages) : null,
      piePng: renderDeckPie(totalAreaM2, cells, steps.stages),
      // The sheet sizes the picture from this. Excel stretches whatever box it
      // is given, and a fixed one squashed every deck that was not the shape
      // the box assumed.
      drawingAspect: ref ? ref.h / ref.w : null,
    }
  }
  const pictures: NonNullable<DeckImages['layouts']> = []
  for (const layout of layouts) {
    const own = cellsOfLayout({ cells, layouts }, layout.id)
    const stages = stagesOfLayout(steps, layout.id)
    const ref = drawingOf(layout)
    const url = await urlOf(ref)
    pictures.push({
      layoutId: layout.id,
      name: layout.name,
      drawingPng: url && ref ? await renderDeckDrawing(url, ref.w, ref.h, own, stages) : null,
      piePng: renderDeckPie(layoutDenominator(layout, own), own, stages),
      drawingAspect: ref ? ref.h / ref.w : null,
    })
  }
  return { drawingPng: null, piePng: null, drawingAspect: null, layouts: pictures }
}

/**
 * The Plan sheet's pictures (Feedback Rv2, item 10), sequential: each render
 * decodes a full-size drawing. A pair of a deck of several drawings is drawn
 * on its layout's image and titled «sàn · bản vẽ» (R8-SAN-13); otherwise on
 * the deck's one drawing. A pair with no image, or whose render fails, is
 * left out; the table above it is complete regardless.
 */
export async function planReportImages(
  pairs: PlanImagePair[], sourceOf: (deckId: string) => DeckDrawingSource | undefined,
): Promise<PlanImage[]> {
  const images: PlanImage[] = []
  for (const pair of pairs) {
    const source = sourceOf(pair.deckId)
    if (!source) continue
    const layout = pair.layoutId === undefined ? undefined : source.layouts?.find((l) => l.id === pair.layoutId)
    const ref = layout ? drawingOf(layout) : singleDrawingOf(source)
    const url = await urlOf(ref)
    if (!url || !ref) continue
    const png = await renderPlanDrawing(
      url, ref.w, ref.h, pair.cells, pair.stages, pair.lastStage, pair.zones, pair.zoneColors,
    )
    if (png) {
      images.push({
        deckName: pair.layoutName === undefined ? pair.deckName : `${pair.deckName} · ${pair.layoutName}`,
        workName: pair.workName,
        lastStageName: pair.lastStage.name,
        png,
        aspect: ref.h / ref.w,
      })
    }
  }
  return images
}

/**
 * The whole project's XLSX, every deck on its own sheet.
 *
 * Lifted out of the admin's decks list when the same file had to be reachable
 * from the foreman's screen (Feedback Rv4). Linh: the bosses were asking for
 * the admin build just to download a report covering every deck -- "có cách
 * nào nó tải cả sàn thì ok" -- so the button moved to them instead of the
 * screen moving to the bosses.
 *
 * Nothing here decides who may read what: RLS does. An admin's file carries
 * every deck of the project; a foreman held to one work gets that work's decks
 * and no others, because that is all `loadProjectModel` and `listDeckEvents`
 * hand back to their session.
 *
 * `userNames` is supplied by the caller: an admin resolves them through
 * `listGsUsers`, which a foreman may not call, and a foreman through
 * `coworker_names()`.
 */
export async function buildProjectReport(input: {
  projectName: string
  projectCode: string
  model: ProjectModel
  userNames: Record<string, string>
}): Promise<Blob> {
  const { model, userNames } = input

  // The deck as the first bays work that carries it sees it: the mesh for the
  // plan sheet, and the coats and states the pictures are coloured by. The
  // figures on the sheets come from the whole model, not from this.
  const viewOf = (deckId: string) => {
    for (const m of model.models) {
      if (m.work.kind !== 'bays') continue
      const view = m.decks.find((d) => d.deck.id === deckId)
      if (view) return view
    }
    return null
  }

  const decks = await Promise.all(model.decks.map(async (meta) => {
    const [zones, events] = await Promise.all([
      listDeckZones(meta.id),
      listDeckEvents(meta.id),
    ])
    return {
      deck: {
        id: meta.id, code: meta.code, name: meta.name, totalAreaM2: meta.totalAreaM2,
        cells: viewOf(meta.id)?.deck.cells ?? [],
        // The layouts name the codes, blocks and pictures of a deck of several drawings.
        ...(meta.layouts ? { layouts: meta.layouts } : {}),
      },
      areaSource: meta.areaSource,
      userNames,
      zones,
      events,
    }
  }))

  // Sequential: each render decodes a full-size drawing into a canvas, and ten
  // at once on a laptop -- let alone a tablet -- is a spike for no gain.
  const images: Record<string, DeckImages> = {}
  for (const meta of model.decks) {
    const view = viewOf(meta.id)
    images[meta.id] = await deckReportImages(meta, meta.totalAreaM2, view?.deck.cells ?? [], view ?? NO_STEPS)
  }

  // The Plan sheet's layouts (Feedback Rv2, item 10): one per (deck, work) with
  // a plan -- per (deck, layout, work) on a deck of several drawings.
  const planImages = await planReportImages(
    planImagePairs(decks, model.models), (deckId) => model.decks.find((d) => d.id === deckId),
  )

  return buildReportWorkbook({
    projectName: input.projectName,
    projectCode: input.projectCode,
    works: model.models,
    decks,
    images,
    planImages,
  })
}

/**
 * Hands a built workbook to the browser as a download.
 *
 * Shared for one reason: the revoke has to be deferred. Safari has not started
 * the download when `click()` returns, and a URL revoked synchronously gives a
 * silent zero-byte file.
 */
export function downloadWorkbook(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
