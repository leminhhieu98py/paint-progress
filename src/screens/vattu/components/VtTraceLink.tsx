import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { traceHref, type TraceLinkTo } from './traceHref'

/**
 * A material code, batch number, Mã quản lý or project in a Vật tư table
 * that opens its trace (TRC-5: every such link opens Truy xuất). Plain text
 * in a link's colour, no badge (UI-03). A click does not reach the row, so
 * it never also opens or selects the row it sits in.
 */
export function VtTraceLink({ to, children }: { to: TraceLinkTo; children: ReactNode }) {
  return <Link to={traceHref(to)} onClick={(e) => e.stopPropagation()}>{children}</Link>
}
