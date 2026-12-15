import { describe, expect, it } from 'vitest'
import { RP_DIRECT_HOURS, RP_PACKAGE, RP_TODAY } from './__fixtures__/dailyRp'
import { forecastVsText, gtLeafForecast, gtPackageForecast } from './forecast'
import { hoursByLeaf } from './productivity'

const hours = hoursByLeaf(RP_DIRECT_HOURS)
const none = new Map<string, number>()
const base = { today: RP_TODAY }

const structure = gtLeafForecast({
  ...base, itemId: 'it-struct', areaM2: 500, convertedM2: 275, hours: hours.get('it-struct') ?? none,
  firstEventDay: '2026-12-09', planEnd: '2026-12-13',
})
const truss = gtLeafForecast({
  ...base, itemId: 'it-truss', areaM2: 100, convertedM2: 27.5, hours: hours.get('it-truss') ?? none,
  firstEventDay: '2026-12-11', planEnd: '2026-12-20',
})
const floor = gtLeafForecast({
  ...base, itemId: 'it-floor', areaM2: 4500, convertedM2: 2430, hours: none, firstEventDay: '2026-12-09', planEnd: '2026-12-18',
})

describe('gtLeafForecast (GT-CALC-14, R3-3, R3-SPEED)', () => {
  it('takes the hours path through deckForecast: Structure 4 days → 18/12, «Trễ 5 ngày»', () => {
    expect(structure).toEqual({
      itemId: 'it-struct', remainingM2: 225, basis: 'hours', daysNeeded: 4, finishDate: '2026-12-18', planEnd: '2026-12-13',
      vsPlanDays: 5,
    })
    expect(forecastVsText(structure.vsPlanDays as number)).toBe('Trễ 5 ngày')
  })

  it('Truss 3 days → 17/12, «Sớm 3 ngày»', () => {
    expect(truss).toMatchObject({ basis: 'hours', remainingM2: 72.5, daysNeeded: 3, finishDate: '2026-12-17', vsPlanDays: -3 })
    expect(forecastVsText(-3)).toBe('Sớm 3 ngày')
  })

  it('falls back to the speed since the first event without hours: Floor 6 days → 20/12, «Trễ 2 ngày»', () => {
    expect(floor).toMatchObject({ basis: 'speed', remainingM2: 2070, daysNeeded: 6, finishDate: '2026-12-20', vsPlanDays: 2 })
  })

  it('the gap example: R 3 000, 2 giờ/m², 240 h/day → 25 days → 08/01/2027', () => {
    const f = gtLeafForecast({
      ...base, itemId: 'x', areaM2: 3120, convertedM2: 120, hours: new Map([['2026-12-14', 240]]), firstEventDay: '2026-12-14',
      planEnd: null,
    })
    expect(f).toEqual({
      itemId: 'x', remainingM2: 3000, basis: 'hours', daysNeeded: 25, finishDate: '2027-01-08', planEnd: null, vsPlanDays: null,
    })
  })

  it('is done without remaining area and has no data without progress', () => {
    expect(gtLeafForecast({ ...base, itemId: 'd', areaM2: 100, convertedM2: 100, hours: none, firstEventDay: '2026-12-01', planEnd: '2026-12-10' }))
      .toEqual({ itemId: 'd', remainingM2: 0, basis: 'done', daysNeeded: 0, finishDate: null, planEnd: '2026-12-10', vsPlanDays: null })
    expect(gtLeafForecast({ ...base, itemId: 'n', areaM2: 100, convertedM2: 0, hours: new Map([['2026-12-14', 8]]), firstEventDay: null, planEnd: null }))
      .toMatchObject({ basis: 'none', daysNeeded: null, finishDate: null, vsPlanDays: null, remainingM2: 100 })
  })

  it('gives a leaf without area no data, before the done test (AM3-5)', () => {
    expect(gtLeafForecast({ ...base, itemId: 'z', areaM2: 0, convertedM2: 0, hours: none, firstEventDay: null, planEnd: null }))
      .toEqual({ itemId: 'z', remainingM2: 0, basis: 'none', daysNeeded: null, finishDate: null, planEnd: null, vsPlanDays: null })
    expect(gtLeafForecast({
      ...base, itemId: 'h', areaM2: 0, convertedM2: 0, hours: new Map([['2026-12-14', 16]]), firstEventDay: '2026-12-14',
      planEnd: '2026-12-20',
    })).toMatchObject({ basis: 'none', daysNeeded: null, finishDate: null, vsPlanDays: null })
  })
})

describe('gtPackageForecast / forecastVsText', () => {
  it('takes the latest leaf finish against the package end: 20/12/2026, «Sớm 42 ngày»', () => {
    const p = gtPackageForecast([structure, truss, floor], RP_PACKAGE.endDate)
    expect(p).toEqual({ finishDate: '2026-12-20', vsEndDays: -42, missing: 0, allDone: false })
    expect(forecastVsText(p.vsEndDays as number)).toBe('Sớm 42 ngày')
  })

  it('counts the leaves without data and says when everything is done', () => {
    const noData = { ...floor, basis: 'none' as const, daysNeeded: null, finishDate: null, vsPlanDays: null }
    expect(gtPackageForecast([structure, noData], RP_PACKAGE.endDate)).toMatchObject({ finishDate: '2026-12-18', missing: 1 })
    const done = { ...structure, basis: 'done' as const, remainingM2: 0, daysNeeded: 0, finishDate: null, vsPlanDays: null }
    expect(gtPackageForecast([done], RP_PACKAGE.endDate)).toEqual({ finishDate: null, vsEndDays: null, missing: 0, allDone: true })
    expect(gtPackageForecast([], RP_PACKAGE.endDate)).toEqual({ finishDate: null, vsEndDays: null, missing: 0, allDone: false })
  })

  it('says on time for 0', () => {
    expect(forecastVsText(0)).toBe('Đúng hạn')
  })
})

describe('gtPackageForecast with leaves without area (AM3-5)', () => {
  const zero = gtLeafForecast({ ...base, itemId: 'z', areaM2: 0, convertedM2: 0, hours: none, firstEventDay: null, planEnd: null })
  const done = gtLeafForecast({ ...base, itemId: 'd', areaM2: 100, convertedM2: 100, hours: none, firstEventDay: '2026-12-01', planEnd: null })

  it('is not all done when every leaf has area 0, and counts them as missing', () => {
    expect(gtPackageForecast([zero, { ...zero, itemId: 'z2' }], RP_PACKAGE.endDate))
      .toEqual({ finishDate: null, vsEndDays: null, missing: 2, allDone: false })
  })

  it('is all done when every leaf with area is done', () => {
    expect(gtPackageForecast([done, zero], RP_PACKAGE.endDate)).toEqual({ finishDate: null, vsEndDays: null, missing: 1, allDone: true })
  })
})
