import { createContext } from 'react'

/**
 * What a Vật tư page tells its shell: on a phone the page's title is the top
 * bar's (VatTuLayout), so `VtPage` hands it up; null gives the bar back the
 * section's label. Outside the shell (a component test) nobody listens.
 */
export const VtShellContext = createContext<{ setTitle: (title: string | null) => void }>({ setTitle: () => {} })
