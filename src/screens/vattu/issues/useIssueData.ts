import { useCallback, useEffect, useRef, useState } from 'react'
import type { Asset, Batch, BudgetLine, Issue, IssueLine, ProjectFigures, StockRow } from '../../../domain/vattu/types'
import {
  listAssets, listBatches, listBudgetLines, listIssueLines, listIssues, listProjectFigures, listStock,
} from '../../../lib/vattuApi'
import type { IssueData } from './issueRows'

/**
 * Lists read together for one screen. `reload` after a write; only the last
 * read lands, and a read that fails keeps the lists read before (the
 * pattern of Đề xuất mua's `useRequestData`).
 */
function useLists<T>(read: () => Promise<T>): {
  data: T | null
  loading: boolean
  error: string | null
  reload: () => Promise<void>
} {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)
  const mounted = useRef(true)

  const run = useCallback((): Promise<void> => {
    const mine = ++latest.current
    const land = (apply: () => void) => {
      if (!mounted.current || mine !== latest.current) return
      apply()
      setLoading(false)
    }
    return read().then(
      (d) => land(() => {
        setData(d)
        setError(null)
      }),
      (e: unknown) => land(() => setError((e as Error).message)),
    )
  }, [read])

  const reload = useCallback(async () => {
    setLoading(true)
    await run()
  }, [run])

  useEffect(() => {
    mounted.current = true
    void run()
    return () => {
      mounted.current = false
    }
  }, [run])

  return { data, loading, error, reload }
}

async function readIssueList(): Promise<IssueData> {
  const [issues, lines, batches, assets] = await Promise.all([listIssues(), listIssueLines(), listBatches(), listAssets()])
  return { issues, lines, batches, assets }
}

/** The Cấp phát list: the issues, their lines, and the batches and assets the lines name. */
export function useIssueList() {
  return useLists<IssueData>(readIssueList)
}

export interface IssueFormData {
  stock: StockRow[]
  batches: Batch[]
  assets: Asset[]
  budgetLines: BudgetLine[]
  /** Every project × material figure, all time: the warnings' I, R, D and B (C15). */
  figures: ProjectFigures[]
  /** On an edit: the issue and all its lines; null when it does not exist. */
  editing: { issue: Issue; lines: IssueLine[] } | null
}

async function readIssueForm(issueId: string | null): Promise<IssueFormData> {
  const [stock, batches, assets, budgetLines, figures, issues, lines] = await Promise.all([
    listStock(), listBatches(), listAssets(), listBudgetLines(), listProjectFigures(),
    issueId === null ? Promise.resolve([] as Issue[]) : listIssues(),
    issueId === null ? Promise.resolve([] as IssueLine[]) : listIssueLines(),
  ])
  const issue = issues.find((i) => i.id === issueId)
  return {
    stock, batches, assets, budgetLines, figures,
    editing: issue === undefined ? null : { issue, lines: lines.filter((l) => l.issueId === issue.id) },
  }
}

/** What the Cấp phát form picks from and warns with; on an edit, the issue too. */
export function useIssueFormData(issueId: string | null) {
  return useLists<IssueFormData>(useCallback(() => readIssueForm(issueId), [issueId]))
}
