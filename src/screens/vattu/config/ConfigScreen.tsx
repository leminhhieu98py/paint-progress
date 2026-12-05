import { Tabs } from 'antd'
import { useMemo, useState } from 'react'
import { EmptyState } from '../../../components/EmptyState'
import { reorder, saveUsageLocation } from '../../../lib/vattuApi'
import { ExportButton } from '../components/ExportButton'
import { VtPage } from '../components/VtPage'
import { useVtCan } from '../useVtCan'
import { useVtMasters } from '../vtMasters'
import { AuditLogSection } from './AuditLogSection'
import { EmailSection } from './EmailSection'
import { HistoryImportSection } from './HistoryImportSection'
import { ImportLogSection } from './ImportLogSection'
import { NamedListSection } from './NamedListSection'
import { PlacesSection } from './PlacesSection'
import { USAGE_EXPORT_COLUMNS, usageExportRows } from './placesExport'
import { SettingsSection } from './SettingsSection'

/**
 * Cấu hình (VT-CFG), the admin's alone: Thông số, Email cảnh báo, Kho & vị
 * trí, Vị trí sử dụng, Import lịch sử, Lịch sử import and Nhật ký thay
 * đổi. Every write reads the shared lists again.
 */
export function ConfigScreen() {
  const { can } = useVtCan()
  const masters = useVtMasters()
  const [importVersion, setImportVersion] = useState(0)
  const data = masters.data
  // The audit log says a linked row by its code or name.
  const names = useMemo(() => {
    const out = new Map<string, string>()
    if (data === null) return out
    for (const m of data.materials) out.set(m.id, m.code)
    for (const p of data.projects) out.set(p.id, `${p.name} (${p.code})`)
    for (const w of data.warehouses) out.set(w.id, w.name)
    for (const l of data.locations) out.set(l.id, l.name)
    for (const u of data.usageLocations) out.set(u.id, u.name)
    for (const p of data.people) out.set(p.id, p.name)
    return out
  }, [data])

  if (!can('config')) {
    return <VtPage title="Cấu hình"><EmptyState title="Chỉ admin xem được Cấu hình" /></VtPage>
  }
  if (data === null) {
    return (
      <VtPage title="Cấu hình">
        {masters.error !== null
          ? <EmptyState tone="error" title="Không tải được cấu hình" description={masters.error.message} />
          : <EmptyState title="Đang tải cấu hình" />}
      </VtPage>
    )
  }

  return (
    <VtPage title="Cấu hình">
      <Tabs
        items={[
          {
            key: 'settings',
            label: 'Thông số',
            // Keyed by the stored values: a save shows them back as stored.
            children: <SettingsSection key={JSON.stringify(data.settings)} settings={data.settings} onSaved={masters.reload} />,
          },
          {
            key: 'email',
            label: 'Email cảnh báo',
            children: <EmailSection digestEnabled={data.settings.digestEnabled} onSettingsChanged={masters.reload} />,
          },
          {
            key: 'places',
            label: 'Kho & vị trí',
            children: <PlacesSection warehouses={data.warehouses} locations={data.locations} onChanged={masters.reload} />,
          },
          {
            key: 'usage',
            label: 'Vị trí sử dụng',
            children: (
              <NamedListSection
                noun="vị trí sử dụng"
                items={data.usageLocations}
                save={saveUsageLocation}
                reorder={(ids) => reorder('usage_location', ids)}
                onChanged={masters.reload}
                extra={(
                  <ExportButton
                    section="ViTriSuDung"
                    disabled={data.usageLocations.length === 0}
                    build={async () => {
                      const { buildVtTableXlsx } = await import('../../../lib/vattu/export')
                      return buildVtTableXlsx({
                        sheetName: 'Vị trí sử dụng', title: 'Vị trí sử dụng', columns: USAGE_EXPORT_COLUMNS,
                        rows: usageExportRows(data.usageLocations),
                      })
                    }}
                  />
                )}
              />
            ),
          },
          {
            key: 'imports',
            label: 'Import lịch sử',
            children: (
              <HistoryImportSection
                masters={data}
                onImported={async () => {
                  setImportVersion((v) => v + 1)
                  await masters.reload()
                }}
              />
            ),
          },
          { key: 'import-log', label: 'Lịch sử import', children: <ImportLogSection version={importVersion} /> },
          { key: 'audit', label: 'Nhật ký thay đổi', children: <AuditLogSection people={data.people} names={names} /> },
        ]}
      />
    </VtPage>
  )
}
