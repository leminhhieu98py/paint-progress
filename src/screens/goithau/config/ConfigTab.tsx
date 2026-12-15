import { App } from 'antd'
import { useEffect, useState } from 'react'
import type { GtContractorAccount } from '../../../domain/goithau/types'
import { listContractorAccounts } from '../../../lib/goithauApi/contractors'
import { useGtPackage } from '../package/usePackageData'
import { useGtCan } from '../useGtCan'
import { AuditLogCard } from './AuditLogCard'
import { DrawingsCard } from './DrawingsCard'
import { ItemsCard } from './ItemsCard'
import { PackageInfoCard } from './PackageInfoCard'
import { RolesCard } from './RolesCard'

/** One empty list while the accounts are on their way (a new one each render would redo the log's lines). */
const NO_ACCOUNTS: GtContractorAccount[] = []

/**
 * Cấu hình, a package's tab (GT-CFG, contract §6.5, contract-p23 §5.8): the
 * package, its item tree, its drawings, its manpower roles and -- for the
 * admin -- the configuration log. Everybody
 * who reads the package reads this; only the admin gets a write control
 * (absent, not disabled, for every other role: AC-2). The contractor accounts
 * are the admin's (the accounts given the package and the log's names).
 */
export function ConfigTab() {
  const { message } = App.useApp()
  const { data } = useGtPackage()
  const { can } = useGtCan(data.pkg)
  const admin = can('config')
  const [accounts, setAccounts] = useState<GtContractorAccount[] | null>(null)
  const [accountsError, setAccountsError] = useState(false)
  const [version, setVersion] = useState(0)
  // Moves on every write of a card outside the package read (roles), so the log reads again.
  const [logVersion, setLogVersion] = useState(0)

  useEffect(() => {
    if (!admin) return
    let live = true
    listContractorAccounts().then(
      (rows) => {
        if (!live) return
        setAccounts(rows)
        setAccountsError(false)
      },
      (e: unknown) => {
        if (!live) return
        setAccountsError(true)
        message.error((e as Error).message)
      },
    )
    return () => {
      live = false
    }
  }, [admin, version, message])

  return (
    <>
      <PackageInfoCard
        accounts={admin ? accounts : null}
        accountsError={admin && accounts === null && accountsError}
        onAccountsChanged={() => setVersion((v) => v + 1)}
      />
      <ItemsCard />
      <DrawingsCard />
      <RolesCard onChanged={() => setLogVersion((v) => v + 1)} />
      {can('auditLog') && <AuditLogCard accounts={accounts ?? NO_ACCOUNTS} version={logVersion} />}
    </>
  )
}
