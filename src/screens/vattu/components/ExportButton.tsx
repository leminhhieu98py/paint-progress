import { EllipsisOutlined, FileExcelOutlined, LoadingOutlined } from '@ant-design/icons'
import { App, Button, Dropdown } from 'antd'
import { useRef, useState } from 'react'
import { vtToday } from '../../../domain/vattu/dates'
import type { VtExportSection } from '../../../lib/vattu/export'
import { useFieldPhone } from '../../gs/fieldSections'

const LABEL = 'Xuất Excel'

/**
 * The export of a Vật tư table (VT-XLS): `build` writes the rows the screen
 * shows under its filters, saved as `<Section>_<yyyymmdd>.xlsx`. A text
 * button on a desktop (RV8-1); on a phone an item of the `⋯` menu (GS-09).
 * The file helpers load only when somebody exports.
 */
export function ExportButton({ section, build, disabled }: {
  section: VtExportSection
  build: () => Promise<Blob>
  disabled?: boolean
}) {
  const { message } = App.useApp()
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
      const blob = await build()
      const [{ vtExportFileName }, { downloadWorkbook }] = await Promise.all([
        import('../../../lib/vattu/export'),
        import('../../../lib/projectReport'),
      ])
      downloadWorkbook(blob, vtExportFileName(section, vtToday()))
    } catch (e) {
      message.error(`Không xuất được Excel: ${(e as Error).message}`)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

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
            disabled: busy || disabled,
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
    <Button aria-label={LABEL} loading={busy} disabled={disabled} onClick={() => { void run() }}>
      {LABEL}
    </Button>
  )
}
