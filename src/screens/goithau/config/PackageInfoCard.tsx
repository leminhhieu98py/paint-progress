import { Alert, App, Button, Descriptions, Form, Modal, Select } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { CategoryBadge } from '../../../components/CategoryBadge'
import type { CategoryValue } from '../../../components/categoryTone'
import { ColorField, HEX_COLOR } from '../../../components/ColorField'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps } from '../../../components/searchSelect'
import { formatDay } from '../../../domain/goithau/dates'
import { PACKAGE_STATUS_LABEL } from '../../../domain/goithau/format'
import type { GtContractor, GtContractorAccount, GtPackage } from '../../../domain/goithau/types'
import { listContractors } from '../../../lib/goithauApi/contractors'
import { savePackageKpiColors, setPackageAccounts } from '../../../lib/goithauApi/packages'
import { MISSING, formatAreaM2, formatHours } from '../../../lib/format'
import { listProjectNames } from '../../../lib/projectsApi'
import { space } from '../../../theme'
import { KPI_COLOR_DEFAULTS } from '../../../theme/kpiColors'
import { useFieldPhone } from '../../gs/fieldSections'
import { PackageModal } from '../packages/PackageModal'
import { useGtPackage } from '../package/usePackageData'
import { useGtCan } from '../useGtCan'
import { PackageSettingsModal } from './PackageSettingsModal'

const accountText = (a: GtContractorAccount) => `${a.fullName} (${a.username})`

/**
 * «Giao tài khoản» (CR-19): the accounts of the package's contractor that may
 * record its progress. Saving replaces the package's set.
 */
function PackageAccountsModal({ pkg, accounts, onClose, onSaved }: {
  pkg: GtPackage
  accounts: GtContractorAccount[]
  onClose: () => void
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const own = accounts.filter((a) => a.contractorId === pkg.contractorId)
  const [chosen, setChosen] = useState<string[]>(own.filter((a) => a.packageIds.includes(pkg.id)).map((a) => a.userId))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  const save = async () => {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      await setPackageAccounts(pkg.id, chosen)
      message.success(`Đã giao tài khoản cho gói ${pkg.code}`)
      onSaved()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      title="Giao tài khoản"
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} onClick={() => void save()}>Lưu</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <Form.Item label={`Tài khoản của ${pkg.contractorName}`}>
          <Select<string[]>
            aria-label="Tài khoản"
            {...searchSelectProps}
            mode="multiple"
            allowClear
            placeholder="Chọn tài khoản"
            value={chosen}
            onChange={(v) => setChosen(v ?? [])}
            options={own.map((a) => ({ value: a.userId, label: accountText(a) }))}
            style={{ width: '100%' }}
          />
        </Form.Item>
      </Form>
    </Modal>
  )
}

type KpiFamily = 'plan' | 'actual'

const KPI_FAMILY_LABEL: Record<KpiFamily, string> = { plan: 'Kế hoạch', actual: 'Thực hiện' }

/**
 * «Màu biểu đồ KPI» (R8-KPI-4, contract-rel5 §5.2): the package's plan and
 * actual colours, each a ColorField, and «Màu mặc định» putting both back
 * (null). Written on change as the Sàn KPI colour table writes a deck's
 * (RV6-28, RV6-31): both colours every time -- a colour not chosen stays
 * null, the default -- then the package is read again, the fields held
 * until it is. A typed hex goes out
 * once complete; a half-typed one goes nowhere and is let go on blur. A
 * swatch drag goes out once, 400 ms after its last step or when the swatch
 * is left.
 */
function KpiColorFields({ pkg, onSaved }: { pkg: GtPackage; onSaved: () => Promise<unknown> }) {
  const { message } = App.useApp()
  const [saving, setSaving] = useState(false)
  const [hexDraft, setHexDraft] = useState<Partial<Record<KpiFamily, string>>>({})
  // One slot: a pointer drags one swatch at a time.
  const pending = useRef<{ family: KpiFamily; color: string } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current)
  }, [])

  const stored = (f: KpiFamily) => (f === 'plan' ? pkg.kpiPlanColor : pkg.kpiActualColor) ?? null
  const storedOrDefault = (f: KpiFamily) => (stored(f) ?? KPI_COLOR_DEFAULTS[f]).toLowerCase()

  /** The swatch drag still waiting, if any, taken out of the queue. */
  const takePending = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
    const p = pending.current
    pending.current = null
    return p
  }

  const write = async (colors: { plan: string | null; actual: string | null }) => {
    setSaving(true)
    try {
      await savePackageKpiColors({ packageId: pkg.id, ...colors })
      // Held until the package is read again: a change made before would carry the old stored colour.
      await onSaved()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const writeFamily = (family: KpiFamily, color: string) => {
    // A drag on the other family still waiting rides along, so it cannot land later with the older colour.
    const p = takePending()
    const carried = (f: KpiFamily) => (p !== null && p.family === f ? p.color : stored(f))
    void write({
      plan: family === 'plan' ? color : carried('plan'),
      actual: family === 'actual' ? color : carried('actual'),
    })
  }

  const flush = () => {
    const p = pending.current
    if (p !== null) writeFamily(p.family, p.color)
  }

  const queue = (family: KpiFamily, color: string) => {
    const p = pending.current
    if (p !== null && p.family !== family) flush()
    else takePending()
    // Back where the swatch started: nothing to write.
    if (color === storedOrDefault(family)) return
    pending.current = { family, color }
    timer.current = setTimeout(flush, 400)
  }

  const field = (family: KpiFamily) => {
    const draft = hexDraft[family]
    const shown = draft !== undefined && HEX_COLOR.test(draft) ? draft.toLowerCase() : storedOrDefault(family)
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm }}>
        {KPI_FAMILY_LABEL[family]}
        <ColorField
          label={KPI_FAMILY_LABEL[family]}
          value={shown}
          hex={draft}
          disabled={saving}
          onColor={(color) => writeFamily(family, color)}
          onSwatchColor={(color) => queue(family, color)}
          onSwatchBlur={flush}
          onHex={(typed) => setHexDraft((d) => ({ ...d, [family]: typed }))}
          onHexBlur={() => setHexDraft((d) => {
            const rest = { ...d }
            delete rest[family]
            return rest
          })}
        />
      </span>
    )
  }

  return (
    <span style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: space.lg }}>
      {field('plan')}
      {field('actual')}
      {/* Nothing to clear while both are the defaults. */}
      <IconAction
        verb="resetDefault"
        label="Màu mặc định"
        disabled={saving || (stored('plan') === null && stored('actual') === null)}
        onClick={() => {
          takePending()
          void write({ plan: null, actual: null })
        }}
      />
    </span>
  )
}

/**
 * «Thông tin gói» of Cấu hình (GT-CFG-1): the package's fields as the list
 * dialog holds them, how many days back a contractor may record and the
 * package settings (R3-SETTINGS). The admin also sees the accounts given the
 * package, edits the package in the list's dialog, the settings in «Thông số
 * gói», gives it to accounts of its contractor, and picks the KPI chart's
 * colours (R8-KPI-4). `accounts` is every contractor account (admin; null
 * for everybody else).
 */
export function PackageInfoCard({ accounts, accountsError = false, onAccountsChanged }: {
  accounts: GtContractorAccount[] | null
  /** The accounts could not be read: said so, rather than «-». */
  accountsError?: boolean
  onAccountsChanged: () => void
}) {
  const phone = useFieldPhone()
  const { data, reload } = useGtPackage()
  const { pkg } = data
  const { can } = useGtCan(pkg)
  const admin = can('config')
  const [editing, setEditing] = useState(false)
  const [assigning, setAssigning] = useState(false)
  const [setting, setSetting] = useState(false)
  const [contractors, setContractors] = useState<GtContractor[]>([])
  const [projects, setProjects] = useState<Array<{ id: string; name: string; code: string }>>([])

  // The package dialog's lists, read when it opens.
  useEffect(() => {
    if (!editing) return
    let live = true
    listContractors().then((rows) => { if (live) setContractors(rows) }, () => {})
    listProjectNames({ activeOnly: true, includeId: pkg.projectId }).then(
      (rows) => { if (live) setProjects(rows) },
      () => {},
    )
    return () => {
      live = false
    }
  }, [editing, pkg.projectId])

  const given = (accounts ?? []).filter((a) => a.packageIds.includes(pkg.id)).map(accountText)
  const items = [
    { key: 'code', label: 'Mã gói', children: pkg.code },
    { key: 'name', label: 'Tên gói', children: pkg.name },
    { key: 'project', label: 'Dự án', children: `${pkg.projectName} (${pkg.projectCode})` },
    { key: 'contractor', label: 'Nhà thầu', children: pkg.contractorName },
    { key: 'start', label: 'Ngày bắt đầu', children: formatDay(pkg.startDate) },
    { key: 'end', label: 'Ngày kết thúc', children: formatDay(pkg.endDate) },
    {
      key: 'status',
      label: 'Trạng thái',
      children: (
        <CategoryBadge category="gtPackageStatus" value={PACKAGE_STATUS_LABEL[pkg.status] as CategoryValue<'gtPackageStatus'>} />
      ),
    },
    { key: 'window', label: 'Số ngày được sửa', children: String(pkg.editWindowDays) },
    { key: 'hours', label: 'Số giờ mỗi ca', children: formatHours(pkg.hoursPerShift) },
    // Two-decimal figures already in % (the label says so): formatAreaM2 is the unit-agnostic 2-decimal shape.
    { key: 'warn', label: 'Ngưỡng cảnh báo vật tư (%)', children: formatAreaM2(pkg.warnPct) },
    { key: 'thinner', label: 'Định mức thinner (%)', children: formatAreaM2(pkg.thinnerNormPct) },
    ...(admin ? [{
      key: 'accounts',
      label: 'Tài khoản được giao',
      children: accounts === null
        ? (accountsError ? 'Không tải được' : MISSING)
        : (given.length === 0 ? MISSING : given.join(', ')),
    }] : []),
    ...(admin ? [{
      key: 'kpiColors',
      label: 'Màu biểu đồ KPI',
      span: 'filled' as const,
      children: <KpiColorFields pkg={pkg} onSaved={reload} />,
    }] : []),
  ]

  return (
    <SectionCard
      title="Thông tin gói"
      extra={admin && (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm }}>
          {/* Only once the accounts are read: an empty choice saved would take the package from everyone. */}
          {accounts !== null && (
            <IconAction verb="assign" label="Giao tài khoản" onClick={() => setAssigning(true)} />
          )}
          <IconAction verb="edit" label="Sửa thông tin gói" onClick={() => setEditing(true)} />
          <IconAction verb="settings" label="Sửa thông số gói" onClick={() => setSetting(true)} />
        </span>
      )}
    >
      {/* 2 to a row at lg: 3 at 1024 px break the values mid-word. */}
      <Descriptions bordered column={phone ? 1 : { md: 1, lg: 2, xl: 3, xxl: 3 }} items={items} />

      {admin && editing && (
        <PackageModal
          open
          initial={pkg}
          contractors={contractors}
          projects={projects}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false)
            void reload()
          }}
        />
      )}
      {admin && setting && (
        <PackageSettingsModal
          open
          pkg={pkg}
          onClose={() => setSetting(false)}
          onSaved={() => {
            setSetting(false)
            void reload()
          }}
        />
      )}
      {admin && assigning && (
        <PackageAccountsModal
          pkg={pkg}
          accounts={accounts ?? []}
          onClose={() => setAssigning(false)}
          onSaved={() => {
            setAssigning(false)
            onAccountsChanged()
            void reload()
          }}
        />
      )}
    </SectionCard>
  )
}
