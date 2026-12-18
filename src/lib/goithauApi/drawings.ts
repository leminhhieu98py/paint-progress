import type { GtDrawing } from '../../domain/goithau/types'
import type { RenderedPage } from '../pdfToPng'
import { DRAWING_COLUMNS, callRpc, drawingFromRow, readTable } from './shared'
import { copyDeckImage, gtDrawingPath, removeGtFiles, uploadGtImage } from './storage'

/**
 * Drawings of a package (GT-DRW-7, §2.4). A drawing row is created first --
 * its id names the file -- then the image is put in the bucket, then the
 * row is told about it. A failure after the row exists deletes the row and
 * the file it may have got, so no half-made drawing is left behind.
 */

export async function createDrawing(packageId: string, name: string): Promise<string> {
  return callRpc<string>('gt_create_drawing', { p_package: packageId, p_name: name })
}

/** Uploads the PNG, then records its size and origin; returns the stored path. */
export async function uploadDrawingImage(
  drawing: { id: string; packageId: string },
  png: RenderedPage,
  origin: { name: string; page: number | null },
): Promise<string> {
  await uploadGtImage(gtDrawingPath(drawing.packageId, drawing.id), png.blob)
  return callRpc<string>('gt_set_drawing_image', {
    p_drawing: drawing.id,
    p_image_w: png.width,
    p_image_h: png.height,
    p_drawing_name: origin.name,
    p_drawing_page: origin.page,
  })
}

/** Best-effort removal of a drawing that could not be completed; the caller rethrows the real error. */
async function discard(packageId: string, drawingId: string): Promise<void> {
  try {
    await deleteDrawing(drawingId)
  } catch {
    // The original failure is what the admin needs to read.
  }
  try {
    // The row may never have named its file (the image step failed), so its delete removes none.
    await removeGtFiles([gtDrawingPath(packageId, drawingId)])
  } catch {
    // As above.
  }
}

/** A new drawing with its image; returns the drawing id. */
export async function addDrawing(
  packageId: string,
  name: string,
  png: RenderedPage,
  origin: { name: string; page: number | null },
): Promise<string> {
  const id = await createDrawing(packageId, name)
  try {
    await uploadDrawingImage({ id, packageId }, png, origin)
  } catch (e) {
    await discard(packageId, id)
    throw e
  }
  return id
}

export async function renameDrawing(id: string, name: string): Promise<void> {
  await callRpc('gt_rename_drawing', { p_drawing: id, p_name: name })
}

/**
 * Deletes a drawing (refused while a zone of it has progress), then its file.
 * A refusal throws before storage is touched; a file left behind is
 * reported, not thrown. A drawing without an image has nothing to remove.
 */
export async function deleteDrawing(id: string): Promise<{ fileRemoved: boolean }> {
  const path = await callRpc<string | null>('gt_delete_drawing', { p_drawing: id })
  if (!path) return { fileRemoved: true }
  try {
    return { fileRemoved: await removeGtFiles([path]) }
  } catch {
    return { fileRemoved: false }
  }
}

/**
 * "Sao chép bản vẽ từ màn Sàn" (GT-DRW-7, R-BUCKET): a new drawing, the deck's
 * image copied into it, then `gt_copy_deck_zones`, which sets the image
 * fields and source deck from the deck row and inserts one zone per cell.
 * `gt_set_drawing_image` is NOT called: it would clear `source_deck_id`
 * (AM-8, AM-10). With a `layout` (5.0.0, CR5-16) the layout's image is
 * copied and only its cells become zones (`p_layout`); without one the call
 * is the 4.1.0 one.
 */
export async function copyDeckDrawing(
  packageId: string,
  name: string,
  deck: { id: string; imagePath: string },
  layout?: { id: string; imagePath: string },
): Promise<{ drawingId: string; zones: number }> {
  const drawingId = await createDrawing(packageId, name)
  try {
    await copyDeckImage(layout ? layout.imagePath : deck.imagePath, gtDrawingPath(packageId, drawingId))
    const args: Record<string, unknown> = { p_drawing: drawingId, p_deck: deck.id }
    if (layout) args.p_layout = layout.id
    const zones = await callRpc<number>('gt_copy_deck_zones', args)
    return { drawingId, zones }
  } catch (e) {
    await discard(packageId, drawingId)
    throw e
  }
}

/** A drawing the Sàn screen can copy as a layout (5.0.0, R8-SAN-12): it has an image and zones. */
export type GtDrawingForCopy = GtDrawing & { zones: number; zoneAreaM2: number }

/**
 * The package's drawings that `copy_gt_drawing_to_deck` accepts -- an image
 * and at least one zone -- with their zone count and Σ zone area (the new
 * layout's quantity). Two light paged reads (drawings with an image; zone
 * ids, drawing and area only), each by a total order.
 */
export async function listPackageDrawingsForCopy(packageId: string): Promise<GtDrawingForCopy[]> {
  const [drawings, zones] = await Promise.all([
    readTable('gt_drawings', DRAWING_COLUMNS, ['seq', 'id'], (q) => q
      .eq('package_id', packageId)
      .not('image_path', 'is', null)
      .not('image_w', 'is', null)
      .not('image_h', 'is', null)),
    readTable('gt_zones', 'id, drawing_id, area_m2', ['drawing_id', 'id'], (q) => q.eq('package_id', packageId)),
  ])
  const byDrawing = new Map<string, { zones: number; area: number }>()
  for (const z of zones) {
    const id = z.drawing_id as string
    const s = byDrawing.get(id) ?? { zones: 0, area: 0 }
    byDrawing.set(id, { zones: s.zones + 1, area: s.area + Number(z.area_m2) })
  }
  return drawings.map(drawingFromRow).flatMap((d) => {
    const s = byDrawing.get(d.id)
    return s ? [{ ...d, zones: s.zones, zoneAreaM2: Math.round(s.area * 1000) / 1000 }] : []
  })
}
