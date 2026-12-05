import { SearchOutlined } from '@ant-design/icons'
import { Alert, Button, Input } from 'antd'
import { useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { useTypeScale } from '../../../components/typeScale'
import { useDebouncedValue } from '../../../components/useDebouncedValue'
import { APP_BASE_PATH } from '../../../config'
import { vtToday } from '../../../domain/vattu/dates'
import { MISSING, formatDay, formatQty } from '../../../domain/vattu/format'
import { palette, space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { ExportButton } from '../components/ExportButton'
import { MaterialImage } from '../components/MaterialImage'
import { VtPage } from '../components/VtPage'
import { useVtCan } from '../useVtCan'
import { useVtMasters } from '../vtMasters'
import { PutAwayDialog } from './PutAwayDialog'
import { usePutAwayData } from './putAwayData'
import { RecentStockIn } from './putAwayRecent'
import { buildPendingRows, filterPending, pendingExportColumns, type PendingRow } from './putAwayRows'

const COUNT = new Intl.NumberFormat('vi-VN')
/** The most cards listed; more are reached by typing more. */
const LIST_LIMIT = 50
const DESKTOP_WIDTH = 860

/**
 * Nhận hàng & Nhập kho (STK-1), designed at 390 px first: "Chờ nhập kho"
 * lists every delivery with something left to put away (historical ones
 * never, B30), each with its material's image (C2); a writer taps one to
 * put it away. Writers reach Nhận hàng and Nhập khác from here. The latest
 * stock-ins close the page; the admin may cancel one (B17/B18).
 */
export function InboundScreen() {
  const navigate = useNavigate()
  const type = useTypeScale()
  const phone = useFieldPhone()
  const { can, isAdmin } = useVtCan()
  const writer = can('receive')
  const masters = useVtMasters()
  const { data, error, reload } = usePutAwayData()
  const today = vtToday()
  const m = masters.data
  const [search, setSearch] = useState('')
  const query = useDebouncedValue(search)
  const [open, setOpen] = useState<PendingRow | null>(null)

  const rows = useMemo(
    () => (m === null || data === null ? [] : buildPendingRows(data.pending, { ...m, requests: data.requests })),
    [m, data],
  )
  const shown = useMemo(() => filterPending(rows, query), [rows, query])
  const go = (path: string) => navigate(`${APP_BASE_PATH}/vat-tu/${path}`)
  const loadError = error ?? masters.error?.message ?? null
  const loading = data === null || m === null

  const exportButton = (
    <ExportButton
      section="NhapKho"
      disabled={shown.length === 0}
      build={async () => {
        const { buildVtTableXlsx, vtDayCell } = await import('../../../lib/vattu/export')
        return buildVtTableXlsx({
          sheetName: 'Chờ nhập kho', title: 'Chờ nhập kho', columns: pendingExportColumns(vtDayCell), rows: shown,
        })
      }}
    />
  )
  const receive = <Button type="primary" onClick={() => go('nhap-kho/nhan-hang')}>Nhận hàng</Button>
  const otherIn = <Button onClick={() => go('nhap-kho/nhap-khac')}>Nhập khác</Button>

  return (
    <VtPage
      title="Nhận hàng & Nhập kho"
      facts={[{ value: COUNT.format(rows.length), label: 'phiếu chờ nhập kho' }]}
      filterCount={query.trim() === '' ? 0 : 1}
      filterSummary={query.trim() === '' ? 'Bộ lọc' : query.trim()}
      filters={(
        <Input
          aria-label="Tìm phiếu, mã, tên vật tư"
          placeholder="Phiếu, mã, tên vật tư"
          prefix={<SearchOutlined aria-hidden />}
          allowClear
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ width: phone ? '100%' : 280 }}
        />
      )}
      actions={phone ? exportButton : <>{writer && otherIn}{writer && receive}{exportButton}</>}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, maxWidth: phone ? undefined : DESKTOP_WIDTH, minWidth: 0 }}>
        {phone && writer && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: space.md }}>
            {receive}
            {otherIn}
          </div>
        )}
        {loadError !== null && <Alert type="error" showIcon message={loadError} />}
        <SectionCard title="Chờ nhập kho">
          {shown.length === 0 ? (
            <EmptyState title={loading && loadError === null ? 'Đang tải' : 'Không có phiếu chờ nhập kho'} />
          ) : (
            <div role="list" aria-label="Chờ nhập kho" style={{ display: 'flex', flexDirection: 'column', gap: space.sm }}>
              {shown.slice(0, LIST_LIMIT).map((r) => (
                <div role="listitem" key={r.pending.deliveryId}>
                  <PendingCard row={r} onPick={writer && r.material !== undefined ? () => setOpen(r) : undefined} />
                </div>
              ))}
              {shown.length > LIST_LIMIT && (
                <span style={{ ...type.caption, color: palette.textSecondary }}>
                  {`và ${COUNT.format(shown.length - LIST_LIMIT)} phiếu khác, gõ thêm để lọc`}
                </span>
              )}
            </div>
          )}
        </SectionCard>
        {m !== null && data !== null && (
          <RecentStockIn
            title="Nhập kho gần đây"
            movements={data.movements}
            kinds={['putaway', 'other_in']}
            materials={m.materials}
            warehouses={m.warehouses}
            locations={m.locations}
            batches={data.batches}
            canCancel={isAdmin}
            onCancelled={reload}
          />
        )}
      </div>
      {open !== null && open.material !== undefined && m !== null && data !== null && (
        <PutAwayDialog
          key={open.pending.deliveryId}
          pending={open.pending}
          material={open.material}
          requestNumber={open.requestNumber}
          project={open.project}
          warehouses={m.warehouses}
          locations={m.locations}
          batches={data.batches}
          assets={data.assets}
          today={today}
          onClose={() => setOpen(null)}
          onDone={async () => {
            setOpen(null)
            await reload()
          }}
        />
      )}
    </VtPage>
  )
}

/** One delivery waiting: thumbnail, code and name, phiếu and project, when and where it arrived, what still waits. */
function PendingCard({ row, onPick }: { row: PendingRow; onPick?: () => void }) {
  const type = useTypeScale()
  const unit = row.material?.unit ?? ''
  const body: ReactNode = (
    <>
      <MaterialImage path={row.material?.imagePath ?? null} version={row.material?.updatedAt} size={48} alt="" />
      <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: '1 1 auto' }}>
        <span style={type.bodyStrong}>{`${row.material?.code ?? MISSING} · ${row.material?.name ?? MISSING}`}</span>
        <span style={{ ...type.caption, color: palette.textSecondary }}>
          {`${row.requestNumber ?? MISSING} · ${row.project ?? MISSING}`}
        </span>
        <span style={{ ...type.caption, color: palette.textSecondary }}>
          {`Giao ${formatDay(row.pending.deliveredOn)} · ${row.warehouse ?? MISSING}`}
        </span>
        <span style={type.body}>{`Chờ nhập kho ${formatQty(row.pending.remaining)} / ${formatQty(row.pending.qty)} ${unit}`.trim()}</span>
      </span>
    </>
  )
  const style = {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    textAlign: 'left',
    background: palette.bgContainer,
    border: `1px solid ${palette.borderSplit}`,
    borderRadius: 11,
    font: 'inherit',
    color: 'inherit',
    minWidth: 0,
    boxSizing: 'border-box',
  } as const
  return onPick === undefined
    ? <div style={style}>{body}</div>
    : <button type="button" onClick={onPick} style={{ ...style, cursor: 'pointer' }}>{body}</button>
}
