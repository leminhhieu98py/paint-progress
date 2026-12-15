import { Alert, Button, Modal, Table } from 'antd'
import { useEffect, useState } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { modalProps } from '../../../components/modalChrome'
import { StatusPill } from '../../../components/StatusPill'
import { loadingEmpty } from '../../../components/tableEmpty'
import { useTablePagination } from '../../../components/tablePagination'
import { formatQty, MISSING } from '../../../domain/vattu/format'
import type { BudgetHistoryEntry } from '../../../domain/vattu/types'
import { formatDateTimeVN } from '../../../lib/format'
import { listBudgetHistory } from '../../../lib/vattuApi'

const SOURCE_LABEL: Record<BudgetHistoryEntry['source'], string> = {
  import_plan: 'Nhập Plan',
  import_update: 'Nhập Update Plan',
  edit: 'Sửa',
}

/**
 * The history of one budget line (VT-BUD-4): who changed it, when, how
 * (an import or an edit) and its quantity before and after, newest first.
 * Read-only, for every role.
 */
export function BudgetHistoryDialog({ projectId, materialId, title, onClose }: {
  projectId: string
  materialId: string
  title: string
  onClose: () => void
}) {
  const [entries, setEntries] = useState<BudgetHistoryEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pagination = useTablePagination(entries?.length ?? 0, `${projectId}|${materialId}`)

  useEffect(() => {
    let live = true
    listBudgetHistory({ projectId, materialId }).then(
      // Oldest first from the API; the dialog reads newest first.
      (list) => { if (live) setEntries([...list].reverse()) },
      (e: unknown) => { if (live) setError((e as Error).message) },
    )
    return () => {
      live = false
    }
  }, [projectId, materialId])

  return (
    <Modal
      open
      title={title}
      width={720}
      onCancel={onClose}
      {...modalProps}
      footer={[<Button key="close" onClick={onClose}>Đóng</Button>]}
    >
      {error !== null && <Alert type="error" showIcon message={error} />}
      <Table<BudgetHistoryEntry>
        rowKey="id"
        loading={entries === null && error === null}
        dataSource={entries ?? []}
        pagination={pagination}
        scroll={{ x: 'max-content' }}
        locale={{ emptyText: loadingEmpty(entries === null && error === null, <EmptyState title="Chưa có thay đổi" />) }}
        columns={[
          { title: 'Thời gian', key: 'at', align: 'center', render: (_v, e) => formatDateTimeVN(e.createdAt) || MISSING },
          { title: 'Người thực hiện', key: 'by', render: (_v, e) => e.createdByName ?? MISSING },
          {
            title: 'Nguồn',
            key: 'source',
            align: 'center',
            render: (_v, e) => <StatusPill tone={e.source === 'edit' ? 'accent' : 'slate'}>{SOURCE_LABEL[e.source]}</StatusPill>,
          },
          { title: 'Dự trù cũ', key: 'old', align: 'center', render: (_v, e) => formatQty(e.oldQty) },
          { title: 'Dự trù mới', key: 'new', align: 'center', render: (_v, e) => formatQty(e.newQty) },
        ]}
      />
    </Modal>
  )
}
