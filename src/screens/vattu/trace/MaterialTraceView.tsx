import { Table } from 'antd'
import type { ReactNode } from 'react'
import type { KeyFact } from '../../../components/KeyFacts'
import { SectionCard } from '../../../components/SectionCard'
import {
  ASSET_STATUS_LABEL, GROUP_LABEL, MISSING, formatMoney, formatPct, formatQty,
} from '../../../domain/vattu/format'
import type { AssetStatus } from '../../../domain/vattu/types'
import { palette, space, type } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { MaterialImage } from '../components/MaterialImage'
import type { MaterialTrace } from './traceModel'
import {
  alertColumns, assetColumns, deliveryColumns, issueColumns, projectLink, requestColumns, returnColumns, stockColumns,
  text,
} from './traceColumns'
import { TraceFacts, TraceTable } from './TraceTable'

const COUNT = new Intl.NumberFormat('vi-VN')
const STATUSES: AssetStatus[] = ['in_stock', 'issued', 'repair', 'disposed']
const CODE_SCOPE = { material: false, project: true }

/** One block of the trace: a card that folds (COL-01), so a phone reads one block at a time. */
export function Block({ title, facts, children }: { title: string; facts?: Array<KeyFact | false>; children: ReactNode }) {
  return (
    <SectionCard title={title} facts={facts} collapsible bodyPadding={0}>
      {children}
    </SectionCard>
  )
}

/** A block's body when it is not a table: the card's own inset. */
export function Pad({ children }: { children: ReactNode }) {
  return <div style={{ padding: space.xl, display: 'flex', flexDirection: 'column', gap: space.lg }}>{children}</div>
}

/**
 * The trace of one material code (TRC-1): the seven blocks of request §10
 * -- Danh mục, Dự trù, Đề xuất mua, Giao hàng, Cấp phát, Hoàn trả, Tồn hiện
 * tại -- and the alerts touching the code, the answer to each question of
 * request §16 in one page.
 */
export function MaterialTraceView({ t }: { t: MaterialTrace }) {
  const phone = useFieldPhone()
  const m = t.material
  const qty = (n: number) => `${formatQty(n)} ${m.unit}`
  const lateDeliveries = t.deliveries.rows.filter((r) => r.lateDays !== null).length

  return (
    <>
      <Block title="1. Danh mục">
        <Pad>
          <div style={{ display: 'flex', gap: space.lg, alignItems: 'flex-start', flexDirection: phone ? 'column' : 'row' }}>
            <MaterialImage path={m.imagePath} version={m.updatedAt} size={phone ? 96 : 120} alt={`Hình ảnh ${m.code}`} />
            <div style={{ flex: '1 1 auto', minWidth: 0, width: phone ? '100%' : undefined }}>
              <TraceFacts items={[
                // A code reads as one token: in the narrow first value column it broke as "003.010.006.02 / 5".
                { key: 'code', label: 'Mã', value: <span style={{ whiteSpace: 'nowrap' }}>{m.code}</span> },
                { key: 'name', label: 'Tên', value: m.name },
                { key: 'spec', label: 'Quy cách', value: text(m.spec) },
                { key: 'unit', label: 'ĐVT', value: m.unit },
                { key: 'group', label: 'Nhóm', value: GROUP_LABEL[m.grp] },
                { key: 'batch', label: 'Quản lý theo Batch', value: m.batchTracked ? 'Có' : 'Không' },
                { key: 'threshold', label: 'Ngưỡng tồn kho', value: formatQty(m.warnThreshold) },
                { key: 'price', label: 'Đơn giá', value: formatMoney(m.unitPrice) },
                { key: 'active', label: 'Trạng thái', value: m.active ? 'Đang sử dụng' : 'Ngừng sử dụng' },
              ]} />
            </div>
          </div>
        </Pad>
      </Block>

      <Block title="2. Dự trù" facts={[{ prefix: 'tổng', value: qty(t.budget.total) }]}>
        <TraceTable
          rows={t.budget.rows}
          scope={m.id}
          empty="Chưa có dự trù"
          columns={[
            { title: 'Dự án', key: 'project', render: (_, r) => projectLink(r.project) },
            { title: 'Budget', key: 'qty', align: 'center', render: (_, r) => formatQty(r.qty) },
          ]}
          summary={t.budget.rows.length > 1 && (
            <Table.Summary.Row>
              <Table.Summary.Cell index={0}><span style={type.bodyStrong}>Tổng</span></Table.Summary.Cell>
              <Table.Summary.Cell index={1} align="center">
                <span style={type.bodyStrong}>{formatQty(t.budget.total)}</span>
              </Table.Summary.Cell>
            </Table.Summary.Row>
          )}
        />
      </Block>

      <Block
        title="3. Đề xuất mua"
        facts={[
          { value: qty(t.requests.total), label: 'đã đề xuất' },
          t.requests.pctOfBudget !== null && { value: `${formatPct(t.requests.pctOfBudget)} Budget` },
        ]}
      >
        <TraceTable rows={t.requests.rows} scope={m.id} empty="Chưa có phiếu đề xuất" columns={requestColumns(CODE_SCOPE)} />
      </Block>

      <Block
        title="4. Giao hàng"
        facts={[
          { value: qty(t.deliveries.total), label: 'đã giao' },
          lateDeliveries > 0 && { value: COUNT.format(lateDeliveries), label: 'lần giao trễ', tone: 'warning' },
        ]}
      >
        <TraceTable rows={t.deliveries.rows} scope={m.id} empty="Chưa giao hàng" columns={deliveryColumns(CODE_SCOPE)} />
      </Block>

      <Block title="5. Cấp phát" facts={[{ value: qty(t.issues.total), label: 'đã cấp phát' }]}>
        <TraceTable rows={t.issues.rows} scope={m.id} empty="Chưa cấp phát" columns={issueColumns(CODE_SCOPE)} />
      </Block>

      <Block
        title="6. Hoàn trả"
        facts={t.returns.total === 0 ? [] : [
          { value: `Tốt ${COUNT.format(t.returns.good)}` },
          { value: `Chờ sửa ${COUNT.format(t.returns.repair)}` },
          { value: `Thanh lý ${COUNT.format(t.returns.disposed)}` },
        ]}
      >
        <TraceTable rows={t.returns.rows} scope={m.id} empty="Chưa có phiếu trả" columns={returnColumns(CODE_SCOPE)} />
      </Block>

      <Block title="7. Tồn hiện tại" facts={[{ value: qty(t.stock.physical), label: 'tồn kho' }]}>
        <Pad>
          <TraceFacts items={[
            { key: 'stock', label: 'Tồn kho', value: qty(t.stock.physical) },
            { key: 'pending', label: 'Đang chờ giao', value: qty(t.stock.pending) },
            { key: 'issued', label: 'Đã cấp phát', value: qty(t.stock.issued) },
            { key: 'returned', label: 'Đã hoàn trả', value: t.stock.assets === null ? MISSING : COUNT.format(t.stock.returned) },
            ...(t.stock.assets === null ? [] : STATUSES.map((s) => ({
              key: s, label: `Tài sản ${ASSET_STATUS_LABEL[s].toLowerCase()}`, value: COUNT.format(t.stock.assets?.[s] ?? 0),
            }))),
          ]} />
        </Pad>
        <TraceTable rows={t.stock.rows} scope={m.id} empty="Hết tồn kho" columns={stockColumns(m)} />
        {t.stock.assetRows.length > 0 && (
          // A second table in the card: space and a hairline apart (RLP-01).
          <div
            role="group"
            aria-label="Tài sản của mã"
            style={{ marginTop: space.lg, paddingTop: space.lg, borderTop: `1px solid ${palette.borderSplit}` }}
          >
            <TraceTable rows={t.stock.assetRows} scope={m.id} empty="Chưa có tài sản" columns={assetColumns()} />
          </div>
        )}
      </Block>

      <Block title="Cảnh báo" facts={[t.alerts.length > 0 && { value: COUNT.format(t.alerts.length), label: 'cảnh báo', tone: 'warning' }]}>
        <TraceTable rows={t.alerts} scope={m.id} empty="Không có cảnh báo" columns={alertColumns(CODE_SCOPE)} />
      </Block>
    </>
  )
}
