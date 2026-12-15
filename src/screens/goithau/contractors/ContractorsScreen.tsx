import { App, Button, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useEffect, useMemo, useState } from 'react'
import { CategoryBadge } from '../../../components/CategoryBadge'
import type { CategoryValue } from '../../../components/categoryTone'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { useTablePagination } from '../../../components/tablePagination'
import { CONTRACTOR_STATUS_LABEL } from '../../../domain/goithau/format'
import type { GtContractor, GtContractorAccount, GtPackage } from '../../../domain/goithau/types'
import {
  deleteContractor, listContractorAccounts, listContractors, unlinkAccount,
} from '../../../lib/goithauApi/contractors'
import { listPackages } from '../../../lib/goithauApi/packages'
import { MISSING } from '../../../lib/format'
import { GtPage } from '../components/GtPage'
import { AccountModal } from './AccountModal'
import { AssignPackagesModal } from './AssignPackagesModal'
import { ContractorModal } from './ContractorModal'
import { LinkContractorModal } from './LinkContractorModal'

const COUNT = new Intl.NumberFormat('vi-VN')

interface Lists {
  contractors: GtContractor[]
  accounts: GtContractorAccount[]
  packages: GtPackage[]
}

/** An account's Trạng thái, as Nhân lực says it. */
const accountStatus = (a: GtContractorAccount): CategoryValue<'accountStatus'> =>
  (a.hidden ? 'Đã ẩn' : a.active ? 'Đang dùng' : 'Đã khoá')

/** What is open over the lists: one dialog or confirm at a time. */
type Open =
  | { kind: 'contractor'; contractor: GtContractor | null }
  | { kind: 'deleteContractor'; contractor: GtContractor }
  | { kind: 'account' }
  | { kind: 'assign'; account: GtContractorAccount }
  | { kind: 'link'; account: GtContractorAccount }
  | { kind: 'unlink'; account: GtContractorAccount }
  | null

/**
 * Nhà thầu & tài khoản (GT-ROLE-2/7, contract §6.4), the admin's: the
 * contractor companies with how many packages and accounts each has, and
 * every Nhà thầu account with its company and the packages it may enter.
 * Accounts are created here, where the company is chosen; their password,
 * lock and deletion stay in Nhân lực. What the server refuses is said as it
 * is.
 */
export function ContractorsScreen() {
  const { message } = App.useApp()
  const [lists, setLists] = useState<Lists | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [open, setOpen] = useState<Open>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)

  useEffect(() => {
    let live = true
    Promise.all([listContractors(), listContractorAccounts(), listPackages()]).then(
      ([contractors, accounts, packages]) => {
        if (!live) return
        setLists({ contractors, accounts, packages })
        setLoadError(null)
      },
      (e: unknown) => { if (live) setLoadError((e as Error).message) },
    )
    return () => {
      live = false
    }
  }, [version])

  const contractors = useMemo(() => lists?.contractors ?? [], [lists])
  const accounts = useMemo(() => lists?.accounts ?? [], [lists])
  const packages = useMemo(() => lists?.packages ?? [], [lists])
  const contractorName = useMemo(() => new Map(contractors.map((c) => [c.id, c.name])), [contractors])
  const packageCode = useMemo(() => new Map(packages.map((p) => [p.id, p.code])), [packages])
  const contractorPagination = useTablePagination(contractors.length, null)
  const accountPagination = useTablePagination(accounts.length, null)

  const changed = () => {
    setOpen(null)
    setVersion((v) => v + 1)
  }

  /** A confirm's write: the server's refusal as it is, the lists read again either way. */
  const confirm = async (write: () => Promise<void>, done: string) => {
    if (confirmBusy) return
    setConfirmBusy(true)
    try {
      await write()
      message.success(done)
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setConfirmBusy(false)
      changed()
    }
  }

  const contractorColumns: ColumnsType<GtContractor> = [
    { title: 'Tên nhà thầu', key: 'name', render: (_v, c) => c.name },
    { title: 'Ghi chú', key: 'note', render: (_v, c) => c.note ?? MISSING },
    {
      title: 'Số gói',
      key: 'packages',
      align: 'center',
      render: (_v, c) => COUNT.format(packages.filter((p) => p.contractorId === c.id).length),
    },
    {
      title: 'Số tài khoản',
      key: 'accounts',
      align: 'center',
      render: (_v, c) => COUNT.format(accounts.filter((a) => a.contractorId === c.id).length),
    },
    {
      title: 'Trạng thái',
      key: 'status',
      align: 'center',
      render: (_v, c) => (
        <CategoryBadge category="gtContractorStatus" value={CONTRACTOR_STATUS_LABEL(c.active) as CategoryValue<'gtContractorStatus'>} />
      ),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      align: 'center',
      fixed: 'right',
      width: 110,
      render: (_v, c) => (
        <span style={{ display: 'inline-flex', gap: 8 }}>
          <IconAction verb="edit" label="Sửa nhà thầu" onClick={() => setOpen({ kind: 'contractor', contractor: c })} />
          <IconAction
            verb="delete"
            label="Xoá nhà thầu"
            danger
            onClick={() => setOpen({ kind: 'deleteContractor', contractor: c })}
          />
        </span>
      ),
    },
  ]

  const accountColumns: ColumnsType<GtContractorAccount> = [
    { title: 'Họ tên', key: 'fullName', render: (_v, a) => a.fullName },
    { title: 'Tên đăng nhập', key: 'username', render: (_v, a) => a.username },
    {
      title: 'Nhà thầu',
      key: 'contractor',
      render: (_v, a) => (a.contractorId === null ? MISSING : (contractorName.get(a.contractorId) ?? MISSING)),
    },
    {
      title: 'Gói được giao',
      key: 'packages',
      render: (_v, a) => {
        const codes = a.packageIds.flatMap((id) => {
          const code = packageCode.get(id)
          return code === undefined ? [] : [code]
        })
        return codes.length === 0 ? MISSING : codes.join(', ')
      },
    },
    {
      title: 'Trạng thái',
      key: 'status',
      align: 'center',
      render: (_v, a) => <CategoryBadge category="accountStatus" value={accountStatus(a)} />,
    },
    {
      title: 'Thao tác',
      key: 'actions',
      align: 'center',
      fixed: 'right',
      width: 110,
      render: (_v, a) => (
        <span style={{ display: 'inline-flex', gap: 8 }}>
          {a.contractorId === null
            ? <IconAction verb="link" label="Gắn nhà thầu" onClick={() => setOpen({ kind: 'link', account: a })} />
            : (
              <>
                <IconAction verb="assign" label="Giao gói thầu" onClick={() => setOpen({ kind: 'assign', account: a })} />
                <IconAction verb="unlink" label="Gỡ khỏi nhà thầu" onClick={() => setOpen({ kind: 'unlink', account: a })} />
              </>
            )}
        </span>
      ),
    },
  ]

  return (
    <GtPage title="Nhà thầu & tài khoản">
      {loadError !== null && lists === null
        ? <EmptyState tone="error" title="Không tải được danh sách nhà thầu" description={loadError} />
        : (
          <>
            <SectionCard
              title="Nhà thầu"
              bodyPadding={0}
              extra={(
                <Button type="primary" onClick={() => setOpen({ kind: 'contractor', contractor: null })}>Thêm nhà thầu</Button>
              )}
            >
              <Table<GtContractor>
                rowKey={(c) => c.id}
                loading={lists === null}
                dataSource={contractors}
                columns={contractorColumns}
                pagination={contractorPagination}
                scroll={{ x: 'max-content' }}
                // The spinner alone while the lists are read: no verdict under it.
                locale={{ emptyText: lists === null ? ' ' : <EmptyState title="Chưa có nhà thầu nào" /> }}
              />
            </SectionCard>
            <SectionCard
              title="Tài khoản nhà thầu"
              bodyPadding={0}
              extra={<Button type="primary" onClick={() => setOpen({ kind: 'account' })}>Thêm tài khoản</Button>}
            >
              <Table<GtContractorAccount>
                rowKey={(a) => a.userId}
                loading={lists === null}
                dataSource={accounts}
                columns={accountColumns}
                pagination={accountPagination}
                scroll={{ x: 'max-content' }}
                locale={{ emptyText: lists === null ? ' ' : <EmptyState title="Chưa có tài khoản nhà thầu nào" /> }}
              />
            </SectionCard>
          </>
        )}

      {open?.kind === 'contractor' && (
        <ContractorModal open initial={open.contractor} onClose={() => setOpen(null)} onSaved={changed} />
      )}
      {open?.kind === 'account' && (
        <AccountModal open contractors={contractors} onClose={() => setOpen(null)} onCreated={changed} />
      )}
      {open?.kind === 'assign' && (
        <AssignPackagesModal
          open
          account={open.account}
          packages={packages}
          onClose={() => setOpen(null)}
          onSaved={changed}
        />
      )}
      {open?.kind === 'link' && (
        <LinkContractorModal
          open
          account={open.account}
          contractors={contractors}
          onClose={() => setOpen(null)}
          onSaved={changed}
        />
      )}
      <ConsequenceModal
        open={open?.kind === 'deleteContractor'}
        tone="danger"
        title={open?.kind === 'deleteContractor' ? `Xoá nhà thầu ${open.contractor.name}?` : ''}
        consequences={['Không hoàn tác được']}
        okText="Xoá nhà thầu"
        confirmLoading={confirmBusy}
        onOk={() => {
          if (open?.kind !== 'deleteContractor') return
          const { contractor } = open
          void confirm(() => deleteContractor(contractor.id), `Đã xoá nhà thầu ${contractor.name}`)
        }}
        onCancel={() => setOpen(null)}
      />
      <ConsequenceModal
        open={open?.kind === 'unlink'}
        tone="warn"
        title={open?.kind === 'unlink' ? `Gỡ ${open.account.fullName} khỏi nhà thầu?` : ''}
        consequences={['Tài khoản không còn thấy gói thầu nào của nhà thầu này']}
        okText="Gỡ khỏi nhà thầu"
        confirmLoading={confirmBusy}
        onOk={() => {
          if (open?.kind !== 'unlink') return
          const { account } = open
          void confirm(() => unlinkAccount(account.userId), `Đã gỡ ${account.fullName} khỏi nhà thầu`)
        }}
        onCancel={() => setOpen(null)}
      />
    </GtPage>
  )
}
