import { Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { CategoryBadge } from '../../../components/CategoryBadge'
import type { CategoryValue } from '../../../components/categoryTone'
import { EmptyState } from '../../../components/EmptyState'
import type { KeyFact } from '../../../components/KeyFacts'
import { InfoTip } from '../../../components/InfoTip'
import { SectionCard } from '../../../components/SectionCard'
import { useTablePagination } from '../../../components/tablePagination'
import { formatDay } from '../../../domain/goithau/dates'
import { forecastVsText } from '../../../domain/goithau/forecast'
import { FORECAST_BASIS_LABEL } from '../../../domain/goithau/format'
import { itemLabel } from '../../../domain/goithau/tree'
import type { DayKey } from '../../../domain/goithau/types'
import { MISSING, formatAreaM2 } from '../../../lib/format'
import { useFieldPhone } from '../../gs/fieldSections'
import { packageForecast, type GtLeafFigures } from './productivityFigures'

const BASIS_TIP = 'Giờ công: m² còn lại × giờ/m² ÷ giờ trung bình mỗi ngày. '
  + 'Tốc độ: m² còn lại ÷ m² tương ứng trung bình mỗi ngày từ ngày cập nhật đầu tiên.'

/**
 * «Dự báo hoàn thành» (GT-FC-1, GT-CALC-14): when the package finishes -- its
 * latest leaf -- against its end date, and for each leaf the m² tương ứng
 * left, how its finish is reckoned (hours, or speed when it has none), the
 * days and date, and the gap to its plan end. Leaves without data are
 * counted in amber.
 */
export function ForecastCard({ figures, endDate }: { figures: GtLeafFigures[]; endDate: DayKey }) {
  const phone = useFieldPhone()
  const pkg = packageForecast(figures, endDate)
  const pagination = useTablePagination(figures.length, figures.length)

  const facts: Array<KeyFact | false> = pkg.allDone
    ? [{ value: 'Đã hoàn thành' }]
    : [
      { prefix: 'dự kiến xong', value: pkg.finishDate === null ? MISSING : formatDay(pkg.finishDate) },
      pkg.vsEndDays !== null && { value: forecastVsText(pkg.vsEndDays) },
      pkg.missing > 0 && { value: `${pkg.missing} hạng mục chưa đủ dữ liệu`, tone: 'warning' },
    ]

  const columns: ColumnsType<GtLeafFigures> = [
    { title: 'Hạng mục', key: 'item', fixed: phone ? 'left' : undefined, render: (_v, f) => itemLabel(f.node) },
    {
      title: 'm² tương ứng còn lại', key: 'remaining', align: 'center',
      render: (_v, f) => formatAreaM2(f.forecast.remainingM2),
    },
    {
      title: <span>Cách tính<InfoTip text={BASIS_TIP} /></span>,
      key: 'basis',
      align: 'center',
      render: (_v, f) => (
        <CategoryBadge
          category="gtForecastBasis"
          value={FORECAST_BASIS_LABEL[f.forecast.basis] as CategoryValue<'gtForecastBasis'>}
        />
      ),
    },
    {
      title: 'Số ngày cần', key: 'days', align: 'center',
      render: (_v, f) => (f.forecast.daysNeeded === null ? MISSING : String(f.forecast.daysNeeded)),
    },
    { title: 'Dự kiến xong', key: 'finish', align: 'center', render: (_v, f) => formatDay(f.forecast.finishDate) },
    { title: 'Kết thúc kế hoạch', key: 'planEnd', align: 'center', render: (_v, f) => formatDay(f.forecast.planEnd) },
    {
      title: 'So với kế hoạch', key: 'vsPlan', align: 'center',
      render: (_v, f) => (f.forecast.vsPlanDays === null ? MISSING : forecastVsText(f.forecast.vsPlanDays)),
    },
  ]

  return (
    <SectionCard title="Dự báo hoàn thành" facts={facts} bodyPadding={0}>
      <Table<GtLeafFigures>
        rowKey={(f) => f.node.item.id}
        dataSource={figures}
        columns={columns}
        pagination={pagination}
        scroll={{ x: 'max-content' }}
        locale={{ emptyText: <EmptyState title="Chưa có hạng mục nào" /> }}
      />
    </SectionCard>
  )
}
