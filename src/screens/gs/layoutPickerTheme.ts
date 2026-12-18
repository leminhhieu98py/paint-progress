import type { ThemeConfig } from 'antd'

/** A thumb's tap target on a phone. */
const TOUCH_ITEM_HEIGHT = 48
/** antd's default track padding, kept explicit: the item height is controlHeight − 2 × it. */
const TRACK_PADDING = 2

/**
 * The picker's own theme: on a phone each item is a 48 px tap target (antd
 * sizes an item at controlHeight − 2 × trackPadding). Local to the picker,
 * so the field theme's one control height stays as it is.
 */
export function layoutPickerTheme(touch: boolean): ThemeConfig {
  if (!touch) return {}
  return {
    components: {
      Segmented: { controlHeight: TOUCH_ITEM_HEIGHT + 2 * TRACK_PADDING, trackPadding: TRACK_PADDING },
    },
  }
}
