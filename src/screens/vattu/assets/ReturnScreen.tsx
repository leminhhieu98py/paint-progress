import { Alert, App, Button, Checkbox, Input, Select } from 'antd'
import { useMemo, useRef, useState } from 'react'
import { useAuth } from '../../../auth/AuthProvider'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { StatusPill } from '../../../components/StatusPill'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { useTypeScale } from '../../../components/typeScale'
import { useDebouncedValue } from '../../../components/useDebouncedValue'
import { vtToday } from '../../../domain/vattu/dates'
import { MISSING, formatDay } from '../../../domain/vattu/format'
import { ASSET_GROUPS, type DayKey, type PersonRef } from '../../../domain/vattu/types'
import { createReturn, repairFilePath, setReturnFile, uploadVattuFile } from '../../../lib/vattuApi'
import { palette, space } from '../../../theme'
import { FIELD_TAB_BAR_SPACE, useFieldPhone } from '../../gs/fieldSections'
import { MaterialSelect } from '../components/MaterialSelect'
import { VtPage } from '../components/VtPage'
import { VtProjectSelect } from '../components/VtProjectSelect'
import { useVtCan } from '../useVtCan'
import { useVtMasters } from '../vtMasters'
import {
  NO_ASSET_FILTERS, buildAssetRows, filterAssets, holderNames, overdueText, type AssetRowView,
} from './assetRows'
import { ReturnFields } from './ReturnFields'
import {
  EMPTY_RETURN, commonHolder, commonProject, repairFileExt, returnError, returnInput, type ReturnDraft,
} from './returnForm'
import { useAssetData } from './useAssetData'

const COUNT = new Intl.NumberFormat('vi-VN')
/** The most assets listed under the filters; more are reached by filtering more. */
const LIST_LIMIT = 30
/** A desktop gives the one-column form a reading width, not the whole content column. */
const DESKTOP_WIDTH = 720
const SPLIT = { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: space.xl, minWidth: 0 } as const
const FORM_COLUMN = {
  display: 'flex', flexDirection: 'column', gap: space.xl, minWidth: 0,
  flex: '1 1 360px', maxWidth: 520, position: 'sticky', top: space.xl,
  // Taller than a laptop screen once "Hư hỏng" adds its fields: the column scrolls itself, so the button stays reachable.
  maxHeight: `calc(100vh - ${2 * space.xl}px)`, overflowY: 'auto',
} as const
/** On a phone the wrappers make no box: the outer column stays the sticky bar's containing block, as before. */
const PASS = { display: 'contents' } as const

/**
 * Hoàn trả (VT-RET, RET-1), designed at 390 px first: pick the issued
 * assets coming back -- filtered by project, holder, material or typed
 * code, several at once -- then who returns them (their shared holder by
 * default), the day (up to today), the project (theirs by default), the
 * condition, who receives them (the user by default) and the place they go
 * back to. Hư hỏng needs a damage note and a repair slip number, its file
 * stored under each return; Thanh lý says how many it disposes of and asks
 * to confirm. The server's refusals (a day before the issue, …) are shown
 * as said.
 */
export function ReturnScreen() {
  const { message } = App.useApp()
  const type = useTypeScale()
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const { can } = useVtCan()
  const writer = can('return')
  const profileId = useAuth().profile?.id ?? null
  const masters = useVtMasters()
  const { data, loading, error, reload } = useAssetData(false)
  const today = vtToday()
  const m = masters.data

  const issuedRows = useMemo(
    () => (m === null || data === null ? [] : buildAssetRows(data.assets.filter((a) => a.status === 'issued'), m, today)),
    [m, data, today],
  )
  const [query, setQuery] = useState('')
  const search = useDebouncedValue(query)
  const [projectId, setProjectId] = useState<string | null>(null)
  const [holder, setHolder] = useState<string | null>(null)
  const [materialId, setMaterialId] = useState<string | null>(null)
  const found = useMemo(
    () => filterAssets(issuedRows, { ...NO_ASSET_FILTERS, search, projectId, holder, materialId }),
    [issuedRows, search, projectId, holder, materialId],
  )
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set())
  // Only assets still issued count: one returned elsewhere meanwhile drops out after the reload.
  const selected = issuedRows.filter((r) => selectedIds.has(r.asset.id))
  const selectedAssets = selected.map((r) => r.asset)
  const assetMaterials = useMemo(() => (m?.materials ?? []).filter((x) => ASSET_GROUPS.includes(x.grp)), [m])

  const [draft, setDraft] = useState<ReturnDraft>(() => ({ ...EMPTY_RETURN, day: today }))
  /** Undefined until picked: Người trả follows the picked assets' holder, Người tiếp nhận is the user. */
  const [returner, setReturner] = useState<PersonRef | null | undefined>(undefined)
  const [receiver, setReceiver] = useState<PersonRef | null | undefined>(undefined)
  const [formError, setFormError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  /** Set synchronously: a fast double tap records one return. */
  const running = useRef(false)

  const people = m?.people ?? []
  const listed = (p: PersonRef | null) => p !== null && people.some((x) => (x.kind === 'employee' ? p.employeeId : p.profileId) === x.id)
  const holderDefault = commonHolder(selectedAssets)
  const me = people.find((p) => p.kind === 'account' && p.id === profileId)
  const activeWarehouses = (m?.warehouses ?? []).filter((w) => w.active)
  const shown: ReturnDraft = {
    ...draft,
    projectId: draft.projectId ?? commonProject(selectedAssets),
    returner: returner !== undefined ? returner : (listed(holderDefault) ? holderDefault : null),
    receiver: receiver !== undefined ? receiver : (me ? { employeeId: null, profileId: me.id, name: me.name } : null),
    // One active warehouse is the only answer: chosen for the user.
    place: draft.place.warehouseId === null && activeWarehouses.length === 1
      ? { warehouseId: activeWarehouses[0].id, locationId: null }
      : draft.place,
  }
  const disposing = shown.condition === 'disposed'

  const toggle = (ids: string[], on: boolean) => {
    setFormError(null)
    setSelectedIds((s) => {
      const next = new Set(s)
      for (const id of ids) {
        if (on) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  const submit = () => {
    if (running.current) return
    const invalid = returnError(shown, { today, count: selected.length })
    if (invalid !== null) {
      setFormError(invalid)
      return
    }
    setFormError(null)
    if (disposing) setConfirming(true)
    else void write()
  }

  const write = async () => {
    if (running.current) return
    running.current = true
    setSaving(true)
    const n = selected.length
    try {
      // Without the picked project, each asset goes back on its own (the server's default).
      const ids = await createReturn(returnInput({ ...shown, projectId: draft.projectId }, selected.map((r) => r.asset.id)))
      const file = shown.condition === 'damaged' ? shown.file : null
      // Each return gets its own copy; one that fails does not stop the others.
      const failed: string[] = []
      let fileError = ''
      if (file !== null) {
        for (const [i, id] of ids.entries()) {
          try {
            const path = repairFilePath(id, repairFileExt(file.type))
            await uploadVattuFile(path, file, file.type)
            await setReturnFile(id, path)
          } catch (e) {
            failed.push(selected[i]?.asset.mgmtCode ?? id)
            fileError = (e as Error).message
          }
        }
      }
      if (failed.length > 0) {
        message.warning(`Đã ghi nhận hoàn trả ${n} tài sản, chưa lưu được file của ${failed.join(', ')}: ${fileError}`)
      }
      else message.success(disposing ? `Đã thanh lý ${n} tài sản` : `Đã ghi nhận hoàn trả ${n} tài sản`)
      // The day, the receiver and the place stay for the next assets of the same return.
      setConfirming(false)
      setSelectedIds(new Set())
      setReturner(undefined)
      setDraft((d) => ({ ...d, condition: null, damageNote: '', repairSlipNo: '', file: null, projectId: null }))
      await reload()
    } catch (e) {
      setFormError((e as Error).message)
    } finally {
      running.current = false
      setSaving(false)
    }
  }

  const loadError = error ?? masters.error?.message ?? null
  const column = { display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, minWidth: 0 } as const
  const foundIds = found.map((r) => r.asset.id)
  const allPicked = foundIds.length > 0 && foundIds.every((id) => selectedIds.has(id))
  const somePicked = foundIds.some((id) => selectedIds.has(id))

  return (
    <VtPage title="Hoàn trả" facts={[{ value: COUNT.format(issuedRows.length), label: 'tài sản đang cấp' }]}>
      <div style={column}>
        {loadError !== null && <Alert type="error" showIcon message={loadError} />}
        {/* On a desktop the form stands beside the list, sticky, not under 30 cards (~3 000px down); a narrow window wraps it under. */}
        <div style={phone ? PASS : SPLIT}>
          <div style={phone ? PASS : { ...column, flex: '1 1 480px', maxWidth: DESKTOP_WIDTH }}>
            {writer && m !== null && (
              <SectionCard title="Tài sản đang cấp">
                <div style={{ display: 'flex', flexDirection: 'column', gap: space.md, minWidth: 0 }}>
                  <Input
                    aria-label="Tìm mã quản lý, tên"
                    placeholder="Mã quản lý, tên"
                    allowClear
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <VtProjectSelect projects={m.projects} value={projectId} onChange={setProjectId} mode="filter" ariaLabel="Lọc dự án" allowClear />
                  <Select<string>
                    aria-label="Lọc người giữ"
                    placeholder="Lọc người giữ"
                    {...searchSelectProps}
                    {...fullOptions}
                    style={{ width: '100%' }}
                    allowClear
                    value={holder}
                    onChange={(v) => setHolder(v ?? null)}
                    options={holderNames(issuedRows).map((n) => ({ value: n, label: n, title: n }))}
                  />
                  <MaterialSelect materials={assetMaterials} value={materialId} onChange={setMaterialId} mode="filter" ariaLabel="Lọc vật tư" allowClear />
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: space.md, flexWrap: 'wrap' }}>
                    <Checkbox
                      checked={allPicked}
                      indeterminate={somePicked && !allPicked}
                      disabled={foundIds.length === 0}
                      onChange={(e) => toggle(foundIds, e.target.checked)}
                    >
                      {`Chọn tất cả ${COUNT.format(foundIds.length)} tài sản`}
                    </Checkbox>
                    {selected.length > 0 && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm }}>
                        <span style={type.bodyStrong}>{`Đã chọn ${COUNT.format(selected.length)} tài sản`}</span>
                        <Button type="link" onClick={() => setSelectedIds(new Set())} style={{ paddingInline: 0 }}>Bỏ chọn</Button>
                      </span>
                    )}
                  </div>
                  {found.length === 0 ? (
                    <EmptyState title={loading || masters.loading ? 'Đang tải' : 'Không có tài sản đang cấp phù hợp'} />
                  ) : (
                    <div role="list" aria-label="Tài sản đang cấp" style={{ display: 'flex', flexDirection: 'column', gap: space.sm }}>
                      {found.slice(0, LIST_LIMIT).map((r) => (
                        <div role="listitem" key={r.asset.id}>
                          <AssetPick row={r} checked={selectedIds.has(r.asset.id)} onChange={(on) => toggle([r.asset.id], on)} />
                        </div>
                      ))}
                      {found.length > LIST_LIMIT && (
                        <span style={{ ...type.caption, color: palette.textSecondary }}>
                          {`và ${COUNT.format(found.length - LIST_LIMIT)} tài sản khác, lọc thêm để thấy`}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </SectionCard>
            )}
          </div>

          {writer && m !== null && selected.length > 0 && (
            <div style={phone ? PASS : FORM_COLUMN}>
              <SectionCard title="Hoàn trả">
                <div style={{ display: 'flex', flexDirection: 'column', gap: space.lg }}>
                  <ReturnFields
                    value={shown}
                    onChange={(d) => {
                      setFormError(null)
                      if (d.returner !== shown.returner) setReturner(d.returner)
                      if (d.receiver !== shown.receiver) setReceiver(d.receiver)
                      // The shown default project is not a pick: the draft keeps null until one is made.
                      setDraft({ ...d, projectId: d.projectId === shown.projectId ? draft.projectId : d.projectId })
                    }}
                    count={selected.length}
                    mixedProjects={new Set(selectedAssets.map((a) => a.projectId)).size > 1}
                    people={people}
                    projects={m.projects}
                    warehouses={m.warehouses}
                    locations={m.locations}
                    today={today}
                  />
                  {formError !== null && !confirming && <Alert type="error" showIcon message={formError} />}
                </div>
              </SectionCard>
              {/* Outside the card, whose overflow clips: on a phone the bar sticks above the bottom bar, edge to edge (VtPage's gutter). */}
              <div
                style={phone ? {
                  position: 'sticky',
                  bottom: FIELD_TAB_BAR_SPACE,
                  zIndex: 2,
                  margin: `0 -${space.lg}px`,
                  padding: `${space.md}px ${space.lg}px`,
                  background: palette.bgContainer,
                  borderTop: `1px solid ${palette.borderSplit}`,
                } : undefined}
              >
                <Button type="primary" block loading={saving && !confirming} onClick={submit}>Ghi nhận hoàn trả</Button>
              </div>
            </div>
          )}
        </div>
      </div>
      <ConsequenceModal
        open={confirming}
        tone="danger"
        title={`Thanh lý ${selected.length} tài sản?`}
        items={selected.map((r) => ({ label: `${r.asset.mgmtCode} · ${r.asset.name}`, meta: r.asset.holder?.name }))}
        consequences={['Tài sản chuyển sang Đã thanh lý, không cấp phát lại được']}
        okText="Thanh lý"
        confirmLoading={saving}
        error={confirming ? formError : null}
        onCancel={() => {
          if (saving) return
          setConfirming(false)
          setFormError(null)
        }}
        onOk={() => void write()}
      />
    </VtPage>
  )
}

/** One issued asset to tick: Mã quản lý and name, who holds it on which project, its Hạn trả. */
function AssetPick({ row, checked, onChange }: { row: AssetRowView; checked: boolean; onChange: (on: boolean) => void }) {
  const type = useTypeScale()
  const a = row.asset
  return (
    <Checkbox
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      style={{
        width: '100%',
        padding: space.md,
        border: `1px solid ${checked ? palette.accent : palette.borderSplit}`,
        borderRadius: 11,
        background: palette.bgContainer,
        minWidth: 0,
      }}
    >
      <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <span style={type.bodyStrong}>{`${a.mgmtCode} · ${a.name}`}</span>
        <span style={{ ...type.caption, color: palette.textSecondary }}>
          {`${a.holder?.name ?? MISSING} · ${row.projectLabel ?? MISSING}`}
        </span>
        <span style={{ ...type.caption, color: palette.textSecondary }}>
          {`${row.material?.code ?? 'Chưa có mã VTTB'} · Hạn trả ${formatDay(a.returnDueOn as DayKey | null)}`}
        </span>
        {row.overdueDays !== null && (
          <span style={{ marginTop: space.xs }}><StatusPill tone="danger">{overdueText(row.overdueDays)}</StatusPill></span>
        )}
      </span>
    </Checkbox>
  )
}
