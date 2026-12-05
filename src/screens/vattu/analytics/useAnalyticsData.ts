import { useEffect, useState } from 'react'
import type { DayKey, Movement, ProjectFigures } from '../../../domain/vattu/types'
import { listMonthlyFigures, listMovements, listProjectFigures, type MonthlyFigures } from '../../../lib/vattuApi'

export interface AnalyticsData {
  /** The range's months: R, D, put-away, I, T per project and material (one call, R-MONTHLY). */
  monthly: MonthlyFigures[] | null
  /** Every movement up to the range's end: the month-end stock is rebuilt from them, Nhập khác read from them. */
  movements: Movement[] | null
  /** All-time figures: the budget is not time-bound. */
  figures: ProjectFigures[] | null
  error: string | null
}

/**
 * What Phân tích reads besides the masters: the all-time figures once; the
 * monthly figures and the movements per range, in one call each. A read
 * that answers after a newer range was set is dropped, and the previous
 * range's figures are not shown meanwhile.
 */
export function useAnalyticsData(from: DayKey, to: DayKey): AnalyticsData {
  const key = `${from}|${to}`
  const [ranged, setRanged] = useState<{ key: string; monthly: MonthlyFigures[]; movements: Movement[] } | null>(null)
  const [rangeError, setRangeError] = useState<{ key: string; message: string } | null>(null)
  const [figures, setFigures] = useState<ProjectFigures[] | null>(null)
  const [figuresError, setFiguresError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    listProjectFigures().then(
      (rows) => { if (live) setFigures(rows) },
      (e: unknown) => { if (live) setFiguresError((e as Error).message) },
    )
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    let live = true
    Promise.all([listMonthlyFigures(from, to), listMovements({ to })]).then(
      ([monthly, movements]) => { if (live) setRanged({ key, monthly, movements }) },
      (e: unknown) => { if (live) setRangeError({ key, message: (e as Error).message }) },
    )
    return () => {
      live = false
    }
  }, [key, from, to])

  const current = ranged?.key === key ? ranged : null
  return {
    monthly: current?.monthly ?? null,
    movements: current?.movements ?? null,
    figures,
    error: figuresError ?? (rangeError?.key === key ? rangeError.message : null),
  }
}
