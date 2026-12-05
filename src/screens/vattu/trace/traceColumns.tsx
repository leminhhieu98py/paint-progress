import type { ColumnsType } from 'antd/es/table'
import { StatusPill, type StatusTone } from '../../../components/StatusPill'
import type { LineStatus } from '../../../domain/vattu/calc'
import {
  ASSET_STATUS_LABEL, CONDITION_LABEL, MISSING, formatDay, formatLate, formatQty,
} from '../../../domain/vattu/format'
import type { AssetStatus, Batch, Material, VtProject } from '../../../domain/vattu/types'
import { AlertTag } from '../components/AlertTag'
import {
  projectLabel, type AlertRow, type AssetLine, type DeliveryRow, type IssueRow, type RequestRow, type ReturnBucket,
  type ReturnRow, type StockLine,
} from './traceModel'
import { requestsHref, traceHref } from './traceSearch'
import { TraceLink } from './TraceTable'

/**
 * The tables of Truy xuất: one column set per list, shared by the traces
 * by code and by project (the project's adds the material, the code's the
 * project). Codes, batch numbers, Mã quản lý, projects and phiếu numbers
 * link to their own trace (or to Đề xuất mua for a phiếu), so a reader
 * follows the chain the request asks for: code → project → phiếu →
 * delivery → kho → issue → person → return.
 */

export const text = (v: string | null | undefined): string => v ?? MISSING

/** The tone of a request line's status (C6), as Đề xuất mua shows it. */
const LINE_STATUS_TONE: Record<LineStatus, StatusTone> = {
  'Đã đề xuất': 'slate',
  'Đang mua': 'info',
  'Đang giao': 'accent',
  'Nhận một phần': 'gold',
  'Đã nhận đủ': 'ok',
  'Đã nhập kho một phần': 'gold',
  'Đã nhập kho': 'ok',
  'Giao thiếu (đóng)': 'warn',
  Huỷ: 'off',
}

export const ASSET_STATUS_TONE: Record<AssetStatus, StatusTone> = {
  in_stock: 'ok', issued: 'info', repair: 'warn', disposed: 'off',
}

export const BUCKET_LABEL: Record<ReturnBucket, string> = { good: 'Tốt', repair: 'Chờ sửa', disposed: 'Thanh lý' }
export const BUCKET_TONE: Record<ReturnBucket, StatusTone> = { good: 'ok', repair: 'warn', disposed: 'off' }


export const materialLink = (m: Material | null) => (m === null ? MISSING : <TraceLink to={traceHref({ code: m.code })}>{m.code}</TraceLink>)
export const projectLink = (p: VtProject | null) => (p === null ? MISSING : <TraceLink to={traceHref({ project: p.code })}>{projectLabel(p)}</TraceLink>)
export const batchLink = (b: Batch | null, m: Material | null) => (b === null ? MISSING : (
  <TraceLink to={traceHref(m === null ? { batch: b.batchNo } : { batch: b.batchNo, code: m.code })}>{b.batchNo}</TraceLink>
))
export const assetLink = (code: string | null | undefined) => (code ? <TraceLink to={traceHref({ asset: code })}>{code}</TraceLink> : MISSING)
const requestLink = (number: string | null | undefined) => (number ? <TraceLink to={requestsHref(number)}>{number}</TraceLink> : MISSING)

const late = (days: number | null) => (days === null ? MISSING : <StatusPill tone="danger">{formatLate(days)}</StatusPill>)

/** What the list's rows are scoped by; the other side becomes columns. */
export interface ListScope { material: boolean; project: boolean }

function materialColumns<T>(scope: ListScope, of: (r: T) => Material | null): ColumnsType<T> {
  if (!scope.material) return []
  return [
    { title: 'Mã', key: 'code', render: (_, r) => materialLink(of(r)) },
    { title: 'Tên', key: 'name', render: (_, r) => text(of(r)?.name) },
    { title: 'ĐVT', key: 'unit', render: (_, r) => text(of(r)?.unit) },
  ]
}

function projectColumn<T>(scope: ListScope, of: (r: T) => VtProject | null): ColumnsType<T> {
  return scope.project ? [{ title: 'Dự án', key: 'project', render: (_, r) => projectLink(of(r)) }] : []
}

export function requestColumns(scope: ListScope): ColumnsType<RequestRow> {
  return [
    { title: 'Số phiếu', key: 'number', render: (_, r) => requestLink(r.request.number) },
    ...projectColumn<RequestRow>(scope, (r) => r.project),
    ...materialColumns<RequestRow>(scope, (r) => r.material),
    { title: 'Ngày đề xuất', key: 'date', align: 'center', render: (_, r) => formatDay(r.request.requestDate) },
    { title: 'Ngày cần hàng', key: 'needBy', align: 'center', render: (_, r) => formatDay(r.line.needBy) },
    { title: 'Số lượng', key: 'qty', align: 'center', render: (_, r) => formatQty(r.line.qty) },
    { title: 'Đã giao', key: 'delivered', align: 'center', render: (_, r) => formatQty(r.delivered) },
    {
      title: 'Trạng thái', key: 'status', align: 'center',
      render: (_, r) => <StatusPill tone={LINE_STATUS_TONE[r.status]}>{r.status}</StatusPill>,
    },
    { title: 'Trễ', key: 'late', align: 'center', render: (_, r) => late(r.lateDays) },
    { title: 'Người duyệt', key: 'approver', render: (_, r) => text(r.request.approverName) },
    { title: 'YCXK', key: 'ycxk', render: (_, r) => requestLink(r.line.ycxkNo) },
  ]
}

export function deliveryColumns(scope: ListScope): ColumnsType<DeliveryRow> {
  return [
    { title: 'Ngày giao', key: 'date', align: 'center', render: (_, r) => formatDay(r.delivery.deliveredOn) },
    { title: 'Số phiếu', key: 'number', render: (_, r) => requestLink(r.request?.number) },
    ...projectColumn<DeliveryRow>(scope, (r) => r.project),
    ...materialColumns<DeliveryRow>(scope, (r) => r.material),
    { title: 'Số lượng', key: 'qty', align: 'center', render: (_, r) => formatQty(r.delivery.qty) },
    {
      title: 'Đủ / thiếu', key: 'short', align: 'center',
      render: (_, r) => (r.short === 0
        ? <StatusPill tone="ok">Đủ</StatusPill>
        : <StatusPill tone="warn">{`Thiếu ${formatQty(r.short)}`}</StatusPill>),
    },
    { title: 'Trễ', key: 'late', align: 'center', render: (_, r) => late(r.lateDays) },
    { title: 'Kho nhận', key: 'warehouse', render: (_, r) => text(r.warehouse) },
    {
      title: 'Nhập kho tại', key: 'putAway',
      render: (_, r) => (r.putAway.length === 0 ? MISSING : (
        <span style={{ display: 'inline-flex', flexDirection: 'column' }}>
          {r.putAway.map((p) => (
            <span key={`${p.place}|${p.batchNo ?? ''}`}>
              {`${p.place}${p.batchNo === null ? '' : ` · ${p.batchNo}`}: ${formatQty(p.qty)}`}
            </span>
          ))}
        </span>
      )),
    },
  ]
}

export function issueColumns(scope: ListScope): ColumnsType<IssueRow> {
  return [
    { title: 'Ngày cấp', key: 'date', align: 'center', render: (_, r) => formatDay(r.issue.issuedOn) },
    ...projectColumn<IssueRow>(scope, (r) => r.project),
    ...materialColumns<IssueRow>(scope, (r) => r.material),
    { title: 'Số lượng', key: 'qty', align: 'center', render: (_, r) => formatQty(r.line.qty) },
    { title: 'Người đề nghị', key: 'requester', render: (_, r) => text(r.requester) },
    { title: 'Người cấp', key: 'issuer', render: (_, r) => text(r.issuer) },
    { title: 'Người nhận', key: 'receiver', render: (_, r) => text(r.receiver) },
    { title: 'Vị trí sử dụng', key: 'usage', render: (_, r) => text(r.usageLocation) },
    {
      title: 'Lô / Tài sản', key: 'batch',
      render: (_, r) => (r.asset !== null ? assetLink(r.asset.mgmtCode) : batchLink(r.batch, r.material)),
    },
    { title: 'Lấy từ', key: 'place', render: (_, r) => text(r.place) },
  ]
}

export function returnColumns(scope: ListScope): ColumnsType<ReturnRow> {
  return [
    { title: 'Ngày trả', key: 'date', align: 'center', render: (_, r) => formatDay(r.ret.returnedOn) },
    { title: 'Mã quản lý', key: 'asset', render: (_, r) => assetLink(r.asset?.mgmtCode) },
    ...materialColumns<ReturnRow>(scope, (r) => r.material).slice(0, 2),
    { title: 'Dự án', key: 'project', render: (_, r) => projectLink(r.project) },
    { title: 'Số lượng', key: 'qty', align: 'center', render: () => formatQty(1) },
    { title: 'Người trả', key: 'returner', render: (_, r) => text(r.returner) },
    { title: 'Người tiếp nhận', key: 'receiver', render: (_, r) => text(r.receiver) },
    {
      title: 'Tình trạng', key: 'condition', align: 'center',
      render: (_, r) => <StatusPill tone={BUCKET_TONE[r.bucket]}>{CONDITION_LABEL[r.ret.condition]}</StatusPill>,
    },
    { title: 'Kho nhận', key: 'place', render: (_, r) => text(r.place) },
  ]
}

export function stockColumns(material: Material | null): ColumnsType<StockLine> {
  return [
    { title: 'Kho / Vị trí', key: 'place', render: (_, r) => text(r.place || null) },
    { title: 'Lô', key: 'batch', render: (_, r) => (r.assets ? 'Tài sản' : batchLink(r.batch, material)) },
    {
      title: 'HSD', key: 'expiry', align: 'center',
      render: (_, r) => (r.batch === null ? MISSING : (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {formatDay(r.batch.expiryDate)}
          {r.expired && <StatusPill tone="danger">Đã hết hạn</StatusPill>}
        </span>
      )),
    },
    { title: 'Số lượng', key: 'qty', align: 'center', render: (_, r) => formatQty(r.qty) },
  ]
}

export function assetColumns(): ColumnsType<AssetLine> {
  return [
    { title: 'Mã quản lý', key: 'code', render: (_, r) => assetLink(r.asset.mgmtCode) },
    {
      title: 'Trạng thái', key: 'status', align: 'center',
      render: (_, r) => <StatusPill tone={ASSET_STATUS_TONE[r.asset.status]}>{ASSET_STATUS_LABEL[r.asset.status]}</StatusPill>,
    },
    { title: 'Kho / Vị trí', key: 'place', render: (_, r) => text(r.place) },
    { title: 'Dự án', key: 'project', render: (_, r) => projectLink(r.project) },
    { title: 'Người giữ', key: 'holder', render: (_, r) => text(r.holder) },
  ]
}

/** What an alert is about, in words (spec §5): how far over, how late, how close. */
export function alertDetail(r: AlertRow): string {
  const { alert: a } = r
  const unit = r.material?.unit ?? ''
  const qty = (n: number | null) => `${formatQty(n)}${unit === '' ? '' : ` ${unit}`}`
  const toEnd = (d: number | null) => (d === null ? MISSING : d < 0 ? `đã kết thúc ${-d} ngày` : `còn ${d} ngày đến kết thúc`)
  switch (a.kind) {
    case 'over_request':
    case 'over_received':
    case 'over_budget':
    case 'workshop_over':
      return `vượt ${qty(a.value)}`
    case 'project_end_short':
      return `còn thiếu ${qty(a.value)} · ${toEnd(a.days)}`
    case 'no_request':
    case 'no_ycxk':
      return toEnd(a.days)
    case 'batch_expired':
      return `hết hạn ${a.days ?? 0} ngày`
    case 'batch_expiring':
      return `còn ${a.days ?? 0} ngày`
    case 'below_threshold':
      return `tồn ${qty(a.value)}`
    default:
      return MISSING
  }
}

export function alertColumns(scope: ListScope): ColumnsType<AlertRow> {
  return [
    {
      title: 'Cảnh báo', key: 'kind', align: 'center',
      render: (_, r) => <AlertTag kind={r.alert.kind} days={r.alert.kind === 'late_delivery' ? r.alert.days : null} />,
    },
    ...projectColumn<AlertRow>(scope, (r) => r.project),
    ...(scope.material ? [{ title: 'Mã', key: 'code', render: (_: unknown, r: AlertRow) => materialLink(r.material) }] : []),
    { title: 'Lô', key: 'batch', render: (_, r) => batchLink(r.batch, r.material) },
    { title: 'Kho', key: 'warehouse', render: (_, r) => text(r.warehouse) },
    { title: 'Chi tiết', key: 'detail', render: (_, r) => alertDetail(r) },
  ]
}
