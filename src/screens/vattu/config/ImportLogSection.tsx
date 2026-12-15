import { Alert, Table } from 'antd'
import { useEffect, useState } from 'react'
import { StatusPill } from '../../../components/StatusPill'
import { loadingEmpty } from '../../../components/tableEmpty'
import { useTablePagination } from '../../../components/tablePagination'
import { IMPORT_KIND_LABEL, MISSING } from '../../../domain/vattu/format'
import type { ImportLogEntry } from '../../../domain/vattu/types'
import { listImportLog } from '../../../lib/vattuApi'
import { space } from '../../../theme'
import { ExportButton } from '../components/ExportButton'
import { formatStamp, importResultText } from './logFormat'

const COUNT = new Intl.NumberFormat('vi-VN')

/** Lịch sử import (VT-CFG, VT-XLS): every confirmed import, newest first; read afresh when `version` changes. */
export function ImportLogSection({ version }: { version: number }) {
  const [rows, setRows] = useState<ImportLogEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pagination = useTablePagination(rows?.length ?? 0, version)

  useEffect(() => {
    let live = true
    listImportLog().then(
      (list) => { if (live) setRows(list) },
      (e: unknown) => { if (live) setError((e as Error).message) },
    )
    return () => {
      live = false
    }
  }, [version])

  if (error !== null) return <Alert type="error" showIcon message="Không tải được lịch sử import" description={error} />

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: space.md }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <ExportButton
          section="LichSuImport"
          disabled={!rows || rows.length === 0}
          build={async () => {
            const { buildVtTableXlsx } = await import('../../../lib/vattu/export')
            return buildVtTableXlsx<ImportLogEntry>({
              sheetName: 'Lịch sử import',
              title: 'Lịch sử import',
              rows: rows ?? [],
              columns: [
                { header: 'Thời gian', value: (r) => formatStamp(r.createdAt), width: 18 },
                { header: 'Loại', value: (r) => IMPORT_KIND_LABEL[r.kind] },
                { header: 'Tệp', value: (r) => r.fileName || null, width: 36 },
                { header: 'Số dòng', value: (r) => r.rowCount },
                { header: 'Kết quả', value: (r) => importResultText(r), width: 36 },
                { header: 'Người import', value: (r) => r.createdByName, width: 24 },
              ],
            })
          }}
        />
      </div>
      <Table<ImportLogEntry>
        rowKey="id"
        loading={rows === null}
        dataSource={rows ?? []}
        pagination={pagination}
        scroll={{ x: 'max-content' }}
        locale={{ emptyText: loadingEmpty(rows === null, 'Chưa có lần import nào') }}
        columns={[
          { title: 'Thời gian', dataIndex: 'createdAt', align: 'center', render: (v: string) => formatStamp(v) },
          {
            title: 'Loại',
            dataIndex: 'kind',
            align: 'center',
            render: (kind: ImportLogEntry['kind']) => <StatusPill tone="slate">{IMPORT_KIND_LABEL[kind]}</StatusPill>,
          },
          { title: 'Tệp', dataIndex: 'fileName', render: (v: string) => v || MISSING },
          { title: 'Số dòng', dataIndex: 'rowCount', align: 'center', render: (v: number) => COUNT.format(v) },
          { title: 'Kết quả', key: 'result', render: (_v, r) => importResultText(r) },
          { title: 'Người import', dataIndex: 'createdByName', render: (v: string | null) => v ?? MISSING },
        ]}
      />
    </div>
  )
}
