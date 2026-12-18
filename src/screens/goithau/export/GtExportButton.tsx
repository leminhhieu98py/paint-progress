import { EllipsisOutlined, FileExcelOutlined } from '@ant-design/icons'
import { App, Button, Dropdown } from 'antd'
import { useRef, useState } from 'react'
import { gtExportRange, gtToday } from '../../../domain/goithau/dates'
import type { DayKey } from '../../../domain/goithau/types'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtPackage } from '../package/usePackageData'
import { useGtCan } from '../useGtCan'

const LABEL = 'Xuất Excel'

/**
 * Below any work date: the report reads every row up to today, then takes
 * its range from what came back (the loader's dates only bound the manpower
 * and OT rows; the range starts at or before every one of them).
 */
const READ_FROM: DayKey = '1900-01-01'

/** The drawings are signed again for the export: enough to load them, the page's own URLs may have expired. */
const SIGN_SECONDS = 300

/**
 * «Xuất Excel» of the package on screen (GT-XLS-2, R8-XLS-1), for every role
 * that reads it: downloads at once, no dialog. Reads the P2/P3 rows of the
 * package (`loadReportExtra`, the computed / override plan split for the
 * admin only, AC-9), takes the range from the package start (or its earliest
 * data, when older) to today (`gtExportRange`) and saves the report of
 * `buildGtWorkbook`, its drawings painted from URLs signed again at that
 * moment (the page's own when signing fails), as
 * `GoiThau_<code>_<from>_<to>.xlsx`. A text button on a desktop;
 * on a phone an item of the `⋯` menu (GS-09), like the Vật tư ExportButton.
 * The reads, ExcelJS and the file helpers load only when somebody exports.
 */
export function GtExportButton() {
  const { message } = App.useApp()
  const { data, urls } = useGtPackage()
  const { can } = useGtCan(data.pkg)
  const phone = useFieldPhone()
  const [menuOpen, setMenuOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  // A second click before the state answers must not export twice.
  const running = useRef(false)

  const run = async () => {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      const today = gtToday()
      const [
        { buildGtWorkbook, gtReportFileName }, { downloadWorkbook }, { loadReportExtra }, { gtSignedUrls },
      ] = await Promise.all([
        import('../../../lib/goithau/export'),
        import('../../../lib/projectReport'),
        import('../../../lib/goithauApi/report'),
        import('../../../lib/goithauApi/storage'),
      ])
      const extra = await loadReportExtra(data.pkg.id, READ_FROM, today, can('seePlanSplit'))
      const { from, to } = gtExportRange({
        pkg: data.pkg, data, manpowerDays: extra.days, receipts: extra.receipts, issues: extra.issues, today,
      })
      const drawings = data.drawings.flatMap((d) => (d.imagePath === null ? [] : [{ id: d.id, path: d.imagePath }]))
      const signed = await gtSignedUrls(drawings.map((d) => d.path), SIGN_SECONDS).catch(() => null)
      const fresh = signed === null
        ? urls
        : Object.fromEntries(drawings.flatMap((d) => {
          const url = signed.get(d.path)
          return url === undefined ? [] : [[d.id, url]]
        }))
      const blob = await buildGtWorkbook(data, today, { ...extra, from, to }, fresh)
      downloadWorkbook(blob, gtReportFileName(data.pkg.code, from, to))
    } catch (e) {
      message.error(`Không xuất được Excel: ${(e as Error).message}`)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  if (!can('export')) return null

  if (phone) {
    return (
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
            disabled: busy,
            onClick: () => void run(),
          }],
        }}
      >
        <Button
          aria-label="Thêm thao tác"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          loading={busy}
          icon={<EllipsisOutlined aria-hidden />}
        />
      </Dropdown>
    )
  }

  return (
    <Button icon={<FileExcelOutlined aria-hidden />} loading={busy} onClick={() => void run()}>
      {LABEL}
    </Button>
  )
}
