import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { useTypeScale } from '../../../components/typeScale'
import { formatAreaM2, formatPercent } from '../../../lib/format'
import { palette, space } from '../../../theme'
import type { PlanListRow } from './planView'

/**
 * «Kế hoạch» (R8-PROG-1 d): the plan zones drawn on the drawing, in the rail
 * under Thông tin nhanh as on the GS deck (RV7-8). A row -- colour dot, name,
 * step, dates, done / planned m², % -- opens the plan zone (`onOpen`).
 */
export function PlanListCard({ rows, onOpen }: { rows: PlanListRow[]; onOpen: (row: PlanListRow) => void }) {
  const type = useTypeScale()
  return (
    <div data-testid="gt-plan-list">
      <SectionCard title="Kế hoạch">
        {rows.length === 0
          ? <EmptyState title="Chưa có zone kế hoạch" />
          : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: space.xs, margin: `0 -${space.sm}px` }}>
              {rows.map((r) => (
                <button
                  key={r.planZone.id}
                  type="button"
                  onClick={() => onOpen(r)}
                  style={{
                    display: 'flex', flexDirection: 'column', gap: 2, width: '100%', minWidth: 0,
                    padding: `${space.sm}px`, border: 0, borderRadius: 8, background: 'transparent',
                    textAlign: 'left', cursor: 'pointer', color: 'inherit', font: 'inherit',
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: space.sm, width: '100%', minWidth: 0 }}>
                    <span
                      aria-hidden
                      data-color={r.color}
                      style={{ width: 12, height: 12, borderRadius: '50%', flex: 'none', background: r.color }}
                    />
                    <span style={{ ...type.body, minWidth: 0, overflowWrap: 'anywhere' }}>{r.planZone.name}</span>
                    <span style={{ ...type.bodyStrong, marginLeft: 'auto', flex: 'none' }}>{formatPercent(r.progress)}</span>
                  </span>
                  <span
                    style={{
                      display: 'flex', flexWrap: 'wrap', columnGap: space.sm, paddingLeft: 12 + space.sm,
                      ...type.caption, color: palette.textSecondary,
                    }}
                  >
                    <span>{r.stepName}</span>
                    <span>{r.range}</span>
                    <span style={{ marginLeft: 'auto', whiteSpace: 'nowrap' }}>
                      {`${formatAreaM2(r.doneM2)} / ${formatAreaM2(r.planM2)} m²`}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
      </SectionCard>
    </div>
  )
}
