import { CategoryBadge } from '../../../components/CategoryBadge'
import { useTypeScale } from '../../../components/typeScale'
import { NOT_STARTED_COLOR, NOT_STARTED_LABEL } from '../../../domain/pieSlices'
import { ITEM_MODE_LABEL } from '../../../domain/goithau/format'
import type { GtStep } from '../../../domain/goithau/types'
import { palette, space } from '../../../theme'

export interface LegendEntry {
  itemId: string
  /** The item as the tree numbers it, "1.1.1 Structure". */
  label: string
  percent: boolean
  /** The item's steps, in seq order. */
  steps: GtStep[]
}

function Swatch({ color, name }: { color: string; name: string }) {
  const type = useTypeScale()
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
      <span aria-hidden style={{ width: 12, height: 12, borderRadius: '50%', flex: 'none', background: color }} />
      <span style={{ ...type.caption, color: palette.textSecondary }}>{name}</span>
    </span>
  )
}

/**
 * The drawing's key (GT-UPD-1), under the canvas: for each item shown, its
 * steps in order (colour and name) and «Chưa bắt đầu» for the unfilled part;
 * a percent item is marked «Theo %», since its zones are banded rather than
 * filled (GT-VIEW-3).
 */
export function ProgressLegend({ entries }: { entries: LegendEntry[] }) {
  const type = useTypeScale()
  if (entries.length === 0) return null
  return (
    <div data-testid="gt-progress-legend" style={{ display: 'flex', flexDirection: 'column', gap: space.md, minWidth: 0 }}>
      {entries.map((e) => (
        <div key={e.itemId} style={{ display: 'flex', flexDirection: 'column', gap: space.xs, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: space.sm, minWidth: 0 }}>
            <span style={{ ...type.label, overflowWrap: 'anywhere' }}>{e.label}</span>
            {e.percent && <CategoryBadge category="gtItemMode" value={ITEM_MODE_LABEL.percent as 'Theo %'} />}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: space.lg, rowGap: space.xs, minWidth: 0 }}>
            {e.steps.map((s) => <Swatch key={s.id} color={s.color} name={s.name} />)}
            <Swatch color={NOT_STARTED_COLOR} name={NOT_STARTED_LABEL} />
          </div>
        </div>
      ))}
    </div>
  )
}
