import { Alert, App, Button, Form, Input } from 'antd'
import { useRef, useState } from 'react'
import { SectionCard } from '../../../components/SectionCard'
import { useTypeScale } from '../../../components/typeScale'
import { vtToday } from '../../../domain/vattu/dates'
import { formatQty } from '../../../domain/vattu/format'
import { otherIn } from '../../../lib/vattuApi'
import { palette, space } from '../../../theme'
import { FIELD_TAB_BAR_SPACE, useFieldPhone } from '../../gs/fieldSections'
import { MaterialImage } from '../components/MaterialImage'
import { MaterialSelect } from '../components/MaterialSelect'
import { VtPage } from '../components/VtPage'
import { useVtCan } from '../useVtCan'
import { useVtMasters } from '../vtMasters'
import { usePutAwayData } from './putAwayData'
import { StockInFields } from './putAwayFields'
import { OTHER_IN_MAX_CODES, emptyStockIn, stockInError, stockInPayload, stockInQty, type StockInDraft } from './putAwayForm'
import { RecentStockIn } from './putAwayRecent'
import { noteOrNull } from './receiveForm'

const DESKTOP_WIDTH = 720

/**
 * Nhập khác (STK-2), designed at 390 px first: a material in use (B26) --
 * its image beside it (C2) -- the day, the place, the quantity with its
 * batches or, for CCDC/MMTB, one Mã quản lý per unit, and a reason, which
 * is required. The latest Nhập khác close the page; the admin may cancel
 * one (B18).
 */
export function OtherInScreen() {
  const { message } = App.useApp()
  const type = useTypeScale()
  const phone = useFieldPhone()
  const { can, isAdmin } = useVtCan()
  const writer = can('receive')
  const masters = useVtMasters()
  const { data, error, reload } = usePutAwayData()
  const today = vtToday()
  const m = masters.data
  const activeWarehouses = (m?.warehouses ?? []).filter((w) => w.active)
  // One active warehouse is the only answer: chosen for the user.
  const defaultWarehouse = activeWarehouses.length === 1 ? activeWarehouses[0].id : null
  const [materialId, setMaterialId] = useState<string | null>(null)
  const [draft, setDraft] = useState<StockInDraft>(() => emptyStockIn(today, null))
  const [reason, setReason] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** Set synchronously: a fast double tap records once. */
  const running = useRef(false)
  const material = m?.materials.find((x) => x.id === materialId) ?? null
  const shownDraft = draft.warehouseId === null && defaultWarehouse !== null ? { ...draft, warehouseId: defaultWarehouse } : draft

  const choose = (id: string | null) => {
    setFormError(null)
    setMaterialId(id)
    // The day and the place stay; what goes in starts again.
    setDraft((d) => ({ ...emptyStockIn(d.day, d.warehouseId), locationId: d.locationId }))
  }

  const submit = async () => {
    if (material === null || data === null || running.current) return
    const invalid = stockInError(shownDraft, material, { max: null, batches: data.batches, assets: data.assets })
      ?? (noteOrNull(reason) === null ? 'Cần nhập lý do' : null)
    if (invalid !== null) {
      setFormError(invalid)
      return
    }
    running.current = true
    setSaving(true)
    setFormError(null)
    try {
      await otherIn({
        materialId: material.id,
        warehouseId: shownDraft.warehouseId as string,
        locationId: shownDraft.locationId,
        occurredOn: shownDraft.day,
        reason: noteOrNull(reason) as string,
        ...stockInPayload(shownDraft, material, data.batches),
      })
      message.success(`Đã nhập khác ${formatQty(stockInQty(shownDraft, material))} ${material.unit} ${material.code}`)
      setMaterialId(null)
      setReason('')
      setDraft({ ...emptyStockIn(shownDraft.day, shownDraft.warehouseId), locationId: shownDraft.locationId })
      await reload()
    } catch (e) {
      setFormError((e as Error).message)
    } finally {
      running.current = false
      setSaving(false)
    }
  }

  const loadError = error ?? masters.error?.message ?? null
  return (
    <VtPage title="Nhập khác">
      <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, maxWidth: phone ? undefined : DESKTOP_WIDTH, minWidth: 0 }}>
        {loadError !== null && <Alert type="error" showIcon message={loadError} />}
        {writer && m !== null && (
          <SectionCard title="Vật tư">
            <div style={{ display: 'flex', flexDirection: 'column', gap: space.lg }}>
              <MaterialSelect materials={m.materials} value={materialId} onChange={choose} mode="input" />
              {material !== null && (
                <div style={{ display: 'flex', gap: space.lg, alignItems: 'flex-start', minWidth: 0 }}>
                  <MaterialImage path={material.imagePath} version={material.updatedAt} size={112} alt={material.name} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: space.xs, minWidth: 0 }}>
                    <span style={type.bodyStrong}>{`${material.code} · ${material.name}`}</span>
                    {material.spec && <span style={{ ...type.caption, color: palette.textSecondary }}>{material.spec}</span>}
                    <span style={type.body}>{`ĐVT ${material.unit}`}</span>
                  </div>
                </div>
              )}
            </div>
          </SectionCard>
        )}
        {writer && m !== null && material !== null && data !== null && (
          <>
            <SectionCard title="Nhập khác">
              <div style={{ display: 'flex', flexDirection: 'column', gap: space.lg }}>
                <StockInFields
                  value={shownDraft}
                  onChange={(d) => {
                    setFormError(null)
                    setDraft(d)
                  }}
                  material={material}
                  warehouses={m.warehouses}
                  locations={m.locations}
                  batches={data.batches}
                  today={today}
                  dayLabel="Ngày nhập"
                  maxUnits={OTHER_IN_MAX_CODES}
                />
                <Form layout="vertical" component="div">
                  <Form.Item label="Lý do" style={{ marginBottom: 0 }}>
                    <Input
                      aria-label="Lý do"
                      value={reason}
                      maxLength={500}
                      onChange={(e) => {
                        setFormError(null)
                        setReason(e.target.value)
                      }}
                    />
                  </Form.Item>
                </Form>
                {formError !== null && <Alert type="error" showIcon message={formError} />}
              </div>
            </SectionCard>
            {/* Outside the card, whose overflow clips: on a phone the bar sticks above the bottom bar, edge to edge. */}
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
              <Button type="primary" block loading={saving} onClick={() => void submit()}>Ghi nhận nhập khác</Button>
            </div>
          </>
        )}
        {m !== null && data !== null && (
          <RecentStockIn
            title="Nhập khác gần đây"
            movements={data.movements}
            kinds={['other_in']}
            materials={m.materials}
            warehouses={m.warehouses}
            locations={m.locations}
            batches={data.batches}
            canCancel={isAdmin}
            onCancelled={reload}
          />
        )}
      </div>
    </VtPage>
  )
}
