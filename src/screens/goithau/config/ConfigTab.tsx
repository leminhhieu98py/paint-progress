import { App } from 'antd'
import { useEffect, useRef, useState } from 'react'
import type { GtContractorAccount } from '../../../domain/goithau/types'
import { listContractorAccounts } from '../../../lib/goithauApi/contractors'
import { loadMaterialsSlice } from '../../../lib/goithauApi/materials'
import { useGtSlice } from '../package/useGtSlice'
import { useGtPackage } from '../package/usePackageData'
import { useGtCan } from '../useGtCan'
import { DrawingsCard } from './DrawingsCard'
import { ItemsCard } from './ItemsCard'
import { MaterialsCard } from './MaterialsCard'
import { PackageInfoCard } from './PackageInfoCard'
import { PaintSystemsCard } from './PaintSystemsCard'
import { RolesCard } from './RolesCard'

/**
 * Cấu hình, a package's tab (GT-CFG, contract §6.5, contract-p23 §5.8): the
 * package, its item tree, its drawings, its manpower roles, its materials
 * and paint systems. The configuration log card is gone (R8-CFG-1); the
 * tab itself is the admin's (R8-ROLE-3), and a component rendered for any
 * other role still gets no write control (absent, not disabled: AC-2). The
 * contractor accounts are the admin's (the accounts given the package).
 */
export function ConfigTab() {
  const { message } = App.useApp()
  const { data } = useGtPackage()
  const { can } = useGtCan(data.pkg)
  const admin = can('config')
  const [accounts, setAccounts] = useState<GtContractorAccount[] | null>(null)
  const [accountsError, setAccountsError] = useState(false)
  const [version, setVersion] = useState(0)
  // The materials and paint systems, read once for both of their cards (R3-LOAD).
  const materials = useGtSlice(loadMaterialsSlice)
  const { reload: reloadMaterials } = materials
  // A new package read may follow a write of them (a copied configuration, a deleted item's systems): read them again.
  const seenSteps = useRef(data.steps)
  useEffect(() => {
    if (seenSteps.current === data.steps) return
    seenSteps.current = data.steps
    void reloadMaterials()
  }, [data.steps, reloadMaterials])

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
      <RolesCard />
      <MaterialsCard slice={materials} />
      <PaintSystemsCard slice={materials} />
    </>
  )
}
