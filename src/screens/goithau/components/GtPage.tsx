import { useContext, useEffect, type ReactNode } from 'react'
import { Copyright } from '../../../components/Copyright'
import { FilterBar } from '../../../components/FilterBar'
import { FilterSheet } from '../../../components/FilterSheet'
import { KeyFacts, type KeyFact } from '../../../components/KeyFacts'
import { PageBody, PageHeader, type Crumb } from '../../../components/PageHeader'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { GtShellContext } from '../gtShell'

/** A page fills the shell's content column, so the copyright line reaches its bottom on a short page. */
const PAGE = { flex: '1 0 auto', display: 'flex', flexDirection: 'column', minWidth: 0 } as const

/**
 * The frame of every Gói thầu page, VtPage's on the Gói thầu shell. On a
 * desktop, the admin's PageHeader -- crumbs, title with its badge and facts
 * (HLT-01), actions right, the one filter bar under it (FLT-01) -- and
 * PageBody. On a phone the title is the top bar's and the way back is the
 * bar's link, so the page opens with its filters in one row and a `Bộ lọc`
 * sheet (FLT-04), its actions at the row's end. The copyright line ends the
 * page either way (RV7-2).
 */
export function GtPage({
  title, badge, breadcrumbs, facts, actions, filters, filterSummary, filterCount = 0, children,
}: {
  title: string
  /** Beside the title on a desktop (a package's status); first under the top bar on a phone. */
  badge?: ReactNode
  /** Above the title on a desktop; a phone's top bar holds the way back instead. */
  breadcrumbs?: Crumb[]
  facts?: KeyFact[]
  actions?: ReactNode
  /** The filter controls; on a phone they move into the sheet, full width. */
  filters?: ReactNode
  /** On a phone, what is applied, in one line beside `Bộ lọc`. */
  filterSummary?: string
  /** On a phone, how many filters are off their defaults, for the sheet button's badge. */
  filterCount?: number
  children: ReactNode
}) {
  const phone = useFieldPhone()
  const { setTitle } = useContext(GtShellContext)
  useEffect(() => {
    setTitle(title)
    return () => setTitle(null)
  }, [title, setTitle])

  if (!phone) {
    return (
      <div style={PAGE}>
        <PageHeader
          title={title}
          badge={badge}
          breadcrumbs={breadcrumbs}
          facts={facts}
          extra={actions}
          filters={filters === undefined ? undefined : <FilterBar>{filters}</FilterBar>}
        />
        <PageBody>{children}</PageBody>
        <Copyright paddingInline={space.xxl} />
      </div>
    )
  }

  return (
    <div style={PAGE}>
      <div style={{ padding: space.lg, display: 'flex', flexDirection: 'column', gap: space.lg, minWidth: 0 }}>
        {(filters !== undefined || actions !== undefined) && (
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: space.md, minWidth: 0 }}>
            <div style={{ flex: filters !== undefined ? '1 1 160px' : '1 1 0', minWidth: 0 }}>
              {filters !== undefined && (
                <FilterSheet count={filterCount} summary={filterSummary ?? 'Bộ lọc'}>{filters}</FilterSheet>
              )}
            </div>
            {actions !== undefined && (
              <div
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: space.sm,
                  flex: '0 1 auto', minWidth: 0, marginLeft: 'auto',
                }}
              >
                {actions}
              </div>
            )}
          </div>
        )}
        {(badge !== undefined || (facts !== undefined && facts.length > 0)) && (
          // The title is the top bar's; its badge (a package's status) stays with the page.
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: space.sm, minWidth: 0 }}>
            {badge}
            {facts !== undefined && facts.length > 0 && <KeyFacts facts={facts} />}
          </div>
        )}
        {children}
      </div>
      <Copyright />
    </div>
  )
}
