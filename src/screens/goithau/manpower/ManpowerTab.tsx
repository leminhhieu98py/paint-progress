import { Select, Spin } from 'antd'
import dayjs from 'dayjs'
import { useMemo, useState } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { FilterBar } from '../../../components/FilterBar'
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
import { ManpowerEntryCard, type ManpowerRequest } from './ManpowerEntryCard'
import { ManpowerList, type ManpowerListFilter } from './ManpowerList'
import { MissingManpowerCard } from './MissingManpowerCard'

const ALL = 'all'

/**
 * Nhân lực (GT-MP-2..4, GT-CALC-15): the package's roles, saved days and
 * direct hours are this tab's own read (R3-LOAD). A writer -- the admin, a
 * contractor of an active package -- gets the entry form and the days with
 * progress but no manpower; everybody gets the log, filtered by days and
 * shift as the filters change.
 */
export function ManpowerTab() {
  const { data, nodes } = useGtPackage()
  const { pkg } = data
  const { isAdmin, can } = useGtCan(pkg)
  const writer = can('manpower')
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const [today] = useState(gtToday)
  const { data: slice, error, reload } = useGtSlice(loadManpowerSlice)
  const [filter, setFilter] = useState<ManpowerListFilter>({ from: null, to: null, shift: ALL })
  const [request, setRequest] = useState<ManpowerRequest | null>(null)
  // A save in flight: no way into another sheet until it is done.
  const [entryBusy, setEntryBusy] = useState(false)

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

  const open = (day: DayKey, shift: GtShift) => setRequest((r) => ({ day, shift, seq: (r?.seq ?? 0) + 1 }))

  if (error !== null) {
    return <SectionCard><EmptyState tone="error" title="Không tải được dữ liệu" description={error} /></SectionCard>
  }
  if (slice === null) {
    return <SectionCard><Spin style={{ display: 'block', margin: `${space.xl}px auto` }} /></SectionCard>
  }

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
        style={{ width: w(180) }}
      />
    </>
  )
  const filterCount = (filter.shift === ALL ? 0 : 1) + (filter.from !== null || filter.to !== null ? 1 : 0)
  const filterSummary = filter.shift === ALL ? 'Tất cả ca' : SHIFT_LABEL[filter.shift]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, minWidth: 0 }}>
      {slice.days.length > 0 && (phone
        ? <FilterSheet count={filterCount} summary={filterSummary}>{controls}</FilterSheet>
        : <FilterBar>{controls}</FilterBar>)}
      {writer && (
        <ManpowerEntryCard
          roles={slice.roles}
          today={today}
          request={request}
          onSaved={() => void reload()}
          onBusy={setEntryBusy}
        />
      )}
      {writer && missing.length > 0 && (
        <MissingManpowerCard
          missing={missing}
          labelOf={labelOf}
          canOpen={(day) => day >= allowed.min && day <= allowed.max}
          locked={entryBusy}
          onOpen={(day) => open(day, 'day')}
        />
      )}
      <ManpowerList
        days={slice.days}
        filter={filter}
        roles={slice.roles}
        canEdit={(workDate) => writer && canEditEntry({
          isAdmin, today, editWindowDays: pkg.editWindowDays, workDate, pkgStatus: pkg.status,
        })}
        onEdit={open}
        locked={entryBusy}
      />
    </div>
  )
}
