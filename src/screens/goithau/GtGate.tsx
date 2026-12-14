import { useContext, useEffect, type ReactNode } from 'react'
import { Copyright } from '../../components/Copyright'
import { APP_BASE_PATH } from '../../config'
import { space } from '../../theme'
import { NotFoundPage } from '../NotFoundPage'
import { useFieldPhone } from '../gs/fieldSections'
import { GtShellContext } from './gtShell'
import { useGtCan } from './useGtCan'

/**
 * A path of Gói thầu that does not exist -- or that this role may not open,
 * or a package it cannot read: the same page, home to Gói thầu. A phone's
 * top bar says so too, never the name of what was refused.
 */
export function GtNotFound() {
  const phone = useFieldPhone()
  const { setTitle } = useContext(GtShellContext)
  useEffect(() => {
    setTitle('Không tìm thấy trang')
    return () => setTitle(null)
  }, [setTitle])
  return (
    <>
      <NotFoundPage inShell home={`${APP_BASE_PATH}/goi-thau`} />
      <Copyright paddingInline={phone ? space.lg : space.xxl} />
    </>
  )
}

/**
 * A Gói thầu route only the admin opens (contract §6.1: Nhà thầu, the
 * drawing editor). Anyone else gets the not-found page, as for an address
 * that does not exist -- no page that says it is forbidden.
 */
export function GtGate({ need, children }: { need: 'admin'; children: ReactNode }) {
  const { isAdmin } = useGtCan()
  return need === 'admin' && isAdmin ? <>{children}</> : <GtNotFound />
}
