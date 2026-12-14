import { GT_MSG } from '../../domain/goithau/messages'
import type { GtEditorZone } from '../../domain/goithau/types'
import { callRpc } from './shared'

/**
 * The editor's save (GT-DRW-5/6, R-MERGE, CR-9): the drawing's complete new
 * zone set, keyed by id (null = new). The server refuses the whole set if a
 * zone with progress was removed, reshaped or moved to another item.
 */
export async function saveZones(
  drawingId: string,
  zones: GtEditorZone[],
): Promise<{ inserted: number; updated: number; deleted: number }> {
  const data = await callRpc<{ inserted: number; updated: number; deleted: number }>(
    'gt_save_zones',
    {
      p_drawing: drawingId,
      p_zones: zones.map((z) => ({
        id: z.id, code: z.code, x: z.x, y: z.y, w: z.w, h: z.h, area_m2: z.areaM2, area_manual: z.areaManual, item_id: z.itemId,
      })),
    },
    { unique: GT_MSG.uniqueZone },
  )
  return { inserted: Number(data.inserted), updated: Number(data.updated), deleted: Number(data.deleted) }
}
