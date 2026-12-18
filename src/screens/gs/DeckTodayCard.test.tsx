import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DeckTodayCard } from './DeckTodayCard'

const TOTALS = { todayHours: 12.5, totalHours: 480, todayWasteHours: 1.5, totalWasteHours: 22 }

const ONE_WORK = [
  { workName: 'Sơn', stageName: 'Blast + Coat 1', areaM2: 320.5 },
  { workName: 'Sơn', stageName: 'Coat 2', areaM2: 0 },
  { workName: 'Sơn', stageName: 'Coat 3', areaM2: 0 },
]

const card = () => screen.getByTestId('gs-deck-today')
const ZERO = { todayHours: 0, totalHours: 0, todayWasteHours: 0, totalWasteHours: 0 }

describe('DeckTodayCard while the deck loads', () => {
  it('draws a skeleton, not an empty deck or zero hours, while the deck is on the way', () => {
    // Before the works land there are no rows, which the ready card reads as
    // "this deck has no coats"; before the events land every figure is 0.
    render(<DeckTodayCard status="loading" todayKey="2026-09-09" rows={[]} totals={ZERO} />)
    expect(within(card()).getByRole('heading', { level: 2, name: 'Thông tin nhanh — Hôm nay' })).toBeInTheDocument()
    expect(within(card()).getByRole('status', { name: 'Đang tải thông tin hôm nay' })).toBeInTheDocument()
    expect(card()).not.toHaveTextContent('chưa có công đoạn')
    expect(card()).not.toHaveTextContent('0,00')
    expect(within(card()).queryByText('Mhr thực hiện hôm nay')).toBeNull()
  })

  it('reads the missing mark "-" for every figure when today\'s updates could not be read', () => {
    render(<DeckTodayCard status="unknown" todayKey="2026-09-09" rows={ONE_WORK} totals={ZERO} />)
    expect(within(card()).getByText('Blast + Coat 1')).toBeInTheDocument()
    expect(within(card()).getByText('Mhr thực hiện hôm nay')).toBeInTheDocument()
    // Three coats and four man-hour rows.
    expect(within(card()).getAllByText('-')).toHaveLength(7)
    expect(card()).not.toHaveTextContent('0,00 m²')
    expect(card()).not.toHaveTextContent('320,50')
    expect(within(card()).queryByRole('status')).toBeNull()
  })
})

describe('DeckTodayCard', () => {
  it('lists every coat the deck has, at 0,00 m² where nothing was recorded today', () => {
    // RV5-17: "Liệt kê đủ các công đoạn khi admin tạo sàn. nếu không làm thì
    // hiển thị 0m2." An absent row would read as "this deck has no such coat".
    render(<DeckTodayCard todayKey="2026-09-09" rows={ONE_WORK} totals={TOTALS} />)
    expect(within(card()).getByText('Blast + Coat 1')).toBeInTheDocument()
    expect(within(card()).getByText('320,50 m²')).toBeInTheDocument()
    expect(within(card()).getByText('Coat 2')).toBeInTheDocument()
    expect(within(card()).getByText('Coat 3')).toBeInTheDocument()
    expect(within(card()).getAllByText('0,00 m²')).toHaveLength(2)
  })

  it('is titled like every admin card, its rows on the field scale (GS-10)', () => {
    render(<DeckTodayCard todayKey="2026-09-09" rows={ONE_WORK} totals={TOTALS} />)
    expect(within(card()).getByRole('heading', { level: 2, name: 'Thông tin nhanh — Hôm nay' }))
      .toHaveStyle({ fontSize: '15px', fontWeight: '600' })
    expect(within(card()).getByText('09/09/2026')).toHaveStyle({ fontSize: '12px', fontWeight: '400' })
    expect(within(card()).getByText('Blast + Coat 1')).toHaveStyle({ fontSize: '14px', fontWeight: '400' })
    expect(within(card()).getByText('320,50 m²')).toHaveStyle({ fontSize: '14px', fontWeight: '600' })
    expect(within(card()).getByText('Mhr thực hiện hôm nay')).toHaveStyle({ fontSize: '14px', fontWeight: '400' })
  })

  it('names the Vietnam day it is reporting, so a tablet left open overnight says so', () => {
    // RV5-20: "hôm nay" is the Vietnam calendar day. A card that only says
    // "Hôm nay" cannot be caught being a day stale.
    render(<DeckTodayCard todayKey="2026-09-09" rows={ONE_WORK} totals={TOTALS} />)
    expect(within(card()).getByText('09/09/2026')).toBeInTheDocument()
  })

  it('keeps the hours when only the coats are unknown: they come from the updates (R2)', () => {
    render(<DeckTodayCard status="unknown" totalsStatus="ready" todayKey="2026-09-09" rows={[]} totals={TOTALS} emptyText="Không tải được công đoạn." />)
    expect(within(card()).getByText('Không tải được công đoạn.')).toBeInTheDocument()
    expect(within(card()).getByText('12,50')).toBeInTheDocument()
    expect(within(card()).getByText('480,00')).toBeInTheDocument()
    expect(within(card()).queryByText('-')).toBeNull()
  })

  it('prints the four man-hour figures Linh asked for, under their own labels', () => {
    // RV5-19, verbatim from the spec's wording.
    render(<DeckTodayCard todayKey="2026-09-09" rows={ONE_WORK} totals={TOTALS} />)
    const rows: [string, string][] = [
      ['Mhr thực hiện hôm nay', '12,50'],
      ['Mhr hao phí hôm nay', '1,50'],
      ['Tổng Mhr đã thực hiện đến hôm nay', '480,00'],
      ['Tổng Mhr hao phí đến hôm nay', '22,00'],
    ]
    for (const [label, value] of rows) {
      expect(within(card()).getByText(label)).toBeInTheDocument()
      expect(within(card()).getByText(value)).toBeInTheDocument()
    }
  })

  it('says the cumulative hours only cover the records that carry hours', () => {
    // RV5-21: man-hours exist only from 0030 (2026-09-05), so the two totals are
    // not totals over all the work the deck has had done.
    render(<DeckTodayCard todayKey="2026-09-09" rows={ONE_WORK} totals={TOTALS} />)
    // On the two cumulative rows' (?), not as a footnote under the card (CPY-01).
    for (const label of ['Tổng Mhr đã thực hiện đến hôm nay', 'Tổng Mhr hao phí đến hôm nay']) {
      const tip = within(within(card()).getByText(label)).getByRole('img', { name: /05\/09\/2026.*không phải toàn bộ/ })
      expect(tip).toBeInTheDocument()
    }
    expect(within(card()).queryByText(/không phải toàn bộ/)).toBeNull()
    expect(within(card()).getByText('Mhr thực hiện hôm nay').querySelector('[role="img"]')).toBeNull()
  })

  it('groups the coats under their work when the deck is in two works', () => {
    // RV5-18: the block spans every work the deck belongs to, and two coats
    // called "Lớp 1" in different works must not read as one row.
    render(
      <DeckTodayCard
        todayKey="2026-09-09"
        rows={[
          { workName: 'Sơn', stageName: 'Lớp 1', areaM2: 100 },
          { workName: 'Tháo giáo', stageName: 'Lớp 1', areaM2: 40 },
        ]}
        totals={TOTALS}
      />,
    )
    expect(within(card()).getByText('Sơn')).toBeInTheDocument()
    expect(within(card()).getByText('Tháo giáo')).toBeInTheDocument()
    expect(within(card()).getAllByText('Lớp 1')).toHaveLength(2)
    expect(within(card()).getByText('100,00 m²')).toBeInTheDocument()
    expect(within(card()).getByText('40,00 m²')).toBeInTheDocument()
  })

  it('renders no grouping header for a deck in one work, the ordinary case', () => {
    // A header naming the only work there is is a line of chrome on a card the
    // foreman reads at arm's length.
    render(<DeckTodayCard todayKey="2026-09-09" rows={ONE_WORK} totals={TOTALS} />)
    expect(within(card()).queryByText('Sơn')).toBeNull()
  })

  it('says so rather than printing an empty list when the deck has no coats yet', () => {
    render(<DeckTodayCard todayKey="2026-09-09" rows={[]} totals={TOTALS} />)
    expect(within(card()).getByText(/chưa có công đoạn/)).toBeInTheDocument()
  })
})

describe('DeckTodayCard: the work\'s unit (RV6-35)', () => {
  it('prints each row in its own work\'s unit, and m² where none is given', () => {
    render(
      <DeckTodayCard
        todayKey="2026-09-09"
        rows={[
          { workName: 'Sơn', stageName: 'Coat 1', areaM2: 320.5, unit: 'm²' },
          { workName: 'Tháo giáo', stageName: 'Tháo giáo lửng', areaM2: 12, unit: 'tấn' },
          { workName: 'Cũ', stageName: 'Không rõ', areaM2: 0 },
        ]}
        totals={TOTALS}
      />,
    )
    expect(within(card()).getByText('320,50 m²')).toBeInTheDocument()
    expect(within(card()).getByText('12,00 tấn')).toBeInTheDocument()
    expect(within(card()).getByText('0,00 m²')).toBeInTheDocument()
  })
})

describe('DeckTodayCard seams for another module (R-MODAL)', () => {
  const HOURS = [
    'Mhr thực hiện hôm nay', 'Mhr hao phí hôm nay',
    'Tổng Mhr đã thực hiện đến hôm nay', 'Tổng Mhr hao phí đến hôm nay',
  ]

  it('prints no man-hour block and no divider under the coats when hours are off', () => {
    render(<DeckTodayCard todayKey="2026-09-09" rows={ONE_WORK} totals={TOTALS} showHours={false} />)
    expect(within(card()).getByText('320,50 m²')).toBeInTheDocument()
    for (const label of HOURS) expect(within(card()).queryByText(label)).toBeNull()
    expect(within(card()).queryByText('12,50')).toBeNull()
    expect(card().querySelector('.pp-card [style*="border-top"]')).toBeNull()
  })

  it('draws no hours skeleton either when hours are off', () => {
    render(
      <DeckTodayCard
        status="ready" totalsStatus="loading" todayKey="2026-09-09" rows={ONE_WORK} totals={ZERO}
        showHours={false}
      />,
    )
    expect(within(card()).queryByRole('status')).toBeNull()
  })

  it('keeps the hours and their divider by default', () => {
    render(<DeckTodayCard todayKey="2026-09-09" rows={ONE_WORK} totals={TOTALS} />)
    for (const label of HOURS) expect(within(card()).getByText(label)).toBeInTheDocument()
    expect(card().querySelector('.pp-card [style*="border-top"]')).not.toBeNull()
  })

  it('needs no man-hour totals when hours are off, and reads none', () => {
    render(<DeckTodayCard todayKey="2026-09-09" rows={ONE_WORK} showHours={false} />)
    expect(within(card()).getByText('320,50 m²')).toBeInTheDocument()
    for (const label of HOURS) expect(within(card()).queryByText(label)).toBeNull()
  })

  it('takes the caller\'s title and header extra in place of the date', () => {
    render(
      <DeckTodayCard
        todayKey="2026-09-09" rows={ONE_WORK} totals={TOTALS} showHours={false}
        title="Thông tin nhanh" extra={<button type="button">08/09/2026</button>}
      />,
    )
    expect(within(card()).getByRole('heading', { level: 2, name: 'Thông tin nhanh' })).toBeInTheDocument()
    expect(within(card()).getByRole('button', { name: '08/09/2026' })).toBeInTheDocument()
    expect(within(card()).queryByText('09/09/2026')).toBeNull()
  })
})

describe('DeckTodayCard waste seam (R8-WASTE-3, Gói thầu)', () => {
  const WASTE = ['Giờ hao phí trong ngày', 'Tổng giờ hao phí đến ngày này']

  it('prints the day\'s and the running waste hours under the coats, hours off', () => {
    render(
      <DeckTodayCard
        todayKey="2026-09-09" rows={ONE_WORK} showHours={false} wasteHours={{ day: 1.5, total: 22.25 }}
      />,
    )
    const row = (label: string) => within(card()).getByText(label).parentElement as HTMLElement
    expect(within(row('Giờ hao phí trong ngày')).getByText('1,50')).toBeInTheDocument()
    expect(within(row('Tổng giờ hao phí đến ngày này')).getByText('22,25')).toBeInTheDocument()
    expect(card().querySelector('.pp-card [style*="border-top"]')).toBeNull()
    expect(within(card()).queryByText('Mhr thực hiện hôm nay')).toBeNull()
  })

  it('reads 0,00 for a day without waste, and the missing mark when the day is unknown', () => {
    const { unmount } = render(
      <DeckTodayCard todayKey="2026-09-09" rows={ONE_WORK} showHours={false} wasteHours={{ day: 0, total: 0 }} />,
    )
    expect(within(card()).getAllByText('0,00')).toHaveLength(2)
    unmount()
    render(
      <DeckTodayCard
        status="unknown" todayKey="2026-09-09" rows={ONE_WORK} showHours={false} wasteHours={{ day: 0, total: 0 }}
      />,
    )
    for (const label of WASTE) {
      expect(within(within(card()).getByText(label).parentElement as HTMLElement).getByText('-')).toBeInTheDocument()
    }
  })

  it('prints no waste rows by default, nor while loading', () => {
    const { unmount } = render(<DeckTodayCard todayKey="2026-09-09" rows={ONE_WORK} showHours={false} />)
    for (const label of WASTE) expect(within(card()).queryByText(label)).toBeNull()
    unmount()
    render(
      <DeckTodayCard
        status="loading" todayKey="2026-09-09" rows={[]} showHours={false} wasteHours={{ day: 1, total: 2 }}
      />,
    )
    for (const label of WASTE) expect(within(card()).queryByText(label)).toBeNull()
  })
})
