import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Tồn đầu (VT-STK): a placeholder of the Vật tư shell; T13 replaces this body. */
export function OpeningScreen() {
  return (
    <VtPage title="Tồn đầu">
      <EmptyState title="Tồn đầu" />
    </VtPage>
  )
}
