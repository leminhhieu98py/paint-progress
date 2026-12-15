import { IconAction } from '../../../components/IconAction'
import { useTypeScale } from '../../../components/typeScale'
import { palette, space } from '../../../theme'

export interface PlanLegendEntry {
  /** The plan zone's id. */
  id: string
  color: string
  /** «name · step · dates» (planOverlay). */
  text: string
  /** The item as the tree numbers it, when every item is shown; null otherwise. */
  itemLabel: string | null
}

/**
 * The plan zones' key under the drawing's own (GT-PLAN-4): one line per plan
 * zone shown, its outline colour and «name · step · dates»; the admin's lines
 * end with «Cập nhật cả zone kế hoạch lên lớp này» (GT-PLAN-5).
 */
export function PlanLegend({ legend, admin, onSetActual }: {
  legend: PlanLegendEntry[]
  admin: boolean
  onSetActual: (planZoneId: string) => void
}) {
  const type = useTypeScale()
  if (legend.length === 0) return null
  return (
    <div data-testid="gt-plan-legend" style={{ display: 'flex', flexDirection: 'column', gap: space.xs, minWidth: 0 }}>
      <span style={{ ...type.label }}>Kế hoạch</span>
      {legend.map((e) => (
        <div key={e.id} style={{ display: 'flex', alignItems: 'center', gap: space.sm, minWidth: 0 }}>
          <span aria-hidden style={{ width: 12, height: 12, borderRadius: '50%', flex: 'none', background: e.color }} />
          <span style={{ ...type.caption, color: palette.textSecondary, flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere' }}>
            {e.itemLabel === null ? e.text : `${e.text} · ${e.itemLabel}`}
          </span>
          {admin && (
            <IconAction verb="setActual" label="Cập nhật cả zone kế hoạch lên lớp này" onClick={() => onSetActual(e.id)} />
          )}
        </div>
      ))}
    </div>
  )
}
