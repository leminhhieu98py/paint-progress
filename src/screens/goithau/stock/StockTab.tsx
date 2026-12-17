import { Button, Spin, Tabs } from 'antd'
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { canEditEntry, gtToday } from '../../../domain/goithau/dates'
import { paintControl, thinnerControl } from '../../../domain/goithau/paint'
import { itemLabel, leafNodes } from '../../../domain/goithau/tree'
import type { DayKey, GtIssue, GtReceipt } from '../../../domain/goithau/types'
import { loadStockSlice } from '../../../lib/goithauApi/stock'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { useGtSlice } from '../package/useGtSlice'
import { useGtPackage } from '../package/usePackageData'
import { useGtCan } from '../useGtCan'
import { IssueForm } from './IssueForm'
import { IssueSlipModal } from './IssueSlipModal'
import { IssuesList } from './IssuesList'
import { MaterialTable } from './MaterialTable'
import { materialRowsOf } from './materialRows'
import { PaintControlTable } from './PaintControlTable'
import { ReceiptForm } from './ReceiptForm'
import { ReceiptSlipModal } from './ReceiptSlipModal'
import { ReceiptsList } from './ReceiptsList'
import { ThinnerTable } from './ThinnerTable'
import { ALL } from './stockCells'

/** The sections, by their `?muc=` (the first is the default; any other value, 4.1.0's included, opens it). */
const SECTIONS = [
  { key: 'tong-hop', label: 'Tổng hợp' },
  { key: 'son', label: 'Kiểm soát sơn' },
  { key: 'nhan', label: 'Sổ nhận' },
  { key: 'xuat', label: 'Sổ xuất' },
] as const
type SectionKey = (typeof SECTIONS)[number]['key']

/** A new slip (R8-VT-4), or one stored line edited on its own. */
type Request =
  | { kind: 'receiptSlip' }
  | { kind: 'issueSlip' }
  | { kind: 'receipt'; initial: GtReceipt }
  | { kind: 'issue'; initial: GtIssue }
type FormRequest = Request & { seq: number }

/**
 * Vật tư, a package's tab (GT-STK-1..6, GT-MAT-5, R8-VT): its materials, paint
 * systems, stock, receipts and issues are the tab's own read (R3-LOAD). Four
 * sections, chosen by `?muc=`: Tổng hợp («Bảng vật tư»), Kiểm soát sơn (with
 * «Thinner» right below), Sổ nhận, Sổ xuất -- the plans from `materialPlans`
 * only (AC-9), the paint figures at today over the leaves' current areas. A
 * writer (the admin, a contractor or GS of an active package) adds
 * multi-line slips and edits or deletes their lines inside the window;
 * every other role reads, with no write control at all.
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
  // Kiểm soát sơn's «Hạng mục» filter, read by its table and by «Thinner» below it.
  const [paintItem, setPaintItem] = useState<string>(ALL)

  const leafList = useMemo(() => leafNodes(nodes).map((n) => ({ id: n.item.id, label: itemLabel(n) })), [nodes])
  const labelOf = useMemo(() => {
    const labels = new Map(leafList.map((l) => [l.id, l.label]))
    return (itemId: string) => labels.get(itemId) ?? itemId
  }, [leafList])
  const figures = useMemo(() => {
    if (slice === null) return null
    const leafArea = new Map([...leaves].map(([id, leaf]) => [id, leaf.areaM2]))
    const doneByStep = new Map([...leaves.values()].flatMap((l) => l.stages.map((sp) => [sp.stage.id, sp.cumulativeAreaM2] as const)))
    return {
      materials: materialRowsOf({
        materials: slice.materials, systems: slice.systems, stock: slice.stock, leafArea,
        packageNormPct: pkg.thinnerNormPct, isAdmin: split,
      }),
      paint: paintControl({
        nodes, steps: data.steps, systems: slice.systems, materials: slice.materials, issues: slice.issues,
        doneByStep, leafArea, warnPct: pkg.warnPct, upTo: today,
      }),
      thinner: thinnerControl({ nodes, systems: slice.systems, materials: slice.materials, issues: slice.issues, pkg, upTo: today }),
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
  const open = (request: Request) =>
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
      <Button type="primary" style={full} onClick={() => open({ kind: 'receiptSlip' })}>Thêm phiếu nhận</Button>
      <Button style={full} onClick={() => open({ kind: 'issueSlip' })}>Thêm phiếu xuất</Button>
    </div>
  )

  let body
  switch (section) {
    case 'tong-hop':
      body = <MaterialTable rows={figures.materials} isAdmin={split} />
      break
    case 'son':
      body = (
        <>
          <PaintControlTable leaves={figures.paint} labelOf={labelOf} itemId={paintItem} onItemChange={setPaintItem} />
          <ThinnerTable rows={figures.thinner} materials={slice.materials} labelOf={labelOf} itemId={paintItem} />
        </>
      )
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

      {writer && form?.kind === 'receiptSlip' && (
        <ReceiptSlipModal
          key={form.seq}
          materials={slice.materials}
          pkg={pkg}
          onClose={() => setForm(null)}
          onSaved={saved}
        />
      )}
      {writer && form?.kind === 'issueSlip' && (
        <IssueSlipModal
          key={form.seq}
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
