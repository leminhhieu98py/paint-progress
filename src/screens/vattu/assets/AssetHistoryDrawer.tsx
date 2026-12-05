import { Drawer } from 'antd'
import { EmptyState } from '../../../components/EmptyState'
import { StatusPill } from '../../../components/StatusPill'
import { useTypeScale } from '../../../components/typeScale'
import { EVENT_LABEL, sortEvents } from '../../../domain/vattu/assetEvents'
import { ASSET_STATUS_LABEL, CONDITION_LABEL, MISSING, formatDay } from '../../../domain/vattu/format'
import type { AssetEvent, Return } from '../../../domain/vattu/types'
import { palette, space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { useVtSignedUrls } from '../components/useVtSignedUrls'
import {
  ASSET_STATUS_TONE, placeLabel, projectLabel, type AssetMasters, type AssetRowView,
} from './assetRows'

/**
 * The history of one asset (AST-1): its events, newest first (one
 * transaction's events in the order they happened), each with its project,
 * person, place and note; a return with its condition, damage, repair slip
 * and file. Read by every role.
 */
export function AssetHistoryDrawer({ row, events, returns, masters, onClose }: {
  row: AssetRowView
  events: readonly AssetEvent[]
  returns: readonly Return[]
  masters: AssetMasters
  onClose: () => void
}) {
  const type = useTypeScale()
  const phone = useFieldPhone()
  const a = row.asset
  const mine = sortEvents(events.filter((e) => e.assetId === a.id))
  const returnsById = new Map(returns.map((r) => [r.id, r]))
  const urls = useVtSignedUrls(mine.map((e) => (e.refReturnId === null ? null : (returnsById.get(e.refReturnId)?.repairFilePath ?? null))))
  const caption = { ...type.caption, color: palette.textSecondary }

  return (
    <Drawer
      open
      title={`Lịch sử ${a.mgmtCode}`}
      placement={phone ? 'bottom' : 'right'}
      width={phone ? undefined : 480}
      height={phone ? '85%' : undefined}
      onClose={onClose}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: space.lg, minWidth: 0 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: space.xs }}>
          <span style={type.bodyStrong}>{a.name}</span>
          <span style={caption}>{`${row.material ? `${row.material.code} · ${row.material.name}` : 'Chưa có mã VTTB'}`}</span>
          <span><StatusPill tone={ASSET_STATUS_TONE[a.status]}>{ASSET_STATUS_LABEL[a.status]}</StatusPill></span>
        </div>
        {mine.length === 0 ? <EmptyState title="Chưa có lịch sử" /> : (
          <ol aria-label="Lịch sử tài sản" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: space.md }}>
            {mine.map((e) => {
              const ret = e.refReturnId === null ? undefined : returnsById.get(e.refReturnId)
              const file = ret?.repairFilePath ? urls.get(ret.repairFilePath) : undefined
              const project = e.projectId === null ? null : projectLabel(masters.projects.find((p) => p.id === e.projectId))
              const details = [
                project,
                e.personName,
                placeLabel(masters, e.warehouseId, e.locationId),
                e.kind === 'return' && ret ? CONDITION_LABEL[ret.condition] : null,
              ].filter((x): x is string => Boolean(x))
              return (
                <li key={e.id} style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingBottom: space.md, borderBottom: `1px solid ${palette.borderSplit}` }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
                    <span style={type.bodyStrong}>{`${formatDay(e.eventOn)} · ${EVENT_LABEL[e.kind]}`}</span>
                    {e.historical && <StatusPill tone="slate">Lịch sử</StatusPill>}
                    {e.kind === 'return' && ret?.cancelled && <StatusPill tone="off">Đã huỷ</StatusPill>}
                  </span>
                  {details.length > 0 && <span style={type.body}>{details.join(' · ')}</span>}
                  {e.kind === 'return' && ret?.condition === 'damaged' && (
                    <span style={type.body}>
                      {`${ret.damageNote ?? MISSING} · Phiếu sửa chữa ${ret.repairSlipNo ?? MISSING}`}
                      {file !== undefined && (
                        <>
                          {' · '}
                          <a href={file} target="_blank" rel="noreferrer">Xem file</a>
                        </>
                      )}
                    </span>
                  )}
                  {e.note !== null && e.kind !== 'return' && <span style={type.body}>{e.note}</span>}
                  <span style={caption}>{e.createdByName ?? MISSING}</span>
                </li>
              )
            })}
          </ol>
        )}
      </div>
    </Drawer>
  )
}
