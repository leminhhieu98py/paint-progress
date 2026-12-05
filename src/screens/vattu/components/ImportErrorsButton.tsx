import { DownloadOutlined } from '@ant-design/icons'
import { App, Button } from 'antd'
import { useRef, useState } from 'react'
import { vtToday } from '../../../domain/vattu/dates'

/**
 * The errors of a refused import as an Excel file (Dòng, Lỗi): a history
 * file can raise thousands, which a 10-row page cannot hand to whoever
 * cleans the data. The file helpers load only on a click.
 */
export function ImportErrorsButton({ fileName, errors }: {
  fileName: string
  errors: ReadonlyArray<{ row: number | null; message: string }>
}) {
  const { message } = App.useApp()
  const [busy, setBusy] = useState(false)
  // A second click before the state answers must not save twice.
  const running = useRef(false)

  const run = async () => {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      const [{ buildVtTableXlsx, importErrorsSheet, vtExportFileName }, { downloadWorkbook }] = await Promise.all([
        import('../../../lib/vattu/export'),
        import('../../../lib/projectReport'),
      ])
      const blob = await buildVtTableXlsx(importErrorsSheet(fileName, errors))
      downloadWorkbook(blob, vtExportFileName('LoiImport', vtToday()))
    } catch (e) {
      message.error(`Không tải được danh sách lỗi: ${(e as Error).message}`)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <Button icon={<DownloadOutlined aria-hidden />} loading={busy} onClick={() => { void run() }}>
      Tải danh sách lỗi
    </Button>
  )
}
