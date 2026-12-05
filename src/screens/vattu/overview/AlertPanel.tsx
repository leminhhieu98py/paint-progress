import { Collapse } from 'antd'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { EmptyState } from '../../../components/EmptyState'
import { StatusPill, type StatusTone } from '../../../components/StatusPill'
import { useTypeScale } from '../../../components/typeScale'
import { alertCounts, VT_ALERT_META, type VtAlert, type VtAlertKind, type VtAlertSeverity } from '../../../domain/vattu/alerts'
import { formatDay } from '../../../domain/vattu/format'
import type { Batch, Material, VtProject, Warehouse } from '../../../domain/vattu/types'
import { palette, space } from '../../../theme'
import { AlertTag } from '../components/AlertTag'
import { SEVERITY_LABEL, traceHref, traceUrl, type AlertGroup } from './overviewData'

const COUNT = new Intl.NumberFormat('vi-VN')
const TONE: Record<VtAlertSeverity, StatusTone> = { red: 'danger', orange: 'warn', yellow: 'gold' }
const projectLabel = (p: VtProject) => `${p.name} (${p.code})`
const LIST = { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: space.sm } as const

/** A header: what the group is, how many alerts it holds and, for a severity, how many of each kind. */
function Header({ children, count, kinds = [] }: {
  children: ReactNode
  count: number
  kinds?: Array<{ kind: VtAlertKind; count: number }>
}) {
  const type = useTypeScale()
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
      {children}
      <span style={{ ...type.caption, color: palette.textTertiary }}>{`${COUNT.format(count)} cảnh báo`}</span>
      {kinds.map((k) => (
        <span key={k.kind} data-testid="alert-kind-count">
          <StatusPill tone="slate">{`${VT_ALERT_META[k.kind].title}: ${COUNT.format(k.count)}`}</StatusPill>
        </span>
      ))}
    </span>
  )
}

/** The kinds of a severity's alerts with their counts (alertCounts), in rule order (final review M-2). */
function kindCounts(g: AlertGroup): Array<{ kind: VtAlertKind; count: number }> {
  const counts = alertCounts(g.projects.flatMap((p) => p.alerts))
  return (Object.keys(VT_ALERT_META) as VtAlertKind[])
    .filter((kind) => counts[kind].alerts > 0)
    .map((kind) => ({ kind, count: counts[kind].alerts }))
}

/**
 * The Cảnh báo panel of Tổng quan (VT-DSH-1, B42): one fold per severity
 * (đỏ, cam, vàng), inside one per project and the workshop's own last, each
 * with its count; an item names its alert (AlertTag, "trễ N ngày" for a late
 * line, the request number of a line's alert) and opens the trace of its
 * material or batch. Active projects with a
 * budget and no end date are listed once, in a fold of their own (C14).
 * Folds open on demand, so a long history renders only what is looked at.
 */
export function AlertPanel({ groups, withoutEndDate, materials, batches, projects, warehouses, lineRequests }: {
  groups: AlertGroup[]
  withoutEndDate: VtProject[]
  materials: Map<string, Material>
  batches: Map<string, Batch>
  projects: Map<string, VtProject>
  warehouses: Map<string, Warehouse>
  /** A request line's request number (`lineRequestNumbers`). */
  lineRequests: Map<string, string>
}) {
  const type = useTypeScale()
  if (groups.length === 0 && withoutEndDate.length === 0) return <EmptyState title="Không có cảnh báo" />

  const item = (a: VtAlert, n: number) => {
    const m = a.materialId === null ? undefined : materials.get(a.materialId)
    const b = a.batchId === null ? undefined : batches.get(a.batchId)
    const href = traceHref(a, materials, batches, projects)
    const project = a.projectId === null ? undefined : projects.get(a.projectId)
    const name = m !== undefined ? `${m.code} · ${m.name}` : project !== undefined ? projectLabel(project) : null
    const request = a.lineId === null ? undefined : lineRequests.get(a.lineId)
    const where = b !== undefined
      ? [`Lô ${b.batchNo}`, a.warehouseId === null ? null : warehouses.get(a.warehouseId)?.name, `HSD ${formatDay(b.expiryDate)}`]
        .filter((x) => x !== null && x !== undefined).join(' · ')
      : request === undefined ? null : `Phiếu ${request}`
    return (
      <li key={`${a.kind}|${a.lineId ?? ''}|${a.materialId ?? ''}|${a.batchId ?? ''}|${a.warehouseId ?? ''}|${n}`}
        style={{ display: 'flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap', ...type.body }}
      >
        <AlertTag kind={a.kind} days={a.kind === 'late_delivery' ? a.days : null} />
        {name !== null && (href === null ? <span>{name}</span> : <Link to={href}>{name}</Link>)}
        {where !== null && <span style={{ color: palette.textTertiary }}>{where}</span>}
      </li>
    )
  }

  const items: Array<{ key: string; label: ReactNode; children: ReactNode }> = groups.map((g) => ({
    key: g.severity,
    label: (
      <Header count={g.count} kinds={kindCounts(g)}>
        <StatusPill tone={TONE[g.severity]}>{SEVERITY_LABEL[g.severity]}</StatusPill>
      </Header>
    ),
    children: (
      <Collapse
        size="small"
        expandIconPosition="end"
        items={g.projects.map((p) => ({
          key: p.projectId ?? 'workshop',
          label: (
            <Header count={p.alerts.length}>
              <span style={type.body}>{p.project === null ? (p.projectId === null ? 'Toàn xưởng' : p.projectId) : projectLabel(p.project)}</span>
            </Header>
          ),
          children: <ul style={LIST}>{p.alerts.map(item)}</ul>,
        }))}
      />
    ),
  }))
  if (withoutEndDate.length > 0) {
    items.push({
      key: 'no-end-date',
      label: (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
          <StatusPill tone="warn">Dự án chưa có ngày kết thúc</StatusPill>
          <span style={{ ...type.caption, color: palette.textTertiary }}>{`${COUNT.format(withoutEndDate.length)} dự án`}</span>
        </span>
      ),
      children: (
        <ul style={LIST}>
          {withoutEndDate.map((p) => (
            <li key={p.id} style={type.body}><Link to={traceUrl({ project: p.code })}>{projectLabel(p)}</Link></li>
          ))}
        </ul>
      ),
    })
  }

  return (
    <div data-testid="vt-alert-panel">
      <Collapse expandIconPosition="end" defaultActiveKey={groups.length === 0 ? [] : [groups[0].severity]} items={items} />
    </div>
  )
}
