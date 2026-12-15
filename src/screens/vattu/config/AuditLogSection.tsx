import { Alert, Select, Table } from 'antd'
import dayjs from 'dayjs'
import { useEffect, useMemo, useState } from 'react'
import { FilterBar } from '../../../components/FilterBar'
import { PhoneRangePicker } from '../../../components/PhoneRangePicker'
import { StatusPill } from '../../../components/StatusPill'
import { searchSelectProps } from '../../../components/searchSelect'
import { loadingEmpty } from '../../../components/tableEmpty'
import { useTablePagination } from '../../../components/tablePagination'
import { addDays, vtToday } from '../../../domain/vattu/dates'
import { MISSING } from '../../../domain/vattu/format'
import type { AuditEntry, DayKey, Person } from '../../../domain/vattu/types'
import { listAuditLog } from '../../../lib/vattuApi'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { ExportButton } from '../components/ExportButton'
import { compareVt } from '../components/vtCompare'
import { AUDIT_TABLES, auditChangeText, formatStamp, TABLE_LABEL } from './logFormat'

const ALL = '__all__'
const OP_LABEL = { INSERT: 'Thêm', UPDATE: 'Sửa' } as const

/**
 * Nhật ký thay đổi (VT-AUD): every insert and update of the Vật tư tables,
 * newest first, filtered on the server by table, person and days (the last
 * 30 days at first); each filter applies as it changes. The people to
 * filter by are the accounts and whoever the log has shown (a locked or
 * removed account included); linked rows are said by `names`.
 */
export function AuditLogSection({ people, names }: {
  people: readonly Person[]
  /** A linked row's code or name, by id (materials, projects, places, people). */
  names: ReadonlyMap<string, string>
}) {
  const phone = useFieldPhone()
  const today = vtToday()
  const [table, setTable] = useState<string | null>(null)
  const [actorId, setActorId] = useState<string | null>(null)
  const [range, setRange] = useState<{ from: DayKey; to: DayKey } | null>({ from: addDays(today, -29), to: today })
  const [result, setResult] = useState<{ key: string; rows: AuditEntry[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [seenActors, setSeenActors] = useState<ReadonlyMap<string, string>>(new Map())
  const key = `${table}|${actorId}|${range?.from}|${range?.to}`
  const rows = result?.key === key ? result.rows : null
  const pagination = useTablePagination(rows?.length ?? 0, key)

  useEffect(() => {
    let live = true
    listAuditLog({
      ...(table ? { table } : {}),
      ...(actorId ? { actorId } : {}),
      ...(range ? { from: range.from, to: range.to } : {}),
    }).then(
      (list) => {
        if (!live) return
        setError(null)
        setResult({ key, rows: list })
        setSeenActors((seen) => {
          const next = new Map(seen)
          for (const r of list) if (r.actorId !== null && !next.has(r.actorId)) next.set(r.actorId, r.actorName ?? r.actorId)
          return next.size === seen.size ? seen : next
        })
      },
      (e: unknown) => { if (live) setError((e as Error).message) },
    )
    return () => {
      live = false
    }
  }, [key, table, actorId, range])

  const actors = useMemo(() => {
    const all = new Map(seenActors)
    for (const p of people) if (p.kind === 'account') all.set(p.id, p.name)
    return [...all].map(([id, name]) => ({ id, name })).sort((a, b) => compareVt(a.name, b.name))
  }, [people, seenActors])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: space.md }}>
      <FilterBar>
        <Select<string>
          aria-label="Bảng"
          {...searchSelectProps}
          value={table ?? ALL}
          onChange={(v) => setTable(v === ALL ? null : v)}
          options={[{ value: ALL, label: 'Tất cả bảng' }, ...AUDIT_TABLES]}
          style={{ width: 200 }}
        />
        <Select<string>
          aria-label="Người thay đổi"
          {...searchSelectProps}
          value={actorId ?? ALL}
          onChange={(v) => setActorId(v === ALL ? null : v)}
          options={[{ value: ALL, label: 'Tất cả người' }, ...actors.map((p) => ({ value: p.id, label: p.name }))]}
          style={{ width: 200 }}
        />
        <PhoneRangePicker
          phone={phone}
          aria-label="Khoảng ngày"
          format="DD/MM/YYYY"
          placeholder={['Từ ngày', 'Đến ngày']}
          style={{ width: phone ? '100%' : undefined }}
          value={range === null ? null : [dayjs(range.from), dayjs(range.to)]}
          onChange={(v) => setRange(v && v[0] && v[1] ? { from: v[0].format('YYYY-MM-DD'), to: v[1].format('YYYY-MM-DD') } : null)}
        />
        <div style={{ marginInlineStart: 'auto' }}>
          <ExportButton
            section="NhatKy"
            disabled={!rows || rows.length === 0}
            build={async () => {
              const { buildVtTableXlsx } = await import('../../../lib/vattu/export')
              return buildVtTableXlsx<AuditEntry>({
                sheetName: 'Nhật ký thay đổi',
                title: 'Nhật ký thay đổi',
                rows: rows ?? [],
                columns: [
                  { header: 'Thời gian', value: (r) => formatStamp(r.at), width: 18 },
                  { header: 'Bảng', value: (r) => TABLE_LABEL.get(r.tableName) ?? r.tableName, width: 18 },
                  { header: 'Thao tác', value: (r) => OP_LABEL[r.op] },
                  { header: 'Người', value: (r) => r.actorName, width: 24 },
                  { header: 'Thay đổi', value: (r) => auditChangeText(r, names), width: 60 },
                ],
              })
            }}
          />
        </div>
      </FilterBar>
      {error !== null
        ? <Alert type="error" showIcon message="Không tải được nhật ký thay đổi" description={error} />
        : (
          <Table<AuditEntry>
            rowKey="id"
            loading={rows === null}
            dataSource={rows ?? []}
            pagination={pagination}
            scroll={{ x: 'max-content' }}
            locale={{ emptyText: loadingEmpty(rows === null, 'Không có thay đổi nào') }}
            columns={[
              { title: 'Thời gian', dataIndex: 'at', align: 'center', render: (v: string) => formatStamp(v) },
              { title: 'Bảng', dataIndex: 'tableName', render: (v: string) => TABLE_LABEL.get(v) ?? v },
              {
                title: 'Thao tác',
                dataIndex: 'op',
                align: 'center',
                render: (op: AuditEntry['op']) => <StatusPill tone={op === 'INSERT' ? 'ok' : 'info'}>{OP_LABEL[op]}</StatusPill>,
              },
              { title: 'Người', dataIndex: 'actorName', render: (v: string | null) => v ?? MISSING },
              { title: 'Thay đổi', key: 'change', render: (_v, r) => <span style={{ whiteSpace: 'normal' }}>{auditChangeText(r, names)}</span> },
            ]}
          />
        )}
    </div>
  )
}
