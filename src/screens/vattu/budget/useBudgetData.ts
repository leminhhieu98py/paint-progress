import { useCallback, useEffect, useState } from 'react'
import { stockByMaterial } from '../../../domain/vattu/calc'
import type { BudgetLine, DayKey, ProjectFigures } from '../../../domain/vattu/types'
import { listAssets, listBudgetLines, listProjectFigures, listStock } from '../../../lib/vattuApi'

export interface BudgetData {
  /** All-time figures: what the alerts are computed from (alerts are not time-bound). */
  all: ProjectFigures[] | null
  /** The figures of the time filter; the all-time ones without one. */
  range: ProjectFigures[] | null
  lines: BudgetLine[] | null
  /** Tồn kho xưởng per material (stock rows + in-stock assets); null until read or when it cannot be. */
  stock: Map<string, number> | null
  error: string | null
  stockError: string | null
  loading: boolean
  /** Reads everything again (after a write). */
  reload: () => void
}

/**
 * What Budget reads besides the masters: the all-time figures and the
 * budget lines, the workshop stock, and -- when the time filter is set --
 * the figures of that range. A read that answers after a newer one started
 * is dropped.
 */
export function useBudgetData(from: DayKey | null, to: DayKey | null): BudgetData {
  const [version, setVersion] = useState(0)
  const [base, setBase] = useState<{ all: ProjectFigures[]; lines: BudgetLine[] } | null>(null)
  const [ranged, setRanged] = useState<{ key: string; figures: ProjectFigures[] } | null>(null)
  const [stock, setStock] = useState<Map<string, number> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [rangeError, setRangeError] = useState<{ key: string; message: string } | null>(null)
  const [stockError, setStockError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    Promise.all([listProjectFigures(), listBudgetLines()]).then(
      ([all, lines]) => {
        if (!live) return
        setBase({ all, lines })
        setError(null)
      },
      (e: unknown) => { if (live) setError((e as Error).message) },
    )
    Promise.all([listStock(), listAssets()]).then(
      ([rows, assets]) => {
        if (!live) return
        setStock(stockByMaterial(rows, assets))
        setStockError(null)
      },
      (e: unknown) => { if (live) setStockError((e as Error).message) },
    )
    return () => {
      live = false
    }
  }, [version])

  const rangeKey = from === null && to === null ? null : `${from ?? ''}|${to ?? ''}|${version}`
  useEffect(() => {
    if (rangeKey === null) return
    let live = true
    listProjectFigures({ ...(from === null ? {} : { from }), ...(to === null ? {} : { to }) }).then(
      (figures) => {
        if (!live) return
        setRanged({ key: rangeKey, figures })
        setRangeError(null)
      },
      (e: unknown) => { if (live) setRangeError({ key: rangeKey, message: (e as Error).message }) },
    )
    return () => {
      live = false
    }
  }, [rangeKey, from, to])

  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const all = base?.all ?? null
  // While the range's figures are on their way, nothing is shown rather than the previous range's.
  const range = rangeKey === null ? all : ranged?.key === rangeKey ? ranged.figures : null
  // A range that failed says so until a read of the range now set succeeds.
  const failed = error ?? (rangeError !== null && rangeError.key === rangeKey ? rangeError.message : null)
  return {
    all,
    range,
    lines: base?.lines ?? null,
    stock,
    error: failed,
    stockError,
    loading: range === null && failed === null,
    reload,
  }
}
