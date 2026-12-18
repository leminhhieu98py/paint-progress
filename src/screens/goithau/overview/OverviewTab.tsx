import { Select, Spin } from 'antd'
import { lazy, Suspense, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { KeyFacts, type KeyFact } from '../../../components/KeyFacts'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { endFact, formatDay, gtToday } from '../../../domain/goithau/dates'
import { packageDayRows } from '../../../domain/goithau/dayFigures'
import { forecastVsText } from '../../../domain/goithau/forecast'
import { missingDayCount, missingManpower } from '../../../domain/goithau/manpower'
import { stepsToStages } from '../../../domain/goithau/mapping'
import { packageProgress } from '../../../domain/goithau/progress'
import { flattenTree, itemLabel, leafNodes, siblingGroups } from '../../../domain/goithau/tree'
import { wasteTotals } from '../../../domain/goithau/waste'
import { loadProductivitySlice } from '../../../lib/goithauApi/manpower'
import { MISSING, formatPercent } from '../../../lib/format'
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
import { OverviewMaterials } from './OverviewMaterials'
import { OverviewTreeTable } from './OverviewTreeTable'

// Recharts lives in these chunks only (R8-OV-4): Tổng quan loads them on demand.
const GtKpiChartCard = lazy(() => import('../kpi/GtKpiChartCard'))
const GtManpowerChartCard = lazy(() => import('../manpower/GtManpowerChartCard'))

const loading = <Spin style={{ display: 'block', margin: `${space.xl}px auto` }} />

/**
 * Tổng quan (GT-VIEW-1, R8-OV): the package's facts, then its item tree with
 * giờ/m², its drawings coloured as on Tiến độ, the KPI chart (scope Cả gói /
 * hạng mục), the manpower chart (hạng mục, trực tiếp / gián tiếp) and «Bảng
 * vật tư»; in the rail the steps of one leaf cumulatively and what was done
 * today with its waste. Nothing here writes; a writer of manpower also gets
 * the way to the days of progress without it (GT-FC-2). The forecast and
 * giờ/m² read the Năng suất slice, the table the stock slice, each chart its
 * own (R3-LOAD). From 768 px the rail (30%, at least 260 px) stays beside the
 * main column and the page grows downwards (R8-OV-3); a phone has one column.
 */
export function OverviewTab() {
  const { data, urls, nodes, leaves } = useGtPackage()
  const { pkg } = data
  const { can } = useGtCan(pkg)
  const writer = can('manpower')
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const [today] = useState(gtToday)
  const [leafId, setLeafId] = useState<string | null>(null)

  const flat = useMemo(() => flattenTree(nodes), [nodes])
  const leafList = useMemo(() => leafNodes(nodes), [nodes])
  const leaf = leafList.find((n) => n.item.id === leafId) ?? leafList[0] ?? null
  const figures = leaf === null ? undefined : leaves.get(leaf.item.id)
  const dayRows = useMemo(() => packageDayRows(data, nodes, today), [data, nodes, today])
  const waste = useMemo(() => wasteTotals(data, today), [data, today])
  const { data: slice, error } = useGtSlice(loadProductivitySlice)
  const figuresByLeaf = useMemo(
    () => (slice === null ? null : leafFigures(data, nodes, leaves, slice, today)),
    [slice, data, nodes, leaves, today],
  )
  const forecast = useMemo(
    () => (figuresByLeaf === null ? null : packageForecast(figuresByLeaf, pkg.endDate)),
    [figuresByLeaf, pkg.endDate],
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

  const tree = <OverviewTreeTable nodes={nodes} leaves={leaves} figures={figuresByLeaf} />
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
  // As on Tiến độ, with its waste rows, but today only: no picker here (R8-OV-2).
  const todayCard = (
    <DeckTodayCard
      showHours={false}
      todayKey={today}
      rows={dayRows}
      wasteHours={{ day: waste.dayHours, total: waste.totalHours }}
      title="Thông tin nhanh — Hôm nay"
      emptyText="Chưa có cập nhật nào trong ngày này"
    />
  )
  const thumbs = <DrawingThumbs data={data} urls={urls} />
  const kpi = (
    <div data-testid="gt-overview-kpi" style={{ minWidth: 0 }}>
      <Suspense fallback={<SectionCard title="KPI kế hoạch so với thực hiện">{loading}</SectionCard>}>
        <GtKpiChartCard scopeSelect />
      </Suspense>
    </div>
  )
  const manpower = (
    <div data-testid="gt-overview-manpower" style={{ minWidth: 0 }}>
      <Suspense fallback={<SectionCard title="Nhân lực theo ngày">{loading}</SectionCard>}>
        <GtManpowerChartCard filters={['item', 'kind']} roleOptions={false} />
      </Suspense>
    </div>
  )
  const materials = <OverviewMaterials />
  const gap = phone ? space.md : space.lg

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, minWidth: 0 }}>
      <div data-testid="gt-overview-facts">
        <KeyFacts facts={facts} />
      </div>
      <div
        data-testid="gt-overview"
        style={{
          display: 'grid',
          gridTemplateColumns: phone ? 'minmax(0,1fr)' : 'minmax(0,1fr) minmax(260px,30%)',
          gap,
          alignItems: 'start',
        }}
      >
        {phone ? (
          <>{tree}{rollup}{todayCard}{thumbs}{kpi}{manpower}{materials}</>
        ) : (
          <>
            <div data-testid="gt-overview-main" style={{ display: 'flex', flexDirection: 'column', gap, minWidth: 0 }}>
              {tree}{thumbs}{kpi}{manpower}{materials}
            </div>
            <div data-testid="gt-overview-rail" style={{ display: 'flex', flexDirection: 'column', gap, minWidth: 0 }}>
              {rollup}{todayCard}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
