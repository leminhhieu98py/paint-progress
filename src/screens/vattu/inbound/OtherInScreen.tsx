import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Nhập khác (VT-STK): a placeholder of the Vật tư shell; T13 replaces this body. */
export function OtherInScreen() {
  return (
    <VtPage title="Nhập khác">
      <EmptyState title="Nhập khác" />
    </VtPage>
  )
}
