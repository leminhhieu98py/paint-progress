import { EllipsisOutlined, FileExcelOutlined } from '@ant-design/icons'
import { App, Button, Dropdown } from 'antd'
import { Suspense, lazy, useRef, useState } from 'react'
import { gtToday } from '../../../domain/goithau/dates'
import type { DayKey } from '../../../domain/goithau/types'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtPackage } from '../package/usePackageData'
import { useGtCan } from '../useGtCan'

// Lazy: nothing new in PackageScreen's import graph (R3-BUNDLE).
const ExportRangeModal = lazy(() => import('./ExportRangeModal').then((m) => ({ default: m.ExportRangeModal })))

const LABEL = 'Xuất Excel'

/**
 * «Xuất Excel» of the package on screen (GT-XLS-2, contract-p23 §5.10), for
 * every role that reads it: asks for the range (ExportRangeModal), reads the
 * P2/P3 rows of the package (`loadReportExtra`, the computed / override plan
 * split for the admin only, AC-9) and saves the full report of
 * `buildGtWorkbook` as `GoiThau_<code>_<from>_<to>.xlsx`. A text button on a
 * desktop; on a phone an item of the `⋯` menu (GS-09), like the Vật tư
 * ExportButton. The dialog, the reads, ExcelJS and the file helpers load
 * only when somebody exports.
 */
export function GtExportButton() {
  const { message } = App.useApp()
  const { data } = useGtPackage()
  const { can } = useGtCan(data.pkg)
  const phone = useFieldPhone()
  const [menuOpen, setMenuOpen] = useState(false)
  const [asking, setAsking] = useState(false)
  // A second click before the state answers must not export twice.
  const running = useRef(false)

  const run = async (from: DayKey, to: DayKey) => {
    if (running.current) return
    running.current = true
    try {
      const today = gtToday()
      const [{ buildGtWorkbook, gtReportFileName }, { downloadWorkbook }, { loadReportExtra }] = await Promise.all([
        import('../../../lib/goithau/export'),
        import('../../../lib/projectReport'),
        import('../../../lib/goithauApi/report'),
      ])
      const extra = await loadReportExtra(data.pkg.id, from, to, can('seePlanSplit'))
      const blob = await buildGtWorkbook(data, today, extra)
      downloadWorkbook(blob, gtReportFileName(data.pkg.code, from, to))
      setAsking(false)
    } catch (e) {
      message.error(`Không xuất được Excel: ${(e as Error).message}`)
    } finally {
      running.current = false
    }
  }

  if (!can('export')) return null

  const dialog = asking && (
    <Suspense fallback={null}>
      <ExportRangeModal open pkg={data.pkg} onClose={() => setAsking(false)} onExport={run} />
    </Suspense>
  )

  if (phone) {
    return (
      <>
        <Dropdown
          trigger={['click']}
          placement="bottomRight"
          open={menuOpen}
          onOpenChange={setMenuOpen}
          menu={{
            items: [{
              key: 'export',
              icon: <FileExcelOutlined aria-hidden />,
              label: LABEL,
              onClick: () => setAsking(true),
            }],
          }}
        >
          <Button
            aria-label="Thêm thao tác"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            icon={<EllipsisOutlined aria-hidden />}
          />
        </Dropdown>
        {dialog}
      </>
    )
  }

  return (
    <>
      <Button icon={<FileExcelOutlined aria-hidden />} onClick={() => setAsking(true)}>
        {LABEL}
      </Button>
      {dialog}
    </>
  )
}
