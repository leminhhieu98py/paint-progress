import type { ReactNode } from 'react'

/**
 * A table's `locale.emptyText` while it may be loading. antd draws the empty
 * text under its spinner, so "Chưa có …" read as a verdict on a list whose
 * rows were still on their way: a blank while loading, the table's own empty
 * state after.
 */
export function loadingEmpty(loading: boolean, empty: ReactNode): ReactNode {
  return loading ? ' ' : empty
}
