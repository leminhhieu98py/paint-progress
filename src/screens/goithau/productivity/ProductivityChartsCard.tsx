import { useMemo } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import type { DayKey, GtPackageData } from '../../../domain/goithau/types'
import { palette, space } from '../../../theme'
import { EfficiencyLineChart, HoursBarChart } from '../../dashboard/charts'
import { hoursChartRows, scopeTrend, type GtLeafFigures } from './productivityFigures'

/**
 * «Giờ công và năng suất theo ngày» (GT-PROD-1, R3-TREND, CR3-17): the
 * scope's direct hours per day as bars with its waste stacked on them
 * (R8-WASTE-3, `showWaste`), and its cumulative giờ/m² tương ứng as a line, on
 * two charts, from its first hours or event day to today. `figures` are the
 * scope's leaves; the line leaves waste out.
 */
export function ProductivityChartsCard({ data, figures, name, today }: {
  /** The package's events, for the waste of the scope's leaves. */
  data: Pick<GtPackageData, 'zoneEvents' | 'pctEvents'>
  figures: GtLeafFigures[]
  /** «Cả gói» or the item's label: the card's scope and the line's name. */
  name: string
  today: DayKey
}) {
  const trend = useMemo(() => scopeTrend(figures, today), [figures, today])
  const bars = useMemo(
    () => (trend === null ? [] : hoursChartRows(trend, data, new Set(figures.map((f) => f.node.item.id)))),
    [trend, data, figures],
  )
  return (
    <SectionCard title={`Giờ công và năng suất theo ngày · ${name}`}>
      {trend === null ? <EmptyState title="Chưa có giờ công trực tiếp" /> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: space.lg }}>
          <HoursBarChart showWaste data={bars} />
          <EfficiencyLineChart
            data={trend.map((d) => ({ day: d.day, [name]: d.ratio }))}
            stages={[{ name, color: palette.categorical[0] }]}
            unit="m² tương ứng"
          />
        </div>
      )}
    </SectionCard>
  )
}
