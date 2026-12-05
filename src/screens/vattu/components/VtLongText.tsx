import { MISSING } from '../../../domain/vattu/format'

/**
 * A long name in a table cell (material, asset, import line). Linh's names
 * run to 300 characters; in a `max-content` table they widened the column
 * past the screen and pushed ĐVT, quantities and prices out of sight. The
 * box caps the column's width, wraps, and stops at two lines; the whole
 * text stays in the tooltip, in Truy xuất and in the Excel export.
 */
export function VtLongText({ text, maxWidth = 320, center = false }: {
  text: string | null | undefined
  maxWidth?: number
  /** In a centred column: the capped box sits in the cell's middle, not at its left. */
  center?: boolean
}) {
  if (text === null || text === undefined || text === '') return <>{MISSING}</>
  return (
    <div
      title={text}
      style={{
        maxWidth,
        marginInline: center ? 'auto' : undefined,
        whiteSpace: 'normal',
        overflowWrap: 'anywhere',
        display: '-webkit-box',
        WebkitBoxOrient: 'vertical',
        WebkitLineClamp: 2,
        overflow: 'hidden',
      }}
    >
      {text}
    </div>
  )
}
