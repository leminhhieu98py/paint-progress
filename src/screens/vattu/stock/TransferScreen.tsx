import { Alert, App, Button, DatePicker, Form, Segmented, Select } from 'antd'
import dayjs from 'dayjs'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { useTypeScale } from '../../../components/typeScale'
import { stockByMaterial } from '../../../domain/vattu/calc'
import { addDays, vtToday } from '../../../domain/vattu/dates'
import { ASSET_STATUS_LABEL, MISSING, formatDay, formatQty } from '../../../domain/vattu/format'
import {
  ASSET_GROUPS, type Asset, type Batch, type DayKey, type Movement, type StockPick, type StockRow,
} from '../../../domain/vattu/types'
import {
  cancelMovement, listAssets, listBatches, listMovements, listStock, transferAsset, transferStock,
} from '../../../lib/vattuApi'
import { palette, space } from '../../../theme'
import { FIELD_TAB_BAR_SPACE, useFieldPhone } from '../../gs/fieldSections'
import { MaterialImage } from '../components/MaterialImage'
import { MaterialSelect } from '../components/MaterialSelect'
import { StockRowPicker } from '../components/StockRowPicker'
import { VtPage } from '../components/VtPage'
import { VtQtyInput } from '../components/VtQtyInput'
import { WarehouseLocationSelect, type WarehouseLocation } from '../components/WarehouseLocationSelect'
import { RECENT_DAYS } from '../inbound/putAwayData'
import { placeLabel } from '../inbound/putAwayRows'
import { useVtCan } from '../useVtCan'
import { useVtMasters, type VtMasters } from '../vtMasters'

const DESKTOP_WIDTH = 720
const RECENT_LIMIT = 10

type Mode = 'stock' | 'asset'

interface TransferData {
  stock: StockRow[]
  batches: Batch[]
  assets: Asset[]
  movements: Movement[]
}

const samePlace = (a: { warehouseId: string | null; locationId: string | null }, b: WarehouseLocation) =>
  a.warehouseId === b.warehouseId && a.locationId === b.locationId

/**
 * Chuyển kho/vị trí (STK-5), designed at 390 px first: a quantity from one
 * stock row (warehouse × location × batch, the earliest-expiring picked
 * first) to another place, up to what the row holds; or an asset in stock
 * or Chờ sửa to another place. The latest transfers close the page; the
 * admin may cancel one, both halves (B18).
 */
export function TransferScreen() {
  const { message } = App.useApp()
  const type = useTypeScale()
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const { can, isAdmin } = useVtCan()
  const writer = can('transfer')
  const masters = useVtMasters()
  const m = masters.data
  const today = vtToday()
  const [data, setData] = useState<TransferData | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const latest = useRef(0)
  const [mode, setMode] = useState<Mode>('stock')
  const [materialId, setMaterialId] = useState<string | null>(null)
  const [pick, setPick] = useState<StockPick | null>(null)
  const [assetId, setAssetId] = useState<string | null>(null)
  const [to, setTo] = useState<WarehouseLocation>({ warehouseId: null, locationId: null })
  const [qty, setQty] = useState<number | null>(null)
  const [day, setDay] = useState<DayKey>(today)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const running = useRef(false)

  const reload = useCallback(async () => {
    const mine = ++latest.current
    try {
      const [stock, batches, assets, movements] = await Promise.all([
        listStock(), listBatches(), listAssets(), listMovements({ from: addDays(vtToday(), -RECENT_DAYS) }),
      ])
      if (mine === latest.current) {
        setData({ stock, batches, assets, movements })
        setLoadError(null)
      }
    } catch (e) {
      if (mine === latest.current) setLoadError((e as Error).message)
    }
  }, [])
  useEffect(() => {
    void reload()
    return () => {
      latest.current += 1
    }
  }, [reload])

  const stockMap = useMemo(() => (data === null ? new Map<string, number>() : stockByMaterial(data.stock, [])), [data])
  // Quantity materials holding stock; CCDC/MMTB move by Mã quản lý.
  const movable = useMemo(
    () => (m?.materials ?? []).filter((x) => !ASSET_GROUPS.includes(x.grp) && (stockMap.get(x.id) ?? 0) > 0),
    [m, stockMap],
  )
  const material = movable.find((x) => x.id === materialId) ?? null
  const batchMap = useMemo(() => new Map((data?.batches ?? []).map((b) => [b.id, b])), [data])
  const inStore = useMemo(
    () => (data?.assets ?? []).filter((a) => a.active && (a.status === 'in_stock' || a.status === 'repair'))
      .sort((a, b) => a.mgmtCode.localeCompare(b.mgmtCode)),
    [data],
  )
  const chosenAsset = inStore.find((a) => a.id === assetId) ?? null
  const places = { warehouses: m?.warehouses ?? [], locations: m?.locations ?? [] }
  const assetLabel = (a: Asset) => [
    a.mgmtCode, a.name, placeLabel(a.warehouseId, a.locationId, places),
    ...(a.status === 'repair' ? [ASSET_STATUS_LABEL.repair] : []),
  ].join(' · ')

  const clear = () => {
    setFormError(null)
    setPick(null)
    setQty(null)
  }

  const problem = (): string | null => {
    if (to.warehouseId === null) return 'Cần chọn kho'
    if (mode === 'asset') {
      if (chosenAsset === null) return 'Cần chọn tài sản'
      return samePlace(chosenAsset, to) ? 'Vị trí đích trùng vị trí nguồn' : null
    }
    if (material === null) return 'Thiếu vật tư'
    if (pick === null) return 'Cần chọn kho nguồn'
    if (samePlace(pick, to)) return 'Vị trí đích trùng vị trí nguồn'
    if (qty === null || !(qty > 0)) return 'Thiếu số lượng'
    const held = data?.stock.find((s) => s.materialId === material.id && s.warehouseId === pick.warehouseId
      && s.locationId === pick.locationId && s.batchId === pick.batchId)?.qty ?? 0
    return qty > held ? `Không đủ tồn: còn ${formatQty(held)}` : null
  }

  const submit = async () => {
    if (running.current || m === null) return
    const invalid = problem()
    if (invalid !== null) {
      setFormError(invalid)
      return
    }
    running.current = true
    setSaving(true)
    setFormError(null)
    const where = placeLabel(to.warehouseId, to.locationId, m)
    try {
      if (mode === 'asset' && chosenAsset !== null) {
        await transferAsset({ assetId: chosenAsset.id, warehouseId: to.warehouseId as string, locationId: to.locationId, on: day })
        message.success(`Đã chuyển ${chosenAsset.mgmtCode} đến ${where}`)
        setAssetId(null)
      } else if (material !== null && pick !== null) {
        await transferStock({
          materialId: material.id,
          fromWarehouseId: pick.warehouseId,
          fromLocationId: pick.locationId,
          batchId: pick.batchId,
          toWarehouseId: to.warehouseId as string,
          toLocationId: to.locationId,
          qty: qty as number,
          occurredOn: day,
        })
        message.success(`Đã chuyển ${formatQty(qty)} ${material.unit} ${material.code} đến ${where}`)
        setMaterialId(null)
        clear()
      }
      await reload()
    } catch (e) {
      setFormError((e as Error).message)
    } finally {
      running.current = false
      setSaving(false)
    }
  }

  const ready = writer && m !== null && data !== null
  const showForm = ready && (mode === 'asset' || material !== null)
  return (
    <VtPage title="Chuyển kho">
      <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, maxWidth: phone ? undefined : DESKTOP_WIDTH, minWidth: 0 }}>
        {(loadError ?? masters.error?.message ?? null) !== null && (
          <Alert type="error" showIcon message={loadError ?? masters.error?.message} />
        )}
        {ready && (
          <SectionCard title="Từ">
            <div style={{ display: 'flex', flexDirection: 'column', gap: space.lg }}>
              <Segmented<Mode>
                aria-label="Loại chuyển"
                block
                value={mode}
                onChange={(v) => {
                  setMode(v)
                  setFormError(null)
                }}
                options={[{ value: 'stock', label: 'Vật tư' }, { value: 'asset', label: 'Tài sản' }]}
              />
              {mode === 'stock' ? (
                <>
                  <MaterialSelect
                    materials={movable}
                    value={materialId}
                    onChange={(id) => {
                      setMaterialId(id)
                      clear()
                    }}
                    mode="issue"
                    stock={stockMap}
                  />
                  {material !== null && (
                    <>
                      <div style={{ display: 'flex', gap: space.lg, alignItems: 'center', minWidth: 0 }}>
                        <MaterialImage path={material.imagePath} version={material.updatedAt} size={64} alt={material.name} />
                        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                          <span style={type.bodyStrong}>{`${material.code} · ${material.name}`}</span>
                          <span style={type.body}>{`Tồn xưởng ${formatQty(stockMap.get(material.id) ?? 0)} ${material.unit}`}</span>
                        </div>
                      </div>
                      <StockRowPicker
                        key={material.id}
                        material={material}
                        stock={data.stock}
                        batches={batchMap}
                        warehouses={m.warehouses}
                        locations={m.locations}
                        value={pick}
                        onChange={(p) => {
                          setFormError(null)
                          setPick(p)
                        }}
                        today={today}
                        qty={qty ?? 0}
                      />
                    </>
                  )}
                </>
              ) : (
                <Select<string>
                  aria-label="Tài sản"
                  placeholder="Tài sản"
                  {...searchSelectProps}
                  {...fullOptions}
                  style={{ width: '100%' }}
                  value={assetId}
                  onChange={(id) => {
                    setFormError(null)
                    setAssetId(id)
                  }}
                  options={inStore.map((a) => ({ value: a.id, label: assetLabel(a), title: assetLabel(a) }))}
                />
              )}
            </div>
          </SectionCard>
        )}
        {showForm && (
          <>
            <SectionCard title="Đến">
              <Form layout="vertical" component="div">
                <Form.Item label="Kho / Vị trí">
                  <WarehouseLocationSelect
                    warehouses={m.warehouses}
                    locations={m.locations}
                    activeOnly
                    required
                    ariaLabel="Đến kho"
                    value={to}
                    onChange={(v) => {
                      setFormError(null)
                      setTo(v)
                    }}
                  />
                </Form.Item>
                {mode === 'stock' && material !== null && (
                  <Form.Item label={`Số lượng (${material.unit})`}>
                    <VtQtyInput
                      ariaLabel="Số lượng"
                      value={qty}
                      onChange={(v) => {
                        setFormError(null)
                        setQty(v)
                      }}
                    />
                  </Form.Item>
                )}
                <Form.Item label="Ngày chuyển" style={{ marginBottom: 0 }}>
                  <DatePicker
                    aria-label="Ngày chuyển"
                    format="DD/MM/YYYY"
                    allowClear={false}
                    style={{ width: '100%' }}
                    value={dayjs(day)}
                    disabledDate={(d) => d.format('YYYY-MM-DD') > today}
                    onChange={(d) => d !== null && setDay(d.format('YYYY-MM-DD'))}
                  />
                </Form.Item>
              </Form>
              {formError !== null && <Alert type="error" showIcon message={formError} style={{ marginTop: space.lg }} />}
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
              <Button type="primary" block loading={saving} onClick={() => void submit()}>Ghi nhận chuyển</Button>
            </div>
          </>
        )}
        {m !== null && data !== null && (
          <RecentTransfers movements={data.movements} m={m} canCancel={isAdmin} onCancelled={reload} />
        )}
      </div>
    </VtPage>
  )
}

/** The latest quantity transfers, newest first: from → to, who; the admin cancels one, both halves. */
function RecentTransfers({ movements, m, canCancel, onCancelled }: {
  movements: readonly Movement[]
  m: VtMasters
  canCancel: boolean
  onCancelled: () => Promise<void>
}) {
  const { message } = App.useApp()
  const type = useTypeScale()
  const [cancelling, setCancelling] = useState<Movement | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const outs = movements
    .filter((v) => v.kind === 'transfer_out' && !v.cancelled)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    .slice(0, RECENT_LIMIT)
  const inOf = (v: Movement) => movements.find((x) => x.kind === 'transfer_in' && x.pairId === v.pairId)
  const materialOf = (v: Movement) => m.materials.find((x) => x.id === v.materialId)
  const route = (v: Movement) => {
    const target = inOf(v)
    return `${placeLabel(v.warehouseId, v.locationId, m)} → ${target === undefined ? MISSING : placeLabel(target.warehouseId, target.locationId, m)}`
  }

  const cancel = async (v: Movement) => {
    setBusy(true)
    setError(null)
    try {
      await cancelMovement(v.id)
      message.success(`Đã huỷ chuyển ${materialOf(v)?.code ?? ''}`.trim())
      setCancelling(null)
      await onCancelled()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SectionCard title="Chuyển gần đây">
      {outs.length === 0 ? <EmptyState title="Chưa có lần chuyển nào" /> : (
        <ul
          aria-label="Chuyển gần đây"
          style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: space.md }}
        >
          {outs.map((v) => {
            const mat = materialOf(v)
            return (
              <li key={v.id} style={{ display: 'flex', gap: space.md, alignItems: 'center', minWidth: 0 }}>
                <MaterialImage path={mat?.imagePath ?? null} version={mat?.updatedAt} size={40} alt="" />
                <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: '1 1 auto' }}>
                  <span style={type.bodyStrong}>{`${formatDay(v.occurredOn)} · ${formatQty(-v.qty)} ${mat?.unit ?? ''}`.trim()}</span>
                  <span style={type.body}>{`${mat?.code ?? MISSING} · ${mat?.name ?? MISSING}`}</span>
                  <span style={{ ...type.caption, color: palette.textSecondary }}>{`${route(v)} · ${v.createdByName ?? MISSING}`}</span>
                </div>
                {canCancel && (
                  <IconAction
                    verb="delete"
                    label="Huỷ chuyển"
                    disabled={busy}
                    onClick={() => {
                      setError(null)
                      setCancelling(v)
                    }}
                  />
                )}
              </li>
            )
          })}
        </ul>
      )}
      <ConsequenceModal
        open={cancelling !== null}
        tone="danger"
        title={`Huỷ chuyển ${cancelling === null ? '' : materialOf(cancelling)?.code ?? ''}?`}
        consequences={cancelling === null ? [] : [
          `${formatQty(-cancelling.qty)} ${materialOf(cancelling)?.unit ?? ''} trở về ${placeLabel(cancelling.warehouseId, cancelling.locationId, m)}`,
          'Không huỷ được khi lượng này đã cấp phát hoặc chuyển tiếp',
        ]}
        okText="Huỷ chuyển"
        cancelText="Đóng"
        confirmLoading={busy}
        error={error}
        onCancel={() => !busy && setCancelling(null)}
        onOk={() => cancelling && void cancel(cancelling)}
      />
    </SectionCard>
  )
}
