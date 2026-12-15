import { useMemo } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import type { DayKey } from '../../../domain/goithau/types'
import { palette, space } from '../../../theme'
import { EfficiencyLineChart, HoursBarChart } from '../../dashboard/charts'
import { scopeTrend, type GtLeafFigures } from './productivityFigures'

/**
 * «Giờ công và năng suất theo ngày» (GT-PROD-1, R3-TREND, CR3-17): the
 * scope's direct hours per day as bars (no waste: the module records none)
 * and its cumulative giờ/m² quy đổi as a line, on two charts, from its first
 * hours or event day to today. `figures` are the scope's leaves.
 */
export function ProductivityChartsCard({ figures, name, today }: {
  figures: GtLeafFigures[]
  /** «Cả gói» or the item's label: the card's scope and the line's name. */
  name: string
  today: DayKey
}) {
  const trend = useMemo(() => scopeTrend(figures, today), [figures, today])
  return (
    <SectionCard title={`Giờ công và năng suất theo ngày · ${name}`}>
      {trend === null ? <EmptyState title="Chưa có giờ công trực tiếp" /> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: space.lg }}>
          <HoursBarChart showWaste={false} data={trend.map((d) => ({ day: d.day, hours: d.hours, wasteHours: null }))} />
          <EfficiencyLineChart
            data={trend.map((d) => ({ day: d.day, [name]: d.ratio }))}
            stages={[{ name, color: palette.categorical[0] }]}
            unit="m² quy đổi"
          />
        </div>
      )}
    </SectionCard>
  )
}
