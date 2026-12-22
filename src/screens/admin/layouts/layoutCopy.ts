import type { StatusTone } from '../../../components/StatusPill'
import { sharesCeiling } from '../../../domain/layouts'
import type { DeckLayout, LayoutQtyMode } from '../../../domain/types'

/** The warning's title wherever a layout add, delete or weight edit changes the deck % (contract §5.3). */
export const WEIGHTS_CHANGE_TITLE = '% sàn sẽ thay đổi'

/** How a layout's total is split over its bays, as the screens name it (contract §5.3). */
export const QTY_MODE_LABEL: Record<LayoutQtyMode, string> = {
  area: 'Theo diện tích vẽ',
  even: 'Chia đều',
  manual: 'Nhập tay',
}

/** One colour per split (UI-03: a small fixed set reads as a badge). */
export const QTY_MODE_TONE: Record<LayoutQtyMode, StatusTone> = {
  area: 'accent',
  even: 'info',
  manual: 'slate',
}

/**
 * The split a layout's bays really follow: a layout the GS draws has every
 * bay typed (R8-RUL-2), or shares its ceiling by area, whatever mode is
 * stored.
 */
export const effectiveQtyMode = (layout: Pick<DeckLayout, 'gsEdit' | 'gsAreaSplit' | 'qtyMode'>): LayoutQtyMode => {
  if (!layout.gsEdit) return layout.qtyMode
  return sharesCeiling(layout) ? 'area' : 'manual'
}

/** What a layout's drawing came from: the file and page, or that there is none yet. */
export function drawingLabelOf(layout: Pick<DeckLayout, 'imagePath' | 'drawingName' | 'drawingPage'>): string {
  if (!layout.imagePath) return 'Chưa có ảnh'
  if (!layout.drawingName) return 'Đã có (không rõ tên tệp)'
  return `${layout.drawingName}${layout.drawingPage ? ` (trang ${layout.drawingPage})` : ''}`
}
