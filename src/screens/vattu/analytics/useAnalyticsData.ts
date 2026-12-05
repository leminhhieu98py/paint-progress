import { useEffect, useState } from 'react'
import type { DayKey, Movement, ProjectFigures, StockRow } from '../../../domain/vattu/types'
import { listMonthlyFigures, listMovements, listProjectFigures, listStock, type MonthlyFigures } from '../../../lib/vattuApi'

export interface AnalyticsData {
  /** The range's months: R, D, put-away, I, T per project and material (one call, R-MONTHLY). */
  monthly: MonthlyFigures[] | null
  /** Every movement since the first day of the range's first month: Nhập khác, and the month-end stock with `stock`. */
  movements: Movement[] | null
  /** The stock now, read with the movements so the two agree. */
  stock: StockRow[] | null
  /** All-time figures: the budget is not time-bound. */
  figures: ProjectFigures[] | null
  error: string | null
}

/**
 * What Phân tích reads besides the masters: the all-time figures once; the
 * monthly figures, the movements since the range's first month and the
 * stock now per range, in one call each. A read
 * that answers after a newer range was set is dropped, and the previous
 * range's figures are not shown meanwhile.
 */
export function useAnalyticsData(from: DayKey, to: DayKey): AnalyticsData {
  const key = `${from}|${to}`
  const [ranged, setRanged] = useState<{ key: string; monthly: MonthlyFigures[]; movements: Movement[]; stock: StockRow[] } | null>(null)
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
    Promise.all([listMonthlyFigures(from, to), listMovements({ from: `${from.slice(0, 7)}-01` }), listStock()]).then(
      ([monthly, movements, stock]) => { if (live) setRanged({ key, monthly, movements, stock }) },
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
    stock: current?.stock ?? null,
    figures,
    error: figuresError ?? (rangeError?.key === key ? rangeError.message : null),
  }
}
