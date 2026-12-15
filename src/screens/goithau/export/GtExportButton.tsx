import { EllipsisOutlined, FileExcelOutlined, LoadingOutlined } from '@ant-design/icons'
import { App, Button, Dropdown } from 'antd'
import { useRef, useState } from 'react'
import { gtToday } from '../../../domain/goithau/dates'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtPackage } from '../package/usePackageData'
import { useGtCan } from '../useGtCan'

const LABEL = 'Xuất Excel'

/**
 * «Xuất Excel» of the package on screen (GT-XLS-1, contract §6.9), for every
 * role that reads it: the workbook of `buildGtWorkbook` saved as
 * `GoiThau_<code>_<yyyymmdd>.xlsx`. A text button on a desktop; on a phone an
 * item of the `⋯` menu (GS-09), like the Vật tư ExportButton. ExcelJS and the
 * file helpers load only when somebody exports.
 */
export function GtExportButton() {
  const { message } = App.useApp()
  const { data } = useGtPackage()
  const { can } = useGtCan(data.pkg)
  const phone = useFieldPhone()
  const [busy, setBusy] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  // A second click before the state answers must not export twice.
  const running = useRef(false)

  const run = async () => {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      const today = gtToday()
      const [{ buildGtWorkbook, gtExportFileName }, { downloadWorkbook }] = await Promise.all([
        import('../../../lib/goithau/export'),
        import('../../../lib/projectReport'),
      ])
      const blob = await buildGtWorkbook(data, today)
      downloadWorkbook(blob, gtExportFileName(data.pkg.code, today))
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
            icon: busy ? <LoadingOutlined aria-hidden /> : <FileExcelOutlined aria-hidden />,
            label: LABEL,
            disabled: busy,
            onClick: () => { void run() },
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
    )
  }

  return (
    <Button icon={<FileExcelOutlined aria-hidden />} loading={busy} onClick={() => { void run() }}>
      {LABEL}
    </Button>
  )
}
