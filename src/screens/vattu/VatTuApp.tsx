import { CopyrightPage } from '../../components/Copyright'
import { EmptyState } from '../../components/EmptyState'

/**
 * Vật tư (VT-NAV): the module's entry at `/vat-tu/*`. A stand-in until the
 * shell and its nested routes land (contract CR-14, T09 replaces this body).
 */
export function VatTuApp() {
  return (
    <CopyrightPage>
      <EmptyState title="Vật tư" />
    </CopyrightPage>
  )
}
