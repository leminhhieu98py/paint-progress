import { Alert, Spin } from 'antd'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { InfoTip } from '../../../components/InfoTip'
import { SectionCard } from '../../../components/SectionCard'
import { StatCard } from '../../../components/StatCard'
import { formatMoney, formatQty, MISSING } from '../../../domain/vattu/format'
import type { DayKey } from '../../../domain/vattu/types'
import { listMonthlyFigures, type MonthlyFigures } from '../../../lib/vattuApi'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { shortMoney } from '../analytics/chartFormat'
import { budgetTotals, topUsed, trendPoints, trendRange, type BudgetRow, type BudgetTotals } from './budgetRows'

const COUNT = new Intl.NumberFormat('vi-VN')

// Recharts loads only when the strip draws its charts (plan: Recharts by dynamic import).
const VtSeriesChart = lazy(() => import('../analytics/charts').then((m) => ({ default: m.VtSeriesChart })))
const VtTopChart = lazy(() => import('../analytics/charts').then((m) => ({ default: m.VtTopChart })))
const chartFallback = <Spin style={{ display: 'block', margin: `${space.xxl}px auto` }} />

type Measure = 'budget' | 'budgetLeft' | 'requested' | 'delivered' | 'undelivered' | 'issued' | 'stock' | 'needToBuy'

const CARDS: Array<{ key: Measure; label: string }> = [
  { key: 'budget', label: 'Tổng budget' },
  { key: 'budgetLeft', label: 'Budget còn lại' },
  { key: 'requested', label: 'Đã đề xuất' },
  { key: 'delivered', label: 'Đã giao' },
  { key: 'undelivered', label: 'Chưa giao' },
  { key: 'issued', label: 'Đã cấp phát' },
  { key: 'stock', label: 'Tồn kho (dự án)' },
  { key: 'needToBuy', label: 'Nhu cầu mua thêm' },
]

/** A card's value and the line under it: a value in VND, or one material's quantity in its unit (R-UNITS). */
function cardFigure(t: BudgetTotals, key: Measure): { value: string; sub: string } {
  const n = t[key]
  if (t.mode === 'qty') return { value: formatQty(n), sub: t.unit ?? '' }
  // Without a budget value there is nothing to be left of it (B38).
  if ((key === 'budget' || key === 'budgetLeft') && t.budget === 0) return { value: MISSING, sub: 'VND' }
  return { value: shortMoney(n), sub: `${formatMoney(n)} VND` }
}

/**
 * The monthly figures of the trends' range, in one read. Keyed on the range
 * alone: a budget edit changes no request or issue, so it reads nothing again.
 */
function useMonthlyFigures(from: DayKey, to: DayKey) {
  const key = `${from}|${to}`
  const [state, setState] = useState<{ key: string; rows: MonthlyFigures[] } | null>(null)
  const [error, setError] = useState<{ key: string; message: string } | null>(null)
  useEffect(() => {
    let live = true
    listMonthlyFigures(from, to).then(
      (rows) => { if (live) setState({ key, rows }) },
      (e: unknown) => { if (live) setError({ key, message: (e as Error).message }) },
    )
    return () => {
      live = false
    }
  }, [key, from, to])
  return {
    rows: state?.key === key ? state.rows : null,
    error: error?.key === key ? error.message : null,
  }
}

/**
 * The Budget dashboard strip (VT-BUD-2) over the rows the table shows: value
 * cards -- Tổng budget, Budget còn lại, Đã đề xuất, Đã giao, Chưa giao, Đã
 * cấp phát, Tồn kho (dự án) (R − I + T, may be negative), Nhu cầu mua thêm
 * -- and the counts Vượt Budget (ALR-2,
 * B36: distinct materials, their lines beneath, B39) and Dưới ngưỡng; then
 * Top vật tư sử dụng nhiều (net, C9), Trend sử dụng (net) and Trend nhu cầu
 * mua (requested by request month). Values in VND leave unpriced materials
 * out (B38); one material shown, everything is its quantity (R-UNITS).
 */
export function BudgetDashboard({ rows, from, to, today }: {
  rows: readonly BudgetRow[]
  from: DayKey | null
  to: DayKey | null
  today: DayKey
}) {
  const phone = useFieldPhone()
  const totals = useMemo(() => budgetTotals(rows), [rows])
  const top = useMemo(() => topUsed(rows), [rows])
  const range = useMemo(() => trendRange(from, to, today), [from, to, today])
  const monthly = useMonthlyFigures(range.from, range.to)
  const error = monthly.error
  const trend = useMemo(
    () => (monthly.rows === null ? null : trendPoints(monthly.rows, range.months, rows)),
    [monthly.rows, range.months, rows],
  )
  const noUse = trend !== null && trend.every((p) => p.used === 0)
  const noRequest = trend !== null && trend.every((p) => p.requested === 0)
  const unitFact = [{ value: totals.mode === 'qty' ? (totals.unit ?? '') : 'VND' }]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: space.lg }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: phone ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fill, minmax(196px, 1fr))',
          gap: phone ? space.sm : 14,
        }}
      >
        {CARDS.map((c) => {
          const f = cardFigure(totals, c.key)
          return <StatCard key={c.key} label={c.label} value={f.value} sub={f.sub} compact={phone} />
        })}
        <StatCard
          label={(
            <span>
              Vượt Budget
              <InfoTip text="Số mã có số lượng đã cấp phát vượt số lượng đã đề xuất của dự án" />
            </span>
          )}
          value={COUNT.format(totals.overBudget.materials)}
          sub={`${COUNT.format(totals.overBudget.lines)} dòng`}
          compact={phone}
        />
        <StatCard
          label="Dưới ngưỡng"
          value={COUNT.format(totals.belowThreshold)}
          sub="mã"
          compact={phone}
        />
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: phone ? 'minmax(0, 1fr)' : 'repeat(auto-fit, minmax(360px, 1fr))',
          gap: space.lg,
          alignItems: 'start',
        }}
      >
        <SectionCard title="Top vật tư sử dụng nhiều" facts={unitFact}>
          {top.length === 0
            ? <EmptyState title="Chưa có số liệu" />
            : <Suspense fallback={chartFallback}><VtTopChart data={top} name="Sử dụng (net)" unit={totals.mode} /></Suspense>}
        </SectionCard>
        <SectionCard title="Trend sử dụng" facts={unitFact}>
          {error !== null
            ? <Alert type="error" showIcon message={error} />
            : trend === null
              ? chartFallback
              : noUse ? <EmptyState title="Chưa có số liệu" /> : (
                <Suspense fallback={chartFallback}>
                  <VtSeriesChart data={trend} series={[{ key: 'used', name: 'Sử dụng (net)' }]} unit={totals.mode} />
                </Suspense>
              )}
        </SectionCard>
        <SectionCard title="Trend nhu cầu mua" facts={unitFact}>
          {error !== null
            ? <Alert type="error" showIcon message={error} />
            : trend === null
              ? chartFallback
              : noRequest ? <EmptyState title="Chưa có số liệu" /> : (
                <Suspense fallback={chartFallback}>
                  <VtSeriesChart data={trend} series={[{ key: 'requested', name: 'Đã đề xuất' }]} unit={totals.mode} />
                </Suspense>
              )}
        </SectionCard>
      </div>
    </div>
  )
}
