import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import dayjs, { type Dayjs } from 'dayjs'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PhoneRangePicker } from './PhoneRangePicker'

const day = (key: string) => dayjs(key)
const keys = (dates: unknown) => (dates === null
  ? null
  : (dates as Array<Dayjs | null>).map((d) => (d === null ? null : d.format('YYYY-MM-DD'))))

/** The calendar a picker opened: the dropdown still shown, the last one in the DOM. */
const openCell = (key: string) => {
  const shown = [...document.querySelectorAll<HTMLElement>('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)')]
  return shown.at(-1)?.querySelector<HTMLElement>(`td[title="${key}"]`) ?? null
}

type Range = [Dayjs | null, Dayjs | null] | null

/** A caller that keeps what it is handed, as every site does (some only a whole pair). */
function Caller({ onChange, allowEmpty, wholeOnly = false }: {
  onChange: (dates: Range, strings: [string, string]) => void
  allowEmpty?: [boolean, boolean]
  wholeOnly?: boolean
}) {
  const [value, setValue] = useState<Range>(allowEmpty ? [null, null] : null)
  return (
    <PhoneRangePicker
      phone
      aria-label="Khoảng ngày"
      allowEmpty={allowEmpty}
      format="DD/MM/YYYY"
      placeholder={['Từ ngày', 'Đến ngày']}
      value={value}
      onChange={(dates, strings) => {
        onChange(dates as Range, strings)
        if (!wholeOnly || dates === null || (dates[0] && dates[1])) setValue(dates as Range)
      }}
    />
  )
}

/** Picks a day the way a phone does: the field takes no typing, so tap it and tap the day. */
async function typeDay(label: string, text: string) {
  await userEvent.click(screen.getByRole('textbox', { name: label }))
  const [d, m, y] = text.split('/')
  const cell = openCell(`${y}-${m}-${d}`)
  if (!cell) throw new Error(`no ${text} in the open calendar`)
  await userEvent.click(cell)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-15T03:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('PhoneRangePicker', () => {
  it('is antd\'s RangePicker off a phone, its props passed through', () => {
    render(
      <PhoneRangePicker phone={false} aria-label="Khoảng ngày" format="DD/MM/YYYY" placeholder={['Từ ngày', 'Đến ngày']} value={null} />,
    )
    expect(document.querySelectorAll('.ant-picker-range')).toHaveLength(1)
    expect(document.querySelectorAll('.ant-picker')).toHaveLength(1)
    expect(screen.getByPlaceholderText('Từ ngày')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Đến ngày')).toBeInTheDocument()
  })

  it('is two date fields on a phone, named by the label, each one month wide', () => {
    render(
      <PhoneRangePicker phone aria-label="Khoảng ngày" format="DD/MM/YYYY" placeholder={['Từ ngày', 'Đến ngày']} value={null} />,
    )
    expect(document.querySelector('.ant-picker-range')).toBeNull()
    expect(document.querySelectorAll('.ant-picker')).toHaveLength(2)
    expect(screen.getByRole('textbox', { name: 'Khoảng ngày – từ ngày' })).toHaveAttribute('placeholder', 'Từ ngày')
    expect(screen.getByRole('textbox', { name: 'Khoảng ngày – đến ngày' })).toHaveAttribute('placeholder', 'Đến ngày')
  })

  it('is named by the placeholders on a phone when it has no label', () => {
    render(<PhoneRangePicker phone format="DD/MM/YYYY" placeholder={['Từ ngày', 'Đến ngày']} value={null} />)
    expect(screen.getByRole('textbox', { name: 'Từ ngày' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Đến ngày' })).toBeInTheDocument()
  })

  it('opens single-date calendars, which index.css puts at the foot of a phone\'s screen', async () => {
    // A field mid-screen had room for the 500 px calendar neither above nor below it: flipped up, it lost its header.
    render(
      <PhoneRangePicker phone aria-label="Khoảng ngày" format="DD/MM/YYYY" placeholder={['Từ ngày', 'Đến ngày']} value={null} />,
    )
    for (const name of ['Khoảng ngày – từ ngày', 'Khoảng ngày – đến ngày']) {
      await userEvent.click(screen.getByRole('textbox', { name }))
      const open = [...document.querySelectorAll<HTMLElement>('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)')].at(-1)
      expect(open).toBeDefined()
      expect(open).not.toHaveClass('ant-picker-dropdown-range')
    }
  })

  it('hands the pair over once both ends are picked, as the RangePicker does', async () => {
    const onChange = vi.fn()
    render(<Caller onChange={onChange} wholeOnly />)
    await typeDay('Khoảng ngày – từ ngày', '03/12/2026')
    expect(onChange).not.toHaveBeenCalled()
    // The start stays in its field although the caller keeps only whole pairs.
    expect(screen.getByRole('textbox', { name: 'Khoảng ngày – từ ngày' })).toHaveValue('03/12/2026')
    await typeDay('Khoảng ngày – đến ngày', '10/12/2026')
    expect(onChange).toHaveBeenCalled()
    for (const [dates] of onChange.mock.calls) expect(keys(dates)).toEqual(['2026-12-03', '2026-12-10'])
    expect(onChange.mock.calls[0][1]).toEqual(['03/12/2026', '10/12/2026'])
  })

  it('takes no typing on a phone: each field opens its calendar without the keyboard', () => {
    render(
      <PhoneRangePicker phone aria-label="Khoảng ngày" format="DD/MM/YYYY" placeholder={['Từ ngày', 'Đến ngày']} value={null} />,
    )
    expect(screen.getByRole('textbox', { name: 'Khoảng ngày – từ ngày' })).toHaveAttribute('readonly')
    expect(screen.getByRole('textbox', { name: 'Khoảng ngày – đến ngày' })).toHaveAttribute('readonly')
  })

  it('clears the whole range, as the RangePicker\'s clear does, where an end may not stay empty', async () => {
    const onChange = vi.fn()
    render(<Caller onChange={onChange} wholeOnly />)
    await typeDay('Khoảng ngày – từ ngày', '03/12/2026')
    await typeDay('Khoảng ngày – đến ngày', '10/12/2026')
    onChange.mockClear()
    const from = screen.getByRole('textbox', { name: 'Khoảng ngày – từ ngày' })
    await userEvent.hover(from.closest('.ant-picker') as HTMLElement)
    await userEvent.click(from.closest('.ant-picker')!.querySelector('.ant-picker-clear') as HTMLElement)
    expect(onChange).toHaveBeenCalledWith(null, ['', ''])
    expect(from).toHaveValue('')
    expect(screen.getByRole('textbox', { name: 'Khoảng ngày – đến ngày' })).toHaveValue('')
  })

  it('hands one end over alone where an end may stay empty', async () => {
    const onChange = vi.fn()
    render(<Caller onChange={onChange} allowEmpty={[true, true]} />)
    await typeDay('Khoảng ngày – từ ngày', '03/12/2026')
    expect(onChange).toHaveBeenCalled()
    for (const [dates] of onChange.mock.calls) expect(keys(dates)).toEqual(['2026-12-03', null])
  })

  it('tells each end as it changes, for a caller that follows the calendar', async () => {
    const onCalendarChange = vi.fn()
    render(
      <PhoneRangePicker
        phone
        allowEmpty={[true, true]}
        format="DD/MM/YYYY"
        placeholder={['Từ ngày', 'Đến ngày']}
        value={[null, day('2026-12-20')]}
        onCalendarChange={onCalendarChange}
      />,
    )
    await typeDay('Từ ngày', '03/12/2026')
    expect(keys(onCalendarChange.mock.calls[0][0])).toEqual(['2026-12-03', '2026-12-20'])
  })

  it('keeps the ends in order: no end before the start, no start after the end', async () => {
    render(
      <PhoneRangePicker
        phone
        aria-label="Khoảng ngày"
        format="DD/MM/YYYY"
        placeholder={['Từ ngày', 'Đến ngày']}
        value={[day('2026-12-05'), day('2026-12-10')]}
      />,
    )
    await userEvent.click(screen.getByRole('textbox', { name: 'Khoảng ngày – đến ngày' }))
    expect(openCell('2026-12-04')).toHaveClass('ant-picker-cell-disabled')
    expect(openCell('2026-12-05')).not.toHaveClass('ant-picker-cell-disabled')
    await userEvent.click(screen.getByRole('textbox', { name: 'Khoảng ngày – từ ngày' }))
    expect(openCell('2026-12-11')).toHaveClass('ant-picker-cell-disabled')
    expect(openCell('2026-12-10')).not.toHaveClass('ant-picker-cell-disabled')
  })

  it('keeps the caller\'s own disabled days on both fields', async () => {
    render(
      <PhoneRangePicker
        phone
        aria-label="Khoảng ngày"
        format="DD/MM/YYYY"
        placeholder={['Từ ngày', 'Đến ngày']}
        value={[day('2026-12-05'), day('2026-12-10')]}
        disabledDate={(d) => d.format('YYYY-MM-DD') > '2026-12-15'}
      />,
    )
    await userEvent.click(screen.getByRole('textbox', { name: 'Khoảng ngày – đến ngày' }))
    expect(openCell('2026-12-16')).toHaveClass('ant-picker-cell-disabled')
    expect(openCell('2026-12-15')).not.toHaveClass('ant-picker-cell-disabled')
    await userEvent.click(screen.getByRole('textbox', { name: 'Khoảng ngày – từ ngày' }))
    expect(openCell('2026-12-01')).not.toHaveClass('ant-picker-cell-disabled')
  })
})
