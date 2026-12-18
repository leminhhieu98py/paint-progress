import type { CSSProperties } from 'react'
import { formatAreaM2, formatPercent } from '../../lib/format'
import { fieldType, palette, space, type, type TypeScale } from '../../theme'

/** One layout's figures as `layoutStats` gives them, with the name it is shown under. */
export interface LayoutStatsRow {
  id: string
  name: string
  total: number
  done: number
  pct: number
}

/**
 * The figures of a deck with several drawings (R8-SAN-9, CR5-22), for the
 * work on screen: a «Bản vẽ» block per layout in view -- the picked one, or
 * each of them under «Tất cả» -- and the «Cả sàn» block. The deck's «Tiến
 * độ» is the WEIGHTED Σ w·P, not done / total, and its label says so.
 *
 * `field` is the GS screen's type scale, `admin` the deck panel's.
 */
export function LayoutStats({
  layouts, deck, unit, variant = 'field',
}: {
  layouts: readonly LayoutStatsRow[]
  deck: { total: number; done: number; pct: number }
  unit: string
  variant?: 'field' | 'admin'
}) {
  const t: TypeScale = variant === 'field' ? fieldType : type
  const qty = (x: number) => `${formatAreaM2(x)} ${unit}`
  const block = (key: string, title: string, name: string | null, rows: [string, string][]) => (
    <div key={key} data-testid="layout-stat-block" style={{ display: 'flex', flexDirection: 'column', gap: space.xs, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: space.sm, minWidth: 0 }}>
        <span style={{ ...t.label, flex: 'none' }}>{title}</span>
        {name !== null && (
          <span style={{ ...t.caption, ...ellipsis, color: palette.textSecondary, minWidth: 0 }} title={name}>
            {name}
          </span>
        )}
      </div>
      {rows.map(([label, value]) => (
        <div key={label} data-testid="layout-stat-row" style={{ display: 'flex', alignItems: 'baseline', gap: space.sm }}>
          <span style={{ ...t.body, color: palette.textTertiary }}>{label}</span>
          <span style={{ ...t.bodyStrong, marginLeft: 'auto', whiteSpace: 'nowrap' }}>{value}</span>
        </div>
      ))}
    </div>
  )
  return (
    // The deck panel is a desk screen: the blocks side by side, wrapping.
    <div
      data-testid="layout-stats"
      style={variant === 'field'
        ? { display: 'flex', flexDirection: 'column', gap: space.lg }
        : { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: space.xl }}
    >
      {layouts.map((l) => block(l.id, 'Bản vẽ', l.name, [
        ['Tổng', qty(l.total)], ['Đã làm', qty(l.done)], ['Tiến độ', formatPercent(l.pct)],
      ]))}
      {block('deck', 'Cả sàn', null, [
        ['Tổng', qty(deck.total)], ['Đã làm', qty(deck.done)], ['Tiến độ (theo tỷ trọng)', formatPercent(deck.pct)],
      ])}
    </div>
  )
}

const ellipsis: CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
