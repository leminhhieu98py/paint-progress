import { DatePicker, Grid, Select } from 'antd'
import dayjs from 'dayjs'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { KeyFacts, type KeyFact } from '../../../components/KeyFacts'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { endFact, formatDay, gtToday } from '../../../domain/goithau/dates'
import { packageDayRows } from '../../../domain/goithau/dayFigures'
import { forecastVsText } from '../../../domain/goithau/forecast'
import { missingDayCount, missingManpower } from '../../../domain/goithau/manpower'
import { stepsToStages } from '../../../domain/goithau/mapping'
import { convertedM2, packageProgress } from '../../../domain/goithau/progress'
import { flattenTree, itemLabel, leafNodes, siblingGroups } from '../../../domain/goithau/tree'
import type { DayKey } from '../../../domain/goithau/types'
import { zoneStatusCounts } from '../../../domain/goithau/zoneStatus'
import { loadProductivitySlice } from '../../../lib/goithauApi/manpower'
import { MISSING, formatAreaM2, formatPercent } from '../../../lib/format'
import { space } from '../../../theme'
import { StageRollupCard } from '../../gs/DeckStatsCards'
import { DeckTodayCard } from '../../gs/DeckTodayCard'
import { useFieldPhone } from '../../gs/fieldSections'
import { GT_HREF } from '../gtSections'
import { useGtPackage } from '../package/usePackageData'
import { useGtSlice } from '../package/useGtSlice'
import { leafFigures, packageForecast } from '../productivity/productivityFigures'
import { useGtCan } from '../useGtCan'
import { DrawingThumbs } from './DrawingThumbs'
import { OverviewTreeTable } from './OverviewTreeTable'

/**
 * Tổng quan (GT-VIEW-1, contract §6.9): the package's facts, its item tree,
 * the steps of one leaf cumulatively, what was done on a work day, and its
 * drawings coloured as on Tiến độ, and when the package should finish
 * (GT-FC-1). Nothing here writes; a writer of manpower also gets the way to
 * the days of progress without it (GT-FC-2). The forecast reads the Năng
 * suất slice (R3-LOAD) but no chart (R3-BUNDLE). On a laptop the leaf and
 * day cards are a rail beside the tree, as on the GS deck screen; narrower,
 * everything is one column.
 */
export function OverviewTab() {
  const { data, urls, nodes, leaves } = useGtPackage()
  const { pkg } = data
  const { can } = useGtCan(pkg)
  const writer = can('manpower')
  const phone = useFieldPhone()
  // Side cards beside the tree from xl only: at lg (1024 px with the sidebar) they leave the tree ~340 px.
  const wide = Boolean(Grid.useBreakpoint().xl)
  const fullOptions = useFullOptionsProps()
  const [today] = useState(gtToday)
  const [day, setDay] = useState<DayKey>(today)
  const [leafId, setLeafId] = useState<string | null>(null)

  const flat = useMemo(() => flattenTree(nodes), [nodes])
  const leafList = useMemo(() => leafNodes(nodes), [nodes])
  const leaf = leafList.find((n) => n.item.id === leafId) ?? leafList[0] ?? null
  const figures = leaf === null ? undefined : leaves.get(leaf.item.id)
  const dayRows = useMemo(() => packageDayRows(data, nodes, day), [data, nodes, day])
  const { data: slice, error } = useGtSlice(loadProductivitySlice)
  const forecast = useMemo(
    () => (slice === null ? null : packageForecast(leafFigures(data, nodes, leaves, slice, today), pkg.endDate)),
    [slice, data, nodes, leaves, today, pkg.endDate],
  )
  const missingDays = useMemo(
    () => (slice === null || !writer
      ? 0
      : missingDayCount(missingManpower(data, slice.hours, leafList.map((n) => n.item.id), today))),
    [slice, writer, data, leafList, today],
  )

  const facts = useMemo<Array<KeyFact | false>>(() => {
    const stt = new Map(flat.map((n) => [n.item.id, n.stt]))
    const unbalanced = siblingGroups(data.items)
      .filter((g) => !g.balanced)
      .map((g) => `${g.parentId === null ? 'Cấp 1' : stt.get(g.parentId)}: ${formatPercent(g.sum)}`)
    const zones = zoneStatusCounts(data.zones, data.states, data.steps)
    // Nothing while the slice is on its way; "-" when it could not be read.
    const finish: Array<KeyFact | false> = forecast === null
      ? [error !== null && { prefix: 'Dự kiến xong', value: MISSING }]
      : forecast.allDone
        ? [{ value: 'Đã hoàn thành' }]
        : [
          { prefix: 'Dự kiến xong', value: forecast.finishDate === null ? MISSING : formatDay(forecast.finishDate) },
          forecast.vsEndDays !== null && { value: forecastVsText(forecast.vsEndDays) },
        ]
    return [
      { prefix: 'Tiến độ gói', value: formatPercent(packageProgress(nodes, leaves)) },
      { prefix: 'm² quy đổi', value: formatAreaM2(convertedM2(leaves.values())) },
      { prefix: 'Zone đang thi công', value: String(zones.inProgress) },
      { prefix: 'Zone hoàn thành', value: String(zones.done) },
      { prefix: 'Ngày kết thúc', value: formatDay(pkg.endDate) },
      { value: endFact(pkg.endDate, today) },
      ...finish,
      unbalanced.length > 0 && { value: 'Tỉ trọng chưa đủ 100%', tone: 'warning', info: unbalanced.join('; ') },
      // A done package's leaves without area are nothing left to forecast (as ForecastCard).
      forecast !== null && !forecast.allDone && forecast.missing > 0
        && { value: `${forecast.missing} hạng mục chưa đủ dữ liệu`, tone: 'warning' },
      missingDays > 0 && {
        value: <Link to={`${GT_HREF}/${pkg.id}/nhan-luc`}>{`Chưa nhập nhân lực: ${missingDays} ngày`}</Link>,
        tone: 'warning',
      },
    ]
  }, [data, flat, nodes, leaves, pkg.endDate, pkg.id, today, forecast, error, missingDays])

  const tree = <OverviewTreeTable nodes={nodes} leaves={leaves} />
  const rollup = leaf !== null && figures !== undefined && (
    <StageRollupCard
      title="Tiến độ theo bước · cộng dồn"
      extra={(
        <Select<string>
          aria-label="Hạng mục"
          {...searchSelectProps}
          {...fullOptions}
          value={leaf.item.id}
          onChange={setLeafId}
          options={leafList.map((n) => ({ value: n.item.id, label: itemLabel(n) }))}
          style={{ width: phone ? '100%' : 200 }}
        />
      )}
      extraFill={phone}
      areaCaption="m²"
      stages={stepsToStages(data.steps.filter((s) => s.itemId === leaf.item.id))}
      stageProgress={figures.stages}
      cells={figures.cells}
      totalAreaM2={figures.areaM2}
    />
  )
  const todayCard = (
    <DeckTodayCard
      showHours={false}
      todayKey={day}
      rows={dayRows}
      title={`Thông tin nhanh — ${day === today ? 'Hôm nay' : formatDay(day)}`}
      emptyText="Chưa có cập nhật nào trong ngày này"
      extra={(
        <DatePicker
          aria-label="Ngày"
          value={dayjs(day)}
          format="DD/MM/YYYY"
          allowClear={false}
          inputReadOnly={phone}
          disabledDate={(d) => d.format('YYYY-MM-DD') > today}
          onChange={(d) => { if (d) setDay(d.format('YYYY-MM-DD')) }}
          style={{ width: 150 }}
        />
      )}
    />
  )
  const thumbs = <DrawingThumbs data={data} urls={urls} />
  const gap = wide ? space.lg : space.md

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, minWidth: 0 }}>
      <div data-testid="gt-overview-facts">
        <KeyFacts facts={facts} />
      </div>
      <div
        data-testid="gt-overview"
        style={{
          display: 'grid',
          gridTemplateColumns: wide ? 'minmax(0,1fr) minmax(320px,372px)' : 'minmax(0,1fr)',
          gap,
          alignItems: 'start',
        }}
      >
        {wide ? (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap, minWidth: 0 }}>{tree}{thumbs}</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap, minWidth: 0 }}>{rollup}{todayCard}</div>
          </>
        ) : (
          <>{tree}{rollup}{todayCard}{thumbs}</>
        )}
      </div>
    </div>
  )
}
