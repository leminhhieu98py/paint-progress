import { Button, Spin, Tabs } from 'antd'
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { canEditEntry, gtToday } from '../../../domain/goithau/dates'
import { computedPlans, materialPlans, paintControl, thinnerControl } from '../../../domain/goithau/paint'
import { otherMaterials, stockSummary } from '../../../domain/goithau/stock'
import { itemLabel, leafNodes } from '../../../domain/goithau/tree'
import type { DayKey, GtIssue, GtReceipt } from '../../../domain/goithau/types'
import { loadStockSlice } from '../../../lib/goithauApi/stock'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtSlice } from '../package/useGtSlice'
import { useGtPackage } from '../package/usePackageData'
import { useGtCan } from '../useGtCan'
import { IssueForm } from './IssueForm'
import { IssuesList } from './IssuesList'
import { OtherMaterialsTable } from './OtherMaterialsTable'
import { PaintControlTable } from './PaintControlTable'
import { ReceiptForm } from './ReceiptForm'
import { ReceiptsList } from './ReceiptsList'
import { StockSummary } from './StockSummary'
import { ThinnerTable } from './ThinnerTable'

/** The sections, by their `?muc=` (the first is the default). */
const SECTIONS = [
  { key: 'tong-hop', label: 'Tổng hợp' },
  { key: 'son', label: 'Kiểm soát sơn' },
  { key: 'thinner', label: 'Thinner' },
  { key: 'khac', label: 'Vật tư khác' },
  { key: 'nhan', label: 'Sổ nhận' },
  { key: 'xuat', label: 'Sổ xuất' },
] as const
type SectionKey = (typeof SECTIONS)[number]['key']

type FormRequest =
  | { kind: 'receipt'; initial: GtReceipt | null; seq: number }
  | { kind: 'issue'; initial: GtIssue | null; seq: number }

/**
 * Vật tư, a package's tab (GT-STK-1..6, GT-MAT-5): its materials, paint
 * systems, stock, receipts and issues are the tab's own read (R3-LOAD). Six
 * sections, chosen by `?muc=`: Tổng hợp, Kiểm soát sơn, Thinner, Vật tư
 * khác, Sổ nhận, Sổ xuất -- the plans from `materialPlans` only (AC-9), the
 * paint figures at today over the leaves' current areas. A writer (the
 * admin, a contractor of an active package) adds receipts and issues and
 * edits or deletes them inside the window; every other role reads, with no
 * write control at all.
 */
export function StockTab() {
  const { data, nodes, leaves } = useGtPackage()
  const { pkg } = data
  const { isAdmin, can } = useGtCan(pkg)
  const writer = can('stock')
  const split = can('seePlanSplit')
  const phone = useFieldPhone()
  const [today] = useState(gtToday)
  const { data: slice, error, reload } = useGtSlice(loadStockSlice)
  const [params, setParams] = useSearchParams()
  const section: SectionKey = SECTIONS.find((s) => s.key === params.get('muc'))?.key ?? 'tong-hop'
  const [form, setForm] = useState<FormRequest | null>(null)

  const leafList = useMemo(() => leafNodes(nodes).map((n) => ({ id: n.item.id, label: itemLabel(n) })), [nodes])
  const labelOf = useMemo(() => {
    const labels = new Map(leafList.map((l) => [l.id, l.label]))
    return (itemId: string) => labels.get(itemId) ?? itemId
  }, [leafList])
  const figures = useMemo(() => {
    if (slice === null) return null
    const leafArea = new Map([...leaves].map(([id, leaf]) => [id, leaf.areaM2]))
    const doneByStep = new Map([...leaves.values()].flatMap((l) => l.stages.map((sp) => [sp.stage.id, sp.cumulativeAreaM2] as const)))
    const computed = computedPlans({
      systems: slice.systems, materials: slice.materials, leafArea, packageNormPct: pkg.thinnerNormPct,
    })
    const plans = materialPlans(slice.materials, computed, split)
    return {
      plans,
      summary: stockSummary(slice.materials, slice.stock, plans),
      paint: paintControl({
        nodes, steps: data.steps, systems: slice.systems, materials: slice.materials, issues: slice.issues,
        doneByStep, leafArea, warnPct: pkg.warnPct, upTo: today,
      }),
      thinner: thinnerControl({ nodes, systems: slice.systems, materials: slice.materials, issues: slice.issues, pkg, upTo: today }),
      others: otherMaterials(slice.materials, slice.issues, plans, new Set(computed.keys()), today),
    }
  }, [slice, leaves, nodes, data.steps, pkg, split, today])

  if (error !== null) {
    return <SectionCard><EmptyState tone="error" title="Không tải được dữ liệu" description={error} /></SectionCard>
  }
  if (slice === null || figures === null) {
    return <SectionCard><Spin style={{ display: 'block', margin: `${space.xl}px auto` }} /></SectionCard>
  }

  const canEdit = (workDate: DayKey) => writer && canEditEntry({
    isAdmin, today, editWindowDays: pkg.editWindowDays, workDate, pkgStatus: pkg.status,
  })
  const open = (request: Omit<FormRequest, 'seq'>) =>
    setForm((f) => ({ ...request, seq: (f?.seq ?? 0) + 1 }) as FormRequest)
  const saved = () => {
    setForm(null)
    void reload()
  }
  const choose = (key: string) => setParams((p) => {
    const next = new URLSearchParams(p)
    next.set('muc', key)
    return next
  }, { replace: true })

  const full = phone ? { flex: '1 1 0', width: '100%' } : undefined
  const adds = writer && (
    <div style={{ display: 'flex', gap: space.sm, minWidth: 0 }}>
      <Button type="primary" style={full} onClick={() => open({ kind: 'receipt', initial: null })}>Thêm phiếu nhận</Button>
      <Button style={full} onClick={() => open({ kind: 'issue', initial: null })}>Thêm phiếu xuất</Button>
    </div>
  )

  let body
  switch (section) {
    case 'tong-hop':
      body = <StockSummary materials={slice.materials} rows={figures.summary} plans={figures.plans} split={split} />
      break
    case 'son':
      body = <PaintControlTable leaves={figures.paint} labelOf={labelOf} />
      break
    case 'thinner':
      body = <ThinnerTable rows={figures.thinner} materials={slice.materials} labelOf={labelOf} />
      break
    case 'khac':
      body = <OtherMaterialsTable rows={figures.others} materials={slice.materials} />
      break
    case 'nhan':
      body = (
        <ReceiptsList
          receipts={slice.receipts}
          materials={slice.materials}
          stock={slice.stock}
          canEdit={canEdit}
          onEdit={(r) => open({ kind: 'receipt', initial: r })}
          onChanged={() => void reload()}
        />
      )
      break
    case 'xuat':
      body = (
        <IssuesList
          issues={slice.issues}
          materials={slice.materials}
          systems={slice.systems}
          steps={data.steps}
          leaves={leafList}
          canEdit={canEdit}
          onEdit={(i) => open({ kind: 'issue', initial: i })}
          onChanged={() => void reload()}
        />
      )
      break
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, minWidth: 0 }}>
      {phone && adds}
      <Tabs
        activeKey={section}
        onChange={choose}
        items={SECTIONS.map((s) => ({ key: s.key, label: s.label }))}
        tabBarExtraContent={phone ? undefined : adds}
        tabBarStyle={{ marginBottom: 0 }}
      />
      {body}

      {writer && form?.kind === 'receipt' && (
        <ReceiptForm
          key={form.seq}
          open
          initial={form.initial}
          materials={slice.materials}
          stock={slice.stock}
          pkg={pkg}
          onClose={() => setForm(null)}
          onSaved={saved}
        />
      )}
      {writer && form?.kind === 'issue' && (
        <IssueForm
          key={form.seq}
          open
          initial={form.initial}
          materials={slice.materials}
          systems={slice.systems}
          steps={data.steps}
          nodes={nodes}
          stock={slice.stock}
          pkg={pkg}
          onClose={() => setForm(null)}
          onSaved={saved}
        />
      )}
    </div>
  )
}
