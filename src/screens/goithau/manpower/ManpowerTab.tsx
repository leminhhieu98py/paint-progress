import { Button, Select, Spin } from 'antd'
import dayjs from 'dayjs'
import { lazy, Suspense, useMemo, useState } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { FilterSheet } from '../../../components/FilterSheet'
import { PhoneRangePicker } from '../../../components/PhoneRangePicker'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { canEditEntry, gtToday, workDateWindow } from '../../../domain/goithau/dates'
import { SHIFT_LABEL } from '../../../domain/goithau/format'
import { missingManpower } from '../../../domain/goithau/manpower'
import { itemLabel, leafNodes } from '../../../domain/goithau/tree'
import type { DayKey, GtShift } from '../../../domain/goithau/types'
import { loadManpowerSlice } from '../../../lib/goithauApi/manpower'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtPackage } from '../package/usePackageData'
import { useGtSlice } from '../package/useGtSlice'
import { useGtCan } from '../useGtCan'
import type { GtManpowerChartFilter } from './GtManpowerChartCard'
import { ManpowerEntryCard, type ManpowerRequest } from './ManpowerEntryCard'
import { ManpowerList, type ManpowerListFilter } from './ManpowerList'
import { MissingManpowerCard } from './MissingManpowerCard'

// Recharts stays in the chart's own chunk.
const GtManpowerChartCard = lazy(() => import('./GtManpowerChartCard'))

const ALL = 'all'
const CHART_FILTERS: GtManpowerChartFilter[] = ['item', 'shift', 'kind']
const LOG_FILTERS = 'Bộ lọc nhật ký'

const loading = <Spin style={{ display: 'block', margin: `${space.xl}px auto` }} />

/**
 * Nhân lực (R8-MP-1, GT-MP-2..4, GT-CALC-15), in this order: the chart for
 * everybody; for a writer -- the admin, a contractor or GS of an active
 * package -- «Cập nhật nhân lực», which reveals the entry card (a missing day
 * or a log edit opens it on that day and shift; «Đóng» hides it again), and the days with progress
 * but no manpower; for the admin the log, filtered by days and shift from its
 * own card header. The roles, saved days and direct hours are this tab's own
 * read (R3-LOAD), made only for a role that has something to show from it.
 */
export function ManpowerTab() {
  const { data, nodes } = useGtPackage()
  const { pkg } = data
  const { isAdmin, can } = useGtCan(pkg)
  const writer = can('manpower')
  const showLog = can('manpowerLog')
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const [today] = useState(gtToday)
  const { data: slice, error, reload } = useGtSlice(loadManpowerSlice, writer || showLog)
  const [filter, setFilter] = useState<ManpowerListFilter>({ from: null, to: null, shift: ALL })
  const [entryOpen, setEntryOpen] = useState(false)
  const [request, setRequest] = useState<ManpowerRequest | null>(null)
  // A save in flight: no way into another sheet until it is done.
  const [entryBusy, setEntryBusy] = useState(false)
  // Bumped after a save: the chart reads its figures again.
  const [chartKey, setChartKey] = useState(0)

  const leaves = useMemo(() => leafNodes(nodes), [nodes])
  const missing = useMemo(
    () => (slice === null || !writer ? [] : missingManpower(data, slice.hours, leaves.map((n) => n.item.id), today)),
    [slice, writer, data, leaves, today],
  )
  const labelOf = useMemo(() => {
    const labels = new Map(leaves.map((n) => [n.item.id, itemLabel(n)]))
    return (itemId: string) => labels.get(itemId) ?? itemId
  }, [leaves])
  const allowed = workDateWindow({
    isAdmin, today, startDate: pkg.startDate, editWindowDays: pkg.editWindowDays, latest: null,
  })

  const open = (day: DayKey, shift: GtShift, itemId?: string) => {
    setEntryOpen(true)
    setRequest((r) => ({ day, shift, itemId, seq: (r?.seq ?? 0) + 1 }))
  }
  // Closed, the card forgets its ask: «Cập nhật nhân lực» opens it on today's day shift again.
  const close = () => {
    setEntryOpen(false)
    setRequest(null)
  }

  const chart = (
    <Suspense fallback={<SectionCard title="Nhân lực theo ngày">{loading}</SectionCard>}>
      <GtManpowerChartCard filters={CHART_FILTERS} roleOptions refreshKey={chartKey} />
    </Suspense>
  )

  let rest = null
  if (error !== null) {
    rest = <SectionCard><EmptyState tone="error" title="Không tải được dữ liệu" description={error} /></SectionCard>
  } else if (slice === null) {
    rest = writer || showLog ? <SectionCard>{loading}</SectionCard> : null
  } else {
    const w = (px: number) => (phone ? '100%' : px)
    const controls = (
      <>
        <PhoneRangePicker
          phone={phone}
          aria-label="Khoảng ngày"
          allowEmpty={[true, true]}
          format="DD/MM/YYYY"
          placeholder={['Từ ngày', 'Đến ngày']}
          inputReadOnly={phone}
          style={{ width: w(260) }}
          value={[filter.from === null ? null : dayjs(filter.from), filter.to === null ? null : dayjs(filter.to)]}
          onChange={(dates) => setFilter((f) => ({
            ...f,
            from: dates?.[0] ? dates[0].format('YYYY-MM-DD') : null,
            to: dates?.[1] ? dates[1].format('YYYY-MM-DD') : null,
          }))}
        />
        <Select<GtShift | typeof ALL>
          aria-label="Ca"
          {...searchSelectProps}
          {...fullOptions}
          value={filter.shift}
          onChange={(shift) => setFilter((f) => ({ ...f, shift }))}
          options={[
            { value: ALL, label: 'Tất cả ca' },
            { value: 'day', label: SHIFT_LABEL.day },
            { value: 'night', label: SHIFT_LABEL.night },
          ]}
          style={{ width: w(160) }}
        />
      </>
    )
    const filterCount = (filter.shift === ALL ? 0 : 1) + (filter.from !== null || filter.to !== null ? 1 : 0)
    const filterSummary = filter.shift === ALL ? 'Tất cả ca' : SHIFT_LABEL[filter.shift]
    const logFilters = slice.days.length === 0
      ? undefined
      : phone
        ? <FilterSheet label={LOG_FILTERS} count={filterCount} summary={filterSummary}>{controls}</FilterSheet>
        : (
          <div role="search" aria-label={LOG_FILTERS} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: space.md }}>
            {controls}
          </div>
        )

    rest = (
      <>
        {writer && (entryOpen
          ? (
            <ManpowerEntryCard
              roles={slice.roles}
              today={today}
              request={request}
              onSaved={() => {
                void reload()
                setChartKey((k) => k + 1)
              }}
              onBusy={setEntryBusy}
              onClose={close}
            />
          )
          : (
            <Button
              type="primary"
              onClick={() => setEntryOpen(true)}
              style={phone ? { width: '100%' } : { alignSelf: 'flex-start' }}
            >
              Cập nhật nhân lực
            </Button>
          ))}
        {writer && missing.length > 0 && (
          <MissingManpowerCard
            missing={missing}
            labelOf={labelOf}
            canOpen={(day) => day >= allowed.min && day <= allowed.max}
            locked={entryBusy}
            onOpen={(day, itemId) => open(day, 'day', itemId)}
          />
        )}
        {showLog && (
          <ManpowerList
            days={slice.days}
            filter={filter}
            roles={slice.roles}
            canEdit={(workDate) => writer && canEditEntry({
              isAdmin, today, editWindowDays: pkg.editWindowDays, workDate, pkgStatus: pkg.status,
            })}
            onEdit={open}
            locked={entryBusy}
            extra={logFilters}
          />
        )}
      </>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, minWidth: 0 }}>
      {chart}
      {rest}
    </div>
  )
}
