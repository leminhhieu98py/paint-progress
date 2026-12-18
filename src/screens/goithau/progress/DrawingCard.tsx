import type { ReactNode } from 'react'
import { SectionCard } from '../../../components/SectionCard'
import { space } from '../../../theme'

/**
 * The drawing of Tiến độ (R8-PROG-1, left column): its header holds the
 * drawing and hạng mục selects (`filters`, the tab's one filter bar) at the
 * left and the drawing's own controls (`actions`: «Kế hoạch» + «Bước kế
 * hoạch», «Chọn nhiều») at the right, wrapping under them when narrow; the
 * body is the canvas, or what is missing.
 */
export function DrawingCard({ filters, actions, bodyPadding, children }: {
  filters: ReactNode
  actions?: ReactNode
  /** 0 for the canvas, edge to edge; the card's default for an empty state. */
  bodyPadding?: number
  children: ReactNode
}) {
  return (
    <div data-testid="gt-drawing-card" style={{ minWidth: 0 }}>
      <SectionCard
        extraFill
        bodyPadding={bodyPadding}
        extra={(
          <div
            style={{
              display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
              gap: space.sm, width: '100%', minWidth: 0,
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: space.sm, flex: '1 1 auto', minWidth: 0 }}>
              {filters}
            </div>
            {actions !== undefined && actions !== false && (
              <div
                style={{
                  display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end',
                  gap: space.sm, marginLeft: 'auto', minWidth: 0,
                }}
              >
                {actions}
              </div>
            )}
          </div>
        )}
      >
        {children}
      </SectionCard>
    </div>
  )
}
