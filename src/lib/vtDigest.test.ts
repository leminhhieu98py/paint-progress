/*
  Unit tests for the vt-digest Edge Function's pure parts
  (supabase/functions/vt-digest/digest.ts, spec 2026-12-05-vattu §15 MAIL-1,
  contract §3.4). They live under src/ because the unit configuration scans
  src only; the file under test imports nothing but the shared alert rules,
  so Node runs it as Deno does.
*/
import { describe, expect, it } from 'vitest'
import { computeVtAlerts, type VtAlert } from '../../supabase/functions/_shared/vtAlerts.ts'
import { buildDigest, toAlertInput, vnToday, type DigestInput, type DigestRows } from '../../supabase/functions/vt-digest/digest.ts'

const TODAY = '2026-12-05'

const alert = (over: Partial<VtAlert> & Pick<VtAlert, 'kind' | 'code' | 'severity'>): VtAlert => ({
  projectId: null, materialId: null, lineId: null, batchId: null, warehouseId: null, days: null, value: null, ...over,
})

const expired = alert({ kind: 'batch_expired', code: 'ALR-4', severity: 'red', materialId: 'm1', batchId: 'b1', warehouseId: 'w1', days: 3 })
const expiring = alert({ kind: 'batch_expiring', code: 'ALR-10', severity: 'orange', materialId: 'm2', batchId: 'b2', warehouseId: 'w2', days: 0 })

const base: DigestInput = {
  today: TODAY,
  alerts: [],
  materials: [
    { id: 'm1', code: 'SON-01', name: 'Sơn lót <epoxy> & co' },
    { id: 'm2', code: 'SON-02', name: 'Sơn phủ' },
    { id: 'm3', code: 'BH-01', name: 'Găng tay' },
  ],
  batches: [
    { id: 'b1', batchNo: 'L-2025-11', expiryDate: '2026-12-02' },
    { id: 'b2', batchNo: 'L-2026-01', expiryDate: '2026-12-05' },
  ],
  warehouses: [{ id: 'w1', name: 'Kho CAM 1' }, { id: 'w2', name: 'KXDVTH' }],
  batchStock: [
    { batchId: 'b1', warehouseId: 'w1', qty: 1540.5 },
    { batchId: 'b2', warehouseId: 'w2', qty: 12 },
  ],
  appUrl: null,
}

/** The text of one table row, cells joined by "|". */
function rows(html: string, tableId: string): string[] {
  const table = html.match(new RegExp(`<table[^>]*id="${tableId}"[^>]*>([\\s\\S]*?)</table>`))
  if (!table) return []
  return [...table[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)]
    .map((m) => [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => c[1]).join('|'))
}

describe('buildDigest (MAIL-1)', () => {
  it('titles the email "Cảnh báo vật tư DD/MM/YYYY" with the Vietnam day', () => {
    const d = buildDigest({ ...base, alerts: [expired] })
    expect(d.subject).toBe('Cảnh báo vật tư 05/12/2026')
    expect(d.html).toContain('<h2')
    expect(d.html).toContain('Cảnh báo vật tư 05/12/2026')
  })

  it('lists expired batches: code, name, batch, HSD, days, stock, warehouse, names escaped', () => {
    const d = buildDigest({ ...base, alerts: [expired] })
    expect(d.hasContent).toBe(true)
    expect(rows(d.html, 'vt-expired')).toEqual([
      'Mã vật tư|Tên vật tư|Batch|HSD|Số ngày|Tồn|Kho',
      'SON-01|Sơn lót &lt;epoxy&gt; &amp; co|L-2025-11|02/12/2026|quá hạn 3 ngày|1.540,5|Kho CAM 1',
    ])
    expect(d.html).toContain('Batch hết hạn (1)')
    expect(d.html).not.toContain('id="vt-expiring"')
  })

  it('lists expiring batches, soonest first, then by code', () => {
    const later = alert({ ...expiring, materialId: 'm1', batchId: 'b3', warehouseId: 'w1', days: 40 })
    const d = buildDigest({
      ...base,
      alerts: [later, expiring],
      batches: [...base.batches, { id: 'b3', batchNo: 'L-2026-02', expiryDate: '2027-01-14' }],
      batchStock: [...base.batchStock, { batchId: 'b3', warehouseId: 'w1', qty: 7 }],
    })
    expect(rows(d.html, 'vt-expiring')).toEqual([
      'Mã vật tư|Tên vật tư|Batch|HSD|Số ngày|Tồn|Kho',
      'SON-02|Sơn phủ|L-2026-01|05/12/2026|còn 0 ngày|12|KXDVTH',
      'SON-01|Sơn lót &lt;epoxy&gt; &amp; co|L-2026-02|14/01/2027|còn 40 ngày|7|Kho CAM 1',
    ])
    expect(d.html).toContain('Batch sắp hết hạn (2)')
  })

  it('shows "-" for a batch, material or warehouse it cannot name', () => {
    const lost = alert({ ...expired, materialId: 'mx', batchId: 'bx', warehouseId: 'wx' })
    expect(rows(buildDigest({ ...base, alerts: [lost] }).html, 'vt-expired')[1]).toBe('-|-|-|-|quá hạn 3 ngày|-|-')
  })

  it('counts the other alert kinds by alerts and distinct materials, in ALR order, zero kinds left out', () => {
    const late = (lineId: string, materialId: string) =>
      alert({ kind: 'late_delivery', code: 'ALR-1', severity: 'red', projectId: 'p1', materialId, lineId, days: 2 })
    const below = alert({ kind: 'below_threshold', code: 'ALR-11', severity: 'yellow', materialId: 'm3', value: 0 })
    const d = buildDigest({ ...base, alerts: [below, late('l1', 'm1'), late('l2', 'm1'), late('l3', 'm2'), expired] })
    expect(rows(d.html, 'vt-counts')).toEqual([
      'Cảnh báo|Số cảnh báo|Số mã vật tư',
      'Quá hạn giao hàng|3|2',
      'Tồn kho dưới ngưỡng|1|1',
    ])
  })

  it('has no content when there is no alert, and says so', () => {
    const d = buildDigest(base)
    expect(d.hasContent).toBe(false)
    expect(d.subject).toBe('Cảnh báo vật tư 05/12/2026')
    expect(d.html).toContain('Không có cảnh báo')
    expect(d.html).not.toContain('<table')
  })

  it('links to /vat-tu only when an app URL is set', () => {
    expect(buildDigest({ ...base, alerts: [expired] }).html).not.toContain('<a ')
    const d = buildDigest({ ...base, alerts: [expired], appUrl: 'https://pp.example.vn/' })
    expect(d.html).toContain('<a href="https://pp.example.vn/vat-tu"')
    expect(d.html).toContain('Mở Vật tư')
  })
})

describe('vnToday', () => {
  it('turns over at 17:00 UTC (00:00 in Vietnam)', () => {
    expect(vnToday(new Date('2026-12-04T16:59:59Z'))).toBe('2026-12-04')
    expect(vnToday(new Date('2026-12-04T17:00:00Z'))).toBe('2026-12-05')
  })
})

describe('toAlertInput', () => {
  const rowsIn: DigestRows = {
    today: TODAY,
    settings: { batch_warn_days: 10, shortage_warn_days: 30, ycxk_warn_days: 20 },
    projects: [{ id: 'p1', active: true, end_date: '2026-12-20' }],
    materials: [
      { id: 'm1', active: true, warn_threshold: null },
      { id: 'm2', active: true, warn_threshold: '5' },
    ],
    figures: [{ project_id: 'p1', material_id: 'm1', budget: '10', requested: 4, delivered: '2.5', issued: 1 }],
    requests: [{ id: 'r1', project_id: 'p1' }],
    lines: [{ id: 'l1', request_id: 'r1', material_id: 'm1', qty: '4', need_by: '2026-12-01', closed: false, cancelled: false, ycxk_no: null }],
    progress: [{ line_id: 'l1', delivered: '2.5' }],
    stock: [
      { material_id: 'm1', warehouse_id: 'w1', batch_id: 'b1', qty: '3' },
      { material_id: 'm1', warehouse_id: 'w1', batch_id: 'b1', qty: 2 },
      { material_id: 'm1', warehouse_id: 'w2', batch_id: 'b1', qty: -1 },
      { material_id: 'm2', warehouse_id: 'w1', batch_id: null, qty: 4 },
    ],
    batches: [{ id: 'b1', expiry_date: '2026-12-10' }],
    assets: [
      { material_id: 'm2', active: true, status: 'in_stock' },
      { material_id: 'm2', active: true, status: 'issued' },
      { material_id: 'm2', active: false, status: 'in_stock' },
      { material_id: null, active: true, status: 'in_stock' },
    ],
  }

  it('maps the rows the function reads to the shared alert input', () => {
    const input = toAlertInput(rowsIn)
    expect(input.settings).toEqual({ batchWarnDays: 10, shortageWarnDays: 30, ycxkWarnDays: 20 })
    expect(input.projects).toEqual([{ id: 'p1', active: true, endDate: '2026-12-20' }])
    expect(input.materials).toEqual([
      { id: 'm1', active: true, warnThreshold: null },
      { id: 'm2', active: true, warnThreshold: 5 },
    ])
    expect(input.figures).toEqual([{ projectId: 'p1', materialId: 'm1', budget: 10, requested: 4, delivered: 2.5, issued: 1 }])
    expect(input.lines).toEqual([{
      id: 'l1', projectId: 'p1', materialId: 'm1', qty: 4, delivered: 2.5, needBy: '2026-12-01',
      closed: false, cancelled: false, ycxkNo: null,
    }])
  })

  it('sums positive batch rows per batch and warehouse, and counts in-stock assets in material stock', () => {
    const input = toAlertInput(rowsIn)
    expect(input.batchStock).toEqual([{ batchId: 'b1', materialId: 'm1', warehouseId: 'w1', expiryDate: '2026-12-10', qty: 5 }])
    expect(input.materialStock).toEqual([
      { materialId: 'm1', qty: 4 },
      { materialId: 'm2', qty: 5 },
    ])
  })

  it('falls back to the table defaults when the settings row is not there', () => {
    expect(toAlertInput({ ...rowsIn, settings: null }).settings).toEqual({ batchWarnDays: 100, shortageWarnDays: 30, ycxkWarnDays: 30 })
  })

  it('feeds computeVtAlerts end to end: late line, expiring batch, below threshold', () => {
    const kinds = computeVtAlerts(toAlertInput(rowsIn)).map((a) => a.kind)
    expect(kinds).toContain('late_delivery')
    expect(kinds).toContain('batch_expiring')
    expect(kinds).toContain('below_threshold')
  })
})
