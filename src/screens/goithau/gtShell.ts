import { createContext } from 'react'

/**
 * What a Gói thầu page and its shell share (GoiThauLayout). On a phone the
 * page's title is the top bar's, so `GtPage` hands it up; null gives the bar
 * back the section's label. `packageCount` is how many packages the caller
 * reads (null until known): a contractor with one is never offered the way
 * back to a list of one (GT-NAV-3). `setPackageReady` is PackageDataProvider
 * saying a package was read, so the phone's package tabs show only under a
 * package that exists. Outside the shell (a component test) nobody listens
 * and the count is unknown.
 */
export const GtShellContext = createContext<{
  setTitle(t: string | null): void
  packageCount: number | null
  setPackageReady(ready: boolean): void
}>({
  setTitle: () => {},
  packageCount: null,
  setPackageReady: () => {},
})
