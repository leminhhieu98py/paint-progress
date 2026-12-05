import { SearchOutlined } from '@ant-design/icons'
import { Input } from 'antd'
import { EmptyState } from '../../../components/EmptyState'
import { StatusPill } from '../../../components/StatusPill'
import { useTypeScale } from '../../../components/typeScale'
import { MISSING, formatDay, formatQty } from '../../../domain/vattu/format'
import { palette, space } from '../../../theme'
import { MaterialImage } from '../components/MaterialImage'
import { VtTraceLink } from '../components/VtTraceLink'
import { DaysLeft } from './StockDetail'
import { NO_CODE_LABEL, NO_LOCATION_LABEL, type StockMaterialRow } from './stockRows'

const COUNT = new Intl.NumberFormat('vi-VN')
/** The most cards shown; more are reached by typing more. */
const LIST_LIMIT = 20

/**
 * "Kiểm tra tồn" (STK-6, designed at 390 px first): type a code or a name,
 * get one card per material -- its image, Tồn xưởng, and the quantity at
 * each place, by batch with its HSD, assets Chờ sửa apart.
 */
export function StockLookup({ rows, search, onSearch }: {
  rows: readonly StockMaterialRow[]
  search: string
  onSearch: (s: string) => void
}) {
  const type = useTypeScale()
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: space.md, minWidth: 0 }}>
      <Input
        aria-label="Tìm mã hoặc tên"
        placeholder="Tìm mã hoặc tên"
        prefix={<SearchOutlined aria-hidden />}
        allowClear
        value={search}
        onChange={(e) => onSearch(e.target.value)}
      />
      {search.trim() === '' ? <EmptyState title="Gõ mã hoặc tên vật tư" /> : rows.length === 0 ? <EmptyState title="Không có vật tư phù hợp" /> : (
        <div role="list" aria-label="Kết quả kiểm tra tồn" style={{ display: 'flex', flexDirection: 'column', gap: space.md }}>
          {rows.slice(0, LIST_LIMIT).map((r) => <LookupCard key={r.key} row={r} />)}
          {rows.length > LIST_LIMIT && (
            <span style={{ ...type.caption, color: palette.textSecondary }}>
              {`và ${COUNT.format(rows.length - LIST_LIMIT)} mã khác, gõ thêm để lọc`}
            </span>
          )}
        </div>
      )}
    </div>
  )
}

function LookupCard({ row }: { row: StockMaterialRow }) {
  const type = useTypeScale()
  const m = row.material
  const unit = m?.unit ?? ''
  const qty = (n: number) => `${formatQty(n)} ${unit}`.trim()
  return (
    <div
      role="listitem"
      aria-label={m === null ? NO_CODE_LABEL : `${m.code} · ${m.name}`}
      style={{
        display: 'flex', flexDirection: 'column', gap: space.sm, padding: space.md, minWidth: 0,
        border: `1px solid ${palette.borderSplit}`, borderRadius: 11, background: palette.bgContainer,
      }}
    >
      <div style={{ display: 'flex', gap: space.md, alignItems: 'center', minWidth: 0 }}>
        <MaterialImage path={m?.imagePath ?? null} version={m?.updatedAt} size={64} alt={m?.name ?? ''} />
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <span style={type.bodyStrong}>
            {m === null ? NO_CODE_LABEL : <><VtTraceLink to={{ code: m.code }}>{m.code}</VtTraceLink>{` · ${m.name}`}</>}
          </span>
          <span style={type.body}>{`Tồn xưởng ${qty(row.stock)}`}</span>
          {row.repair > 0 && <span style={{ ...type.caption, color: palette.textSecondary }}>{`Chờ sửa ${qty(row.repair)}`}</span>}
        </div>
      </div>
      {row.warehouses.length === 0 ? <span style={{ ...type.caption, color: palette.textSecondary }}>Không còn tồn</span> : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: space.xs }}>
          {row.warehouses.flatMap((w) => w.places.map((p) => (
            <li key={p.key} style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
              <span style={{ display: 'flex', justifyContent: 'space-between', gap: space.md }}>
                <span style={type.body}>{p.label === NO_LOCATION_LABEL ? w.name : `${w.name} / ${p.label}`}</span>
                <span style={type.bodyStrong}>{qty(p.qty)}</span>
              </span>
              {p.batches.filter((b) => b.batchId !== null).map((b) => (
                <span key={b.key} style={{ ...type.caption, color: palette.textSecondary, display: 'flex', gap: space.sm, alignItems: 'center', flexWrap: 'wrap' }}>
                  {`Lô ${b.batch?.batchNo ?? MISSING} · HSD ${formatDay(b.batch?.expiryDate ?? null)} · ${qty(b.qty)}`}
                  {b.flag !== null && <DaysLeft days={b.daysLeft} flag={b.flag} />}
                </span>
              ))}
              {p.repair > 0 && <span><StatusPill tone="warn">{`Chờ sửa ${formatQty(p.repair)}`}</StatusPill></span>}
            </li>
          )))}
        </ul>
      )}
    </div>
  )
}
