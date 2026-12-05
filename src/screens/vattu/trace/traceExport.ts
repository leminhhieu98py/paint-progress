import { VT_ALERT_META } from '../../../domain/vattu/alerts'
import { EVENT_LABEL } from '../../../domain/vattu/assetEvents'
import {
  ASSET_STATUS_LABEL, CONDITION_LABEL, GROUP_LABEL, MOVEMENT_LABEL, formatLate, formatQty,
} from '../../../domain/vattu/format'
import type { DayKey, Material, VtProject } from '../../../domain/vattu/types'
import { formatDateTimeVN } from '../../../lib/format'
import type { VtExportColumn, VtSheet } from '../../../lib/vattu/export'
import { BUCKET_LABEL, alertDetail } from './traceColumns'
import {
  projectLabel, type AlertRow, type AssetLine, type DeliveryRow, type IssueRow, type RequestRow, type ReturnRow,
  type StockLine, type TraceView,
} from './traceModel'

/**
 * The Excel export of every trace (VT-XLS): one sheet per block, each the
 * columns its table on screen shows, numbers and dates as Excel values. By
 * code: Danh mục, Dự trù, Đề xuất, Giao hàng, Cấp phát, Hoàn trả, Tồn kho
 * (+ Tài sản for an asset code), Cảnh báo; by project: the VT-CALC table and
 * the same lists with their material; by batch: Nhật ký lô, Tồn kho, Cấp
 * phát; by asset: Lịch sử.
 */

/** A day as the workbook writes it (`vtDayCell`, passed in so ExcelJS's module loads only on export). */
type DayCell = (day: DayKey | null) => Date | string | null

type Col<T> = VtExportColumn<T>

const sheet = <T,>(sheetName: string, title: string, columns: Col<T>[], rows: T[]): VtSheet<unknown> =>
  ({ sheetName, title, columns, rows }) as unknown as VtSheet<unknown>

const PCT_FMT = '0.0%'
const SEVERITY_LABEL = { red: 'Đỏ', orange: 'Cam', yellow: 'Vàng' } as const

/** The list's other side: by code the project, by project the material. */
interface Scope { material: boolean }

function sideColumns<T>(scope: Scope, project: (r: T) => VtProject | null, material: (r: T) => Material | null): Col<T>[] {
  return scope.material
    ? [
      { header: 'Mã', value: (r) => material(r)?.code ?? null, width: 18 },
      { header: 'Tên', value: (r) => material(r)?.name ?? null, width: 36 },
      { header: 'ĐVT', value: (r) => material(r)?.unit ?? null },
    ]
    : [{ header: 'Dự án', value: (r) => projectLabel(project(r)), width: 30 }]
}

function requestSheet(title: string, rows: RequestRow[], scope: Scope, day: DayCell): VtSheet<unknown> {
  return sheet<RequestRow>('Đề xuất', title, [
    { header: 'Số phiếu', value: (r) => r.request.number, width: 30 },
    ...sideColumns<RequestRow>(scope, (r) => r.project, (r) => r.material),
    { header: 'Ngày đề xuất', value: (r) => day(r.request.requestDate) },
    { header: 'Ngày cần hàng', value: (r) => day(r.line.needBy) },
    { header: 'Số lượng', value: (r) => r.line.qty },
    { header: 'Đã giao', value: (r) => r.delivered },
    { header: 'Trạng thái', value: (r) => r.status, width: 20 },
    { header: 'Trễ (ngày)', value: (r) => r.lateDays },
    { header: 'Người duyệt', value: (r) => r.request.approverName, width: 20 },
    { header: 'YCXK', value: (r) => r.line.ycxkNo, width: 18 },
  ], rows)
}

function deliverySheet(title: string, rows: DeliveryRow[], scope: Scope, day: DayCell): VtSheet<unknown> {
  return sheet<DeliveryRow>('Giao hàng', title, [
    { header: 'Ngày giao', value: (r) => day(r.delivery.deliveredOn) },
    { header: 'Số phiếu', value: (r) => r.request?.number ?? null, width: 30 },
    ...sideColumns<DeliveryRow>(scope, (r) => r.project, (r) => r.material),
    { header: 'Số lượng', value: (r) => r.delivery.qty },
    { header: 'Còn thiếu', value: (r) => r.short },
    { header: 'Trễ (ngày)', value: (r) => r.lateDays },
    { header: 'Kho nhận', value: (r) => r.warehouse, width: 20 },
    {
      header: 'Nhập kho tại', width: 36,
      value: (r) => (r.putAway.length === 0 ? null
        : r.putAway.map((p) => `${p.place}${p.batchNo === null ? '' : ` · ${p.batchNo}`}: ${formatQty(p.qty)}`).join('; ')),
    },
  ], rows)
}

function issueSheet(title: string, rows: IssueRow[], scope: Scope, day: DayCell): VtSheet<unknown> {
  return sheet<IssueRow>('Cấp phát', title, [
    { header: 'Ngày cấp', value: (r) => day(r.issue.issuedOn) },
    ...sideColumns<IssueRow>(scope, (r) => r.project, (r) => r.material),
    { header: 'Số lượng', value: (r) => r.line.qty },
    { header: 'Người đề nghị', value: (r) => r.requester, width: 22 },
    { header: 'Người cấp', value: (r) => r.issuer, width: 22 },
    { header: 'Người nhận', value: (r) => r.receiver, width: 22 },
    { header: 'Vị trí sử dụng', value: (r) => r.usageLocation, width: 20 },
    { header: 'Lô', value: (r) => r.batch?.batchNo ?? null, width: 16 },
    { header: 'Mã quản lý', value: (r) => r.asset?.mgmtCode ?? null, width: 16 },
    { header: 'Lấy từ', value: (r) => r.place, width: 22 },
    { header: 'Người ghi', value: (r) => r.issue.createdByName, width: 22 },
    { header: 'Ghi lúc', value: (r) => formatDateTimeVN(r.issue.createdAt) || null, width: 18 },
  ], rows)
}

function returnSheet(title: string, rows: ReturnRow[], scope: Scope, day: DayCell): VtSheet<unknown> {
  return sheet<ReturnRow>('Hoàn trả', title, [
    { header: 'Ngày trả', value: (r) => day(r.ret.returnedOn) },
    { header: 'Mã quản lý', value: (r) => r.asset?.mgmtCode ?? null, width: 16 },
    ...(scope.material ? sideColumns<ReturnRow>(scope, () => null, (r) => r.material).slice(0, 2) : []),
    { header: 'Dự án', value: (r) => projectLabel(r.project), width: 30 },
    { header: 'Số lượng', value: () => 1 },
    { header: 'Người trả', value: (r) => r.returner, width: 22 },
    { header: 'Người tiếp nhận', value: (r) => r.receiver, width: 22 },
    { header: 'Tình trạng', value: (r) => CONDITION_LABEL[r.ret.condition], width: 26 },
    { header: 'Phân loại', value: (r) => BUCKET_LABEL[r.bucket] },
    { header: 'Kho nhận', value: (r) => r.place, width: 22 },
  ], rows)
}

function stockSheet(title: string, rows: StockLine[], day: DayCell): VtSheet<unknown> {
  return sheet<StockLine>('Tồn kho', title, [
    { header: 'Kho / Vị trí', value: (r) => r.place || null, width: 24 },
    { header: 'Lô', value: (r) => (r.assets ? 'Tài sản' : (r.batch?.batchNo ?? null)), width: 16 },
    { header: 'HSD', value: (r) => day(r.batch?.expiryDate ?? null) },
    { header: 'Số lượng', value: (r) => r.qty },
  ], rows)
}

function assetSheet(title: string, rows: AssetLine[]): VtSheet<unknown> {
  return sheet<AssetLine>('Tài sản', title, [
    { header: 'Mã quản lý', value: (r) => r.asset.mgmtCode, width: 16 },
    { header: 'Trạng thái', value: (r) => ASSET_STATUS_LABEL[r.asset.status] },
    { header: 'Kho / Vị trí', value: (r) => r.place, width: 24 },
    { header: 'Dự án', value: (r) => projectLabel(r.project), width: 30 },
    { header: 'Người giữ', value: (r) => r.holder, width: 22 },
  ], rows)
}

function alertSheet(title: string, rows: AlertRow[]): VtSheet<unknown> {
  return sheet<AlertRow>('Cảnh báo', title, [
    { header: 'Cảnh báo', value: (r) => VT_ALERT_META[r.alert.kind].title, width: 36 },
    { header: 'Mức', value: (r) => SEVERITY_LABEL[r.alert.severity] },
    { header: 'Dự án', value: (r) => projectLabel(r.project), width: 30 },
    { header: 'Mã', value: (r) => r.material?.code ?? null, width: 18 },
    { header: 'Lô', value: (r) => r.batch?.batchNo ?? null, width: 16 },
    { header: 'Kho', value: (r) => r.warehouse, width: 20 },
    {
      header: 'Chi tiết', width: 36,
      value: (r) => (r.alert.kind === 'late_delivery' && r.alert.days !== null ? formatLate(r.alert.days) : alertDetail(r)),
    },
  ], rows)
}

/** The sheets of the trace shown, in the order of its blocks. */
export function traceSheets(view: TraceView, day: DayCell): VtSheet<unknown>[] {
  switch (view.kind) {
    case 'material': {
      const { t } = view
      const m = t.material
      const title = `Truy xuất ${m.code} · ${m.name}`
      const scope = { material: false }
      return [
        sheet<Material>('Danh mục', title, [
          { header: 'Mã', value: (x) => x.code, width: 18 },
          { header: 'Tên', value: (x) => x.name, width: 36 },
          { header: 'Quy cách', value: (x) => x.spec, width: 24 },
          { header: 'ĐVT', value: (x) => x.unit },
          { header: 'Nhóm', value: (x) => GROUP_LABEL[x.grp] },
          { header: 'Quản lý theo Batch', value: (x) => (x.batchTracked ? 'Có' : 'Không') },
          { header: 'Ngưỡng tồn kho', value: (x) => x.warnThreshold },
          { header: 'Đơn giá', value: (x) => x.unitPrice },
          { header: 'Trạng thái', value: (x) => (x.active ? 'Đang sử dụng' : 'Ngừng sử dụng') },
        ], [m]),
        sheet<{ label: string | null; qty: number }>('Dự trù', title, [
          { header: 'Dự án', value: (r) => r.label, width: 30 },
          { header: 'Budget', value: (r) => r.qty },
        ], [...t.budget.rows.map((r) => ({ label: projectLabel(r.project), qty: r.qty })), { label: 'Tổng', qty: t.budget.total }]),
        requestSheet(title, t.requests.rows, scope, day),
        deliverySheet(title, t.deliveries.rows, scope, day),
        issueSheet(title, t.issues.rows, scope, day),
        returnSheet(title, t.returns.rows, scope, day),
        stockSheet(title, t.stock.rows, day),
        ...(t.stock.assetRows.length > 0 ? [assetSheet(title, t.stock.assetRows)] : []),
        alertSheet(title, t.alerts),
      ]
    }
    case 'project': {
      const { t } = view
      const title = `Truy xuất dự án ${projectLabel(t.project) ?? ''}`
      const scope = { material: true }
      type CalcLine = ProjectRows[number]
      return [
        sheet<CalcLine>('Vật tư', title, [
          { header: 'Mã', value: (r) => r.material?.code ?? null, width: 18 },
          { header: 'Tên', value: (r) => r.material?.name ?? null, width: 36 },
          { header: 'ĐVT', value: (r) => r.material?.unit ?? null },
          { header: 'Dự trù', value: (r) => r.calc.budget },
          { header: 'Đã đề xuất', value: (r) => r.calc.requested },
          { header: '% đã đề xuất', value: (r) => r.calc.pctRequested, numFmt: PCT_FMT },
          { header: 'Đã giao', value: (r) => r.calc.delivered },
          { header: 'Chưa giao', value: (r) => r.calc.undelivered },
          { header: 'Đã cấp phát', value: (r) => r.calc.issued },
          { header: 'Hoàn trả', value: (r) => r.calc.returned },
          { header: '% đã sử dụng', value: (r) => r.calc.pctUsed, numFmt: PCT_FMT },
          { header: 'Budget còn lại', value: (r) => r.calc.budgetLeft },
          { header: 'Tồn kho (dự án)', value: (r) => r.calc.projectStock },
          { header: 'Nhu cầu mua thêm', value: (r) => r.calc.needToBuy },
        ], t.rows),
        requestSheet(title, t.requests.rows, scope, day),
        deliverySheet(title, t.deliveries.rows, scope, day),
        issueSheet(title, t.issues.rows, scope, day),
        returnSheet(title, t.returns.rows, scope, day),
        alertSheet(title, t.alerts),
      ]
    }
    case 'batch': {
      const { t } = view
      const title = `Truy xuất lô ${t.batch.batchNo}${t.material === null ? '' : ` · ${t.material.code}`}`
      return [
        sheet<BatchLedger>('Nhật ký lô', title, [
          { header: 'Ngày', value: (r) => day(r.movement.occurredOn) },
          { header: 'Nghiệp vụ', value: (r) => MOVEMENT_LABEL[r.movement.kind] },
          { header: 'Kho / Vị trí', value: (r) => r.place, width: 24 },
          { header: 'Số lượng', value: (r) => r.movement.qty },
          { header: 'Dự án', value: (r) => projectLabel(r.project), width: 30 },
          { header: 'Số phiếu', value: (r) => r.requestNumber, width: 30 },
          { header: 'Lý do', value: (r) => r.movement.reason, width: 30 },
        ], t.ledger),
        stockSheet(title, t.stock, day),
        issueSheet(title, t.issues, { material: false }, day),
      ]
    }
    default: {
      const { t } = view
      return [
        sheet<AssetEventLine>('Lịch sử', `Truy xuất tài sản ${t.asset.mgmtCode}`, [
          { header: 'Ngày', value: (r) => day(r.event.eventOn) },
          { header: 'Sự kiện', value: (r) => EVENT_LABEL[r.event.kind] },
          { header: 'Dự án', value: (r) => projectLabel(r.project), width: 30 },
          { header: 'Người', value: (r) => r.event.personName, width: 22 },
          { header: 'Kho / Vị trí', value: (r) => r.place, width: 24 },
          { header: 'Tình trạng', value: (r) => (r.condition === null ? null : CONDITION_LABEL[r.condition]), width: 26 },
          { header: 'Ghi chú', value: (r) => r.event.note, width: 30 },
          { header: 'Người ghi', value: (r) => r.event.createdByName, width: 22 },
        ], t.events),
      ]
    }
  }
}

type ProjectRows = Extract<TraceView, { kind: 'project' }>['t']['rows']
type BatchLedger = Extract<TraceView, { kind: 'batch' }>['t']['ledger'][number]
type AssetEventLine = Extract<TraceView, { kind: 'asset' }>['t']['events'][number]

/** The trace shown as a workbook, a sheet per block. */
export async function exportTrace(view: TraceView): Promise<Blob> {
  const { buildVtWorkbookXlsx, vtDayCell } = await import('../../../lib/vattu/export')
  return buildVtWorkbookXlsx(traceSheets(view, vtDayCell))
}
