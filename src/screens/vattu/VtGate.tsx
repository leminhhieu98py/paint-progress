import { useContext, useEffect, type ReactNode } from 'react'
import { Copyright } from '../../components/Copyright'
import { APP_BASE_PATH } from '../../config'
import { space } from '../../theme'
import { NotFoundPage } from '../NotFoundPage'
import { useFieldPhone } from '../gs/fieldSections'
import { VtShellContext } from './components/vtShell'
import { useVtCan } from './useVtCan'

/**
 * A path of Vật tư that does not exist -- or that this role may not open:
 * the same page, home to Vật tư. A phone's top bar says so too, never the
 * name of a section the role was refused.
 */
export function VtNotFound() {
  const phone = useFieldPhone()
  const { setTitle } = useContext(VtShellContext)
  useEffect(() => {
    setTitle('Không tìm thấy trang')
    return () => setTitle(null)
  }, [setTitle])
  return (
    <>
      <NotFoundPage inShell home={`${APP_BASE_PATH}/vat-tu`} />
      <Copyright paddingInline={phone ? space.lg : space.xxl} />
    </>
  )
}

/**
 * A Vật tư route only some roles open (contract §5.1): `admin` for the
 * admin's pages (Tồn đầu, Cấu hình, editing an issue), `writer` for the
 * admin's and the Thủ kho's forms. Anyone else gets the not-found page, as
 * for an address that does not exist -- no page that says it is forbidden.
 */
export function VtGate({ need, children }: { need: 'admin' | 'writer'; children: ReactNode }) {
  const { isAdmin, isWriter } = useVtCan()
  const allowed = need === 'admin' ? isAdmin : isWriter
  return allowed ? <>{children}</> : <VtNotFound />
}
