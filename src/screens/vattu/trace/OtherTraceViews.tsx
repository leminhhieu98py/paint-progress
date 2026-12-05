import { StatusPill, type StatusTone } from '../../../components/StatusPill'
import {
  ASSET_STATUS_LABEL, CONDITION_LABEL, MISSING, MOVEMENT_LABEL, PROJECT_STATUS_LABEL, formatDay, formatPct, formatQty,
} from '../../../domain/vattu/format'
import { PHASE_LABEL } from '../../../domain/vattu/phase'
import type { AssetEventKind, MovementKind } from '../../../domain/vattu/types'
import { Block, Pad } from './MaterialTraceView'
import { RETURN_BUCKET, type AssetTrace, type BatchTrace, type ProjectTrace } from './traceModel'
import { requestsHref } from './traceSearch'
import {
  ASSET_STATUS_TONE, BUCKET_TONE, alertColumns, deliveryColumns, issueColumns, materialLink, projectLink,
  requestColumns, returnColumns, stockColumns, text,
} from './traceColumns'
import { TraceFacts, TraceLink, TraceTable } from './TraceTable'

const COUNT = new Intl.NumberFormat('vi-VN')
const PROJECT_SCOPE = { material: true, project: false }

/**
 * The trace of a project (TRC-2): per material the VT-CALC row as Budget
 * shows it (spec §4), then the phiếu, deliveries, issues and returns of the
 * project and its alerts. Quantities are never summed across materials
 * (R-UNITS).
 */
export function ProjectTraceView({ t }: { t: ProjectTrace }) {
  const p = t.project
  const late = t.requests.rows.filter((r) => r.lateDays !== null).length
  return (
    <>
      <Block title="Dự án">
        <Pad>
          <TraceFacts items={[
            { key: 'code', label: 'Mã dự án', value: p.code },
            { key: 'name', label: 'Tên dự án', value: p.name },
            { key: 'manager', label: 'GS phụ trách', value: text(p.manager) },
            { key: 'start', label: 'Ngày bắt đầu', value: formatDay(p.startDate) },
            { key: 'end', label: 'Ngày kết thúc', value: formatDay(p.endDate) },
            { key: 'phase', label: 'Giai đoạn', value: p.phase === null ? MISSING : PHASE_LABEL[p.phase] },
            { key: 'status', label: 'Trạng thái', value: PROJECT_STATUS_LABEL[String(p.active) as 'true' | 'false'] },
          ]} />
        </Pad>
      </Block>

      <Block title="Vật tư của dự án" facts={[{ value: COUNT.format(t.rows.length), label: 'mã' }]}>
        <TraceTable
          rows={t.rows}
          scope={p.id}
          empty="Dự án chưa có vật tư"
          columns={[
            { title: 'Mã', key: 'code', render: (_, r) => materialLink(r.material) },
            { title: 'Tên', key: 'name', render: (_, r) => text(r.material?.name) },
            { title: 'ĐVT', key: 'unit', render: (_, r) => text(r.material?.unit) },
            { title: 'Dự trù', key: 'budget', align: 'center', render: (_, r) => formatQty(r.calc.budget) },
            { title: 'Đã đề xuất', key: 'requested', align: 'center', render: (_, r) => formatQty(r.calc.requested) },
            { title: '% đã đề xuất', key: 'pctRequested', align: 'center', render: (_, r) => formatPct(r.calc.pctRequested) },
            { title: 'Đã giao', key: 'delivered', align: 'center', render: (_, r) => formatQty(r.calc.delivered) },
            { title: 'Chưa giao', key: 'undelivered', align: 'center', render: (_, r) => formatQty(r.calc.undelivered) },
            { title: 'Đã cấp phát', key: 'issued', align: 'center', render: (_, r) => formatQty(r.calc.issued) },
            { title: 'Hoàn trả', key: 'returned', align: 'center', render: (_, r) => formatQty(r.calc.returned) },
            { title: '% đã sử dụng', key: 'pctUsed', align: 'center', render: (_, r) => formatPct(r.calc.pctUsed) },
            { title: 'Budget còn lại', key: 'left', align: 'center', render: (_, r) => formatQty(r.calc.budgetLeft) },
            { title: 'Tồn kho (dự án)', key: 'stock', align: 'center', render: (_, r) => formatQty(r.calc.projectStock) },
            { title: 'Nhu cầu mua thêm', key: 'need', align: 'center', render: (_, r) => formatQty(r.calc.needToBuy) },
          ]}
        />
      </Block>

      <Block
        title="Đề xuất mua"
        facts={[
          { value: COUNT.format(t.requests.rows.length), label: 'dòng' },
          late > 0 && { value: COUNT.format(late), label: 'dòng trễ', tone: 'warning' },
        ]}
      >
        <TraceTable rows={t.requests.rows} scope={p.id} empty="Chưa có phiếu đề xuất" columns={requestColumns(PROJECT_SCOPE)} />
      </Block>
      <Block title="Giao hàng" facts={[{ value: COUNT.format(t.deliveries.rows.length), label: 'lần giao' }]}>
        <TraceTable rows={t.deliveries.rows} scope={p.id} empty="Chưa giao hàng" columns={deliveryColumns(PROJECT_SCOPE)} />
      </Block>
      <Block title="Cấp phát" facts={[{ value: COUNT.format(t.issues.rows.length), label: 'dòng' }]}>
        <TraceTable rows={t.issues.rows} scope={p.id} empty="Chưa cấp phát" columns={issueColumns(PROJECT_SCOPE)} />
      </Block>
      <Block
        title="Hoàn trả"
        facts={t.returns.total === 0 ? [] : [
          { value: `Tốt ${COUNT.format(t.returns.good)}` },
          { value: `Chờ sửa ${COUNT.format(t.returns.repair)}` },
          { value: `Thanh lý ${COUNT.format(t.returns.disposed)}` },
        ]}
      >
        <TraceTable rows={t.returns.rows} scope={p.id} empty="Chưa có phiếu trả" columns={returnColumns(PROJECT_SCOPE)} />
      </Block>
      <Block title="Cảnh báo" facts={[t.alerts.length > 0 && { value: COUNT.format(t.alerts.length), label: 'cảnh báo', tone: 'warning' }]}>
        <TraceTable rows={t.alerts} scope={p.id} empty="Không có cảnh báo" columns={alertColumns(PROJECT_SCOPE)} />
      </Block>
    </>
  )
}

/** Stock in, stock out, a count. */
const MOVEMENT_TONE: Record<MovementKind, StatusTone> = {
  opening: 'ok', putaway: 'ok', other_in: 'ok', transfer_in: 'ok', issue: 'info', transfer_out: 'info', adjust: 'slate',
}

/** The trace of a batch (TRC-3): its put-away and every later movement, the stock now, the issues with their receivers. */
export function BatchTraceView({ t }: { t: BatchTrace }) {
  const b = t.batch
  const unit = t.material?.unit ?? ''
  const expiry = t.daysLeft < 0
    ? <StatusPill tone="danger">{`Đã hết hạn ${-t.daysLeft} ngày`}</StatusPill>
    : <StatusPill tone={t.alerts.some((a) => a.alert.kind === 'batch_expiring') ? 'warn' : 'ok'}>{`Còn ${t.daysLeft} ngày`}</StatusPill>
  return (
    <>
      <Block title="Lô">
        <Pad>
          <TraceFacts items={[
            { key: 'no', label: 'Số lô', value: b.batchNo },
            { key: 'material', label: 'Mã vật tư', value: materialLink(t.material) },
            { key: 'name', label: 'Tên vật tư', value: text(t.material?.name) },
            { key: 'mfg', label: 'NSX', value: formatDay(b.mfgDate) },
            { key: 'exp', label: 'HSD', value: <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>{formatDay(b.expiryDate)}{expiry}</span> },
            { key: 'stock', label: 'Tồn hiện tại', value: `${formatQty(t.total)}${unit === '' ? '' : ` ${unit}`}` },
          ]} />
        </Pad>
      </Block>
      <Block title="Nhật ký lô" facts={[{ value: COUNT.format(t.ledger.length), label: 'nghiệp vụ' }]}>
        <TraceTable
          rows={t.ledger}
          scope={b.id}
          empty="Chưa có nghiệp vụ"
          columns={[
            { title: 'Ngày', key: 'date', align: 'center', render: (_, r) => formatDay(r.movement.occurredOn) },
            {
              title: 'Nghiệp vụ', key: 'kind', align: 'center',
              render: (_, r) => <StatusPill tone={MOVEMENT_TONE[r.movement.kind]}>{MOVEMENT_LABEL[r.movement.kind]}</StatusPill>,
            },
            { title: 'Kho / Vị trí', key: 'place', render: (_, r) => text(r.place) },
            { title: 'Số lượng', key: 'qty', align: 'center', render: (_, r) => formatQty(r.movement.qty) },
            { title: 'Dự án', key: 'project', render: (_, r) => projectLink(r.project) },
            {
              title: 'Số phiếu', key: 'number',
              render: (_, r) => (r.requestNumber === null ? MISSING : <TraceLink to={requestsHref(r.requestNumber)}>{r.requestNumber}</TraceLink>),
            },
            { title: 'Lý do', key: 'reason', render: (_, r) => text(r.movement.reason) },
          ]}
        />
      </Block>
      <Block title="Tồn hiện tại" facts={[{ value: `${formatQty(t.total)}${unit === '' ? '' : ` ${unit}`}` }]}>
        <TraceTable rows={t.stock} scope={b.id} empty="Hết tồn kho" columns={stockColumns(t.material)} />
      </Block>
      <Block title="Cấp phát" facts={[{ value: COUNT.format(t.issues.length), label: 'dòng' }]}>
        <TraceTable rows={t.issues} scope={b.id} empty="Chưa cấp phát" columns={issueColumns({ material: false, project: true })} />
      </Block>
      {t.alerts.length > 0 && (
        <Block title="Cảnh báo" facts={[{ value: COUNT.format(t.alerts.length), label: 'cảnh báo', tone: 'warning' }]}>
          <TraceTable rows={t.alerts} scope={b.id} empty="Không có cảnh báo" columns={alertColumns({ material: false, project: false })} />
        </Block>
      )}
    </>
  )
}

const EVENT_LABEL: Record<AssetEventKind, string> = {
  register: 'Đăng ký',
  issue: 'Cấp phát',
  return: 'Hoàn trả',
  repair_done: 'Sửa xong',
  dispose: 'Thanh lý',
  transfer: 'Chuyển kho',
  edit: 'Sửa thông tin',
  issue_cancel: 'Huỷ cấp phát',
  return_cancel: 'Huỷ phiếu trả',
  deactivate: 'Huỷ đăng ký',
}

const EVENT_TONE: Record<AssetEventKind, StatusTone> = {
  register: 'accent', issue: 'info', return: 'ok', repair_done: 'ok', dispose: 'off', transfer: 'slate', edit: 'slate',
  issue_cancel: 'warn', return_cancel: 'warn', deactivate: 'off',
}

/** The trace of an asset by Mã quản lý (TRC-4): what it is, where it is now, and every event, the newest first. */
export function AssetTraceView({ t }: { t: AssetTrace }) {
  const a = t.asset
  return (
    <>
      <Block title="Tài sản">
        <Pad>
          <TraceFacts items={[
            { key: 'code', label: 'Mã quản lý', value: a.mgmtCode },
            { key: 'name', label: 'Tên', value: a.name },
            { key: 'full', label: 'Tên đầy đủ', value: text(a.fullName) },
            { key: 'model', label: 'Model', value: text(a.model) },
            { key: 'maker', label: 'Hãng', value: text(a.maker) },
            { key: 'material', label: 'Mã vật tư', value: materialLink(t.material) },
            {
              key: 'status', label: 'Trạng thái',
              value: a.active
                ? <StatusPill tone={ASSET_STATUS_TONE[a.status]}>{ASSET_STATUS_LABEL[a.status]}</StatusPill>
                : <StatusPill tone="off">Đã huỷ đăng ký</StatusPill>,
            },
            { key: 'place', label: 'Kho / Vị trí', value: text(t.place) },
            { key: 'holder', label: 'Người giữ', value: text(a.holder?.name) },
            { key: 'project', label: 'Dự án', value: projectLink(t.project) },
            { key: 'due', label: 'Hạn trả', value: formatDay(a.returnDueOn) },
          ]} />
        </Pad>
      </Block>
      <Block title="Lịch sử" facts={[{ value: COUNT.format(t.events.length), label: 'sự kiện' }]}>
        <TraceTable
          rows={t.events}
          scope={a.id}
          empty="Chưa có sự kiện"
          columns={[
            { title: 'Ngày', key: 'date', align: 'center', render: (_, r) => formatDay(r.event.eventOn) },
            {
              title: 'Sự kiện', key: 'kind', align: 'center',
              render: (_, r) => <StatusPill tone={EVENT_TONE[r.event.kind]}>{EVENT_LABEL[r.event.kind]}</StatusPill>,
            },
            { title: 'Dự án', key: 'project', render: (_, r) => projectLink(r.project) },
            { title: 'Người', key: 'person', render: (_, r) => text(r.event.personName) },
            { title: 'Kho / Vị trí', key: 'place', render: (_, r) => text(r.place) },
            {
              title: 'Tình trạng', key: 'condition', align: 'center',
              render: (_, r) => (r.condition === null ? MISSING : (
                <StatusPill tone={BUCKET_TONE[RETURN_BUCKET[r.condition]]}>{CONDITION_LABEL[r.condition]}</StatusPill>
              )),
            },
            { title: 'Ghi chú', key: 'note', render: (_, r) => text(r.event.note) },
            { title: 'Người ghi', key: 'by', render: (_, r) => text(r.event.createdByName) },
          ]}
        />
      </Block>
    </>
  )
}
