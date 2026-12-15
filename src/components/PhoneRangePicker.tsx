import { DatePicker } from 'antd'
import type { RangePickerProps } from 'antd/es/date-picker'
import type { Dayjs } from 'dayjs'
import { useState } from 'react'
import { space } from '../theme'

type End = Dayjs | null
type Pair = [End, End]

const keyOf = (p: Pair) => p.map((d) => (d === null ? '' : d.valueOf())).join('|')

/**
 * A date range that a phone can reach. antd's RangePicker opens two months
 * side by side, twice a phone's width; stacked, they run below the screen
 * where a dialog locks the scroll. So on a phone the range is two date
 * fields, «Từ ngày» over «Đến ngày», each opening the one-month panel that
 * fits (B6) and opens at the foot of the screen like every phone calendar
 * (index.css). Off a phone it is the RangePicker itself, its props untouched.
 *
 * On a phone the end field refuses days before the start and the start field
 * days after the end, on top of the caller's `disabledDate`. `onChange` gets
 * the pair when the RangePicker would give it -- both ends set, or an end
 * left empty where `allowEmpty` lets it -- and `onCalendarChange` every edit.
 * Clearing an end that may not stay empty clears the range: `onChange(null)`.
 * An end picked before its pair is whole stays in its field until the
 * caller's value changes. The fields take no typing unless `inputReadOnly`
 * is false.
 *
 * The phone path honours only value, onChange, onCalendarChange,
 * disabledDate, allowClear, allowEmpty, format, placeholder, aria-label,
 * inputReadOnly, disabled, status, style.
 */
export function PhoneRangePicker({ phone, ...props }: RangePickerProps & { phone: boolean }) {
  return phone ? <TwoDateFields {...props} /> : <DatePicker.RangePicker {...props} />
}

function TwoDateFields({
  value, onChange, onCalendarChange, disabledDate, allowEmpty, allowClear, format, placeholder,
  inputReadOnly, disabled, style, status, 'aria-label': label,
}: RangePickerProps) {
  const given: Pair = [value?.[0] ?? null, value?.[1] ?? null]
  // A half-picked pair, kept against the value it was picked on: a new value from the caller drops it.
  const [draft, setDraft] = useState<{ on: string; pair: Pair } | null>(null)
  const pair = draft !== null && draft.on === keyOf(given) ? draft.pair : given

  const empty = (i: 0 | 1) => (Array.isArray(allowEmpty) ? allowEmpty[i] === true : false)
  const text = (d: End) => {
    if (d === null) return ''
    const f = Array.isArray(format) ? format[0] : format
    return typeof f === 'string' ? d.format(f) : d.format('DD/MM/YYYY')
  }
  const names: [string | undefined, string | undefined] = label
    ? [`${label} – từ ngày`, `${label} – đến ngày`]
    : [placeholder?.[0], placeholder?.[1]]

  const set = (i: 0 | 1, d: End) => {
    if (d === null && !empty(i)) {
      // Cleared where this end may not stay empty: the whole range goes, as with the RangePicker's one clear.
      setDraft(null)
      onCalendarChange?.([null, null], ['', ''], { range: i === 0 ? 'start' : 'end' })
      onChange?.(null, ['', ''])
      return
    }
    const next: Pair = i === 0 ? [d, pair[1]] : [pair[0], d]
    const strings: [string, string] = [text(next[0]), text(next[1])]
    onCalendarChange?.(next, strings, { range: i === 0 ? 'start' : 'end' })
    if ((next[0] !== null || empty(0)) && (next[1] !== null || empty(1))) {
      setDraft(null)
      onChange?.(next[0] === null && next[1] === null ? null : next, strings)
    } else {
      setDraft({ on: keyOf(given), pair: next })
    }
  }

  const field = (i: 0 | 1) => (
    <DatePicker
      aria-label={names[i]}
      allowClear={allowClear === false ? false : undefined}
      format={format}
      placeholder={placeholder?.[i]}
      // No keyboard on a phone: it would cover the calendar at the foot of the screen.
      inputReadOnly={inputReadOnly ?? true}
      disabled={Array.isArray(disabled) ? disabled[i] : disabled}
      status={status}
      style={{ width: '100%' }}
      value={pair[i]}
      disabledDate={(d, info) => {
        if (i === 1 && pair[0] !== null && d.isBefore(pair[0], 'day')) return true
        if (i === 0 && pair[1] !== null && d.isAfter(pair[1], 'day')) return true
        return disabledDate?.(d, { ...info, type: info?.type ?? 'date' }) ?? false
      }}
      onChange={(d) => set(i, d ?? null)}
    />
  )
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: space.sm, ...style }}>
      {field(0)}
      {field(1)}
    </div>
  )
}
