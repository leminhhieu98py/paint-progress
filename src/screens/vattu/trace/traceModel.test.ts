import { describe, expect, it } from 'vitest'
import { DA001, DA002, DA003, DATA, HIS01, MASTERS, MM01, TODAY, VT001 } from './traceFixtures'
import { assetTrace, batchTrace, buildTraceIndex, materialTrace, projectTrace } from './traceModel'

const ix = buildTraceIndex(DATA, MASTERS, TODAY)

describe('materialTrace (TRC-1): the seven blocks of a code', () => {
  const t = materialTrace(ix, VT001.id)

  it('1 Danh mục: the catalogue row', () => {
    expect(t.material).toMatchObject({
      code: 'VT001', name: 'Sơn lót epoxy', spec: 'Thùng 20 L', unit: 'Lít', imagePath: 'materials/m:VT001.jpg',
      warnThreshold: 250, unitPrice: 125000, grp: 'VTTH_SON', batchTracked: true,
    })
  })

  it('2 Dự trù: per project and the total, removed lines left out', () => {
    expect(t.budget.rows.map((r) => [r.project?.code, r.qty])).toEqual([['DA001', 500], ['DA002', 300], ['DA003', 200]])
    expect(t.budget.total).toBe(1000)
    expect(materialTrace(ix, MM01.id).budget.rows.map((r) => r.project?.code)).toEqual(['DA001', 'DA002'])
  })

  it('3 Đề xuất: total, % of budget and every phiếu newest first, cancelled lines left out', () => {
    expect(t.requests.total).toBe(500)
    expect(t.requests.pctOfBudget).toBe(0.5)
    expect(t.requests.rows.map((r) => [
      r.request.number, r.request.requestDate, r.line.needBy, r.line.qty, r.status, r.delivered, r.lateDays,
      r.request.approverName,
    ])).toEqual([
      ['0101-2026-YCDX-DA002', '2026-11-01', '2026-11-20', 200, 'Đã nhập kho một phần', 50, 15, 'Lê Duyệt'],
      ['0100-2026-YCDX-DA001', '2026-10-01', '2026-10-20', 300, 'Đã nhập kho', 300, null, 'Trần Duyệt'],
    ])
    expect(materialTrace(ix, MM01.id).requests.rows).toHaveLength(1)
  })

  it('4 Giao hàng: each live delivery with đủ/thiếu, lateness, Kho nhận and put-away places', () => {
    expect(t.deliveries.total).toBe(350)
    expect(t.deliveries.rows.map((r) => [
      r.delivery.deliveredOn, r.delivery.qty, r.short, r.lateDays, r.warehouse,
      r.putAway.map((p) => `${p.place}${p.batchNo === null ? '' : ` · ${p.batchNo}`}: ${p.qty}`),
    ])).toEqual([
      ['2026-11-25', 50, 150, 5, 'Kho B', ['Kho B · LOT-A: 50']],
      ['2026-10-25', 100, 0, 5, 'Kho A', ['Kho A / Kệ 2 · LOT-B: 100']],
      ['2026-10-18', 200, 100, null, 'Kho A', ['Kho A / Kệ 1 · LOT-A: 200']],
    ])
  })

  it('4 Giao hàng: registered assets count where they were put away', () => {
    const rows = materialTrace(ix, MM01.id).deliveries.rows
    expect(rows.map((r) => r.putAway.map((p) => `${p.place}: ${p.qty}`))).toEqual([['Kho A / Kệ 1: 4']])
  })

  it('5 Cấp phát: date, project, qty, people, usage location, batch, cancelled issues left out', () => {
    expect(t.issues.total).toBe(170)
    expect(t.issues.rows.map((r) => [
      r.issue.issuedOn, r.project?.code, r.line.qty, r.requester, r.issuer, r.receiver, r.usageLocation,
      r.batch?.batchNo ?? null, r.place,
    ])).toEqual([
      ['2026-11-15', 'DA003', 20, 'Võ Đề Nghị', 'Thủ Kho', 'Đỗ Nhận', 'Block B1', 'LOT-A', 'Kho B'],
      ['2026-11-10', 'DA002', 30, 'Võ Đề Nghị', 'Thủ Kho', 'Đỗ Nhận', 'Hầm 2', 'LOT-B', 'Kho A / Kệ 2'],
      ['2026-11-02', 'DA001', 120, 'Nguyễn Đề Nghị', 'Thủ Kho', 'Phạm Nhận', 'Block B1', 'LOT-A', 'Kho A / Kệ 1'],
    ])
    const assets = materialTrace(ix, MM01.id).issues.rows.map((r) => r.asset?.mgmtCode)
    expect(assets).toEqual(['MM-0001', 'MM-0002', 'MM-0003', 'MM-0004'])
  })

  it('6 Hoàn trả: date, asset, returner, condition, warehouse; split Tốt / Chờ sửa / Thanh lý', () => {
    expect(t.returns.rows).toEqual([])
    const r = materialTrace(ix, MM01.id).returns
    expect(r.rows.map((x) => [x.ret.returnedOn, x.asset?.mgmtCode, x.returner, x.ret.condition, x.bucket, x.place])).toEqual([
      ['2026-11-22', 'MM-0004', 'Phạm Nhận', 'disposed', 'disposed', null],
      ['2026-11-21', 'MM-0003', 'Phạm Nhận', 'damaged', 'repair', 'Kho B'],
      ['2026-11-20', 'MM-0002', 'Phạm Nhận', 'good', 'good', 'Kho A / Kệ 2'],
    ])
    expect([r.total, r.good, r.repair, r.disposed]).toEqual([3, 1, 1, 1])
  })

  it('7 Tồn hiện tại: per warehouse, location and batch, chờ giao, đã cấp phát, đã hoàn trả', () => {
    expect(t.stock.rows.map((r) => [r.place, r.batch?.batchNo ?? null, r.batch?.expiryDate ?? null, r.qty])).toEqual([
      ['Kho A / Kệ 1', 'LOT-A', '2027-09-01', 80],
      ['Kho A / Kệ 2', 'LOT-B', '2026-12-20', 70],
      ['Kho B', 'LOT-A', '2027-09-01', 30],
    ])
    expect([t.stock.physical, t.stock.pending, t.stock.issued, t.stock.returned]).toEqual([180, 150, 170, 0])
    expect(t.stock.assets).toBeNull()
  })

  it('7 Tồn hiện tại of an asset code: in-stock assets by place, assets by status', () => {
    const s = materialTrace(ix, MM01.id).stock
    expect(s.rows.map((r) => [r.place, r.qty, r.assets])).toEqual([['Kho A / Kệ 2', 1, true]])
    expect(s.assets).toEqual({ in_stock: 1, issued: 1, repair: 1, disposed: 1 })
    expect(s.assetRows.map((a) => [a.asset.mgmtCode, a.asset.status, a.place, a.holder])).toEqual([
      ['MM-0001', 'issued', null, 'Phạm Nhận'],
      ['MM-0002', 'in_stock', 'Kho A / Kệ 2', null],
      ['MM-0003', 'repair', 'Kho B', null],
      ['MM-0004', 'disposed', null, null],
    ])
    expect([s.physical, s.pending, s.issued, s.returned]).toEqual([1, 0, 4, 3])
  })

  it('the alerts touching the code, and only those', () => {
    expect(t.alerts.map((a) => [a.alert.kind, a.project?.code ?? null, a.batch?.batchNo ?? null, a.alert.days])).toEqual([
      ['late_delivery', 'DA002', null, 15],
      ['over_request', 'DA003', null, null],
      ['over_received', 'DA003', null, null],
      ['project_end_short', 'DA002', null, 15],
      ['no_ycxk', 'DA002', null, 15],
      ['batch_expiring', null, 'LOT-B', 15],
      ['below_threshold', null, null, null],
    ])
    expect(t.alerts.every((a) => a.alert.materialId === VT001.id)).toBe(true)
  })
})

/**
 * AC-8: the questions of the request's §16 ("Kết quả mong muốn"), each
 * answered from the trace of the seeded codes.
 */
describe('AC-8: every question of request §16 is answered by the trace', () => {
  const vt = materialTrace(ix, VT001.id)
  const mm = materialTrace(ix, MM01.id)

  it('Một mã vật tư hiện đang có bao nhiêu?', () => {
    expect(vt.stock.physical).toBe(180)
  })

  it('Đã dự trù bao nhiêu? Theo từng dự án bao nhiêu?', () => {
    expect(vt.budget.total).toBe(1000)
    expect(Object.fromEntries(vt.budget.rows.map((r) => [r.project?.code, r.qty]))).toEqual({ DA001: 500, DA002: 300, DA003: 200 })
  })

  it('Đã đề xuất mua bao nhiêu và chiếm bao nhiêu % Budget?', () => {
    expect([vt.requests.total, vt.requests.pctOfBudget]).toEqual([500, 0.5])
  })

  it('Đã đề xuất ở những phiếu nào?', () => {
    expect(vt.requests.rows.map((r) => r.request.number)).toEqual(['0101-2026-YCDX-DA002', '0100-2026-YCDX-DA001'])
  })

  it('Ngày đề xuất và ngày cần hàng là ngày nào?', () => {
    expect(vt.requests.rows.map((r) => [r.request.requestDate, r.line.needBy])).toEqual([
      ['2026-11-01', '2026-11-20'], ['2026-10-01', '2026-10-20'],
    ])
  })

  it('Đã giao bao nhiêu, giao ngày nào, có giao trễ không?', () => {
    expect(vt.deliveries.total).toBe(350)
    expect(vt.deliveries.rows.map((r) => [r.delivery.deliveredOn, r.lateDays])).toEqual([
      ['2026-11-25', 5], ['2026-10-25', 5], ['2026-10-18', null],
    ])
  })

  it('Vật tư đang nằm ở kho nào, vị trí nào?', () => {
    expect(vt.stock.rows.map((r) => r.place)).toEqual(['Kho A / Kệ 1', 'Kho A / Kệ 2', 'Kho B'])
    expect(mm.stock.assetRows.find((a) => a.asset.status === 'in_stock')?.place).toBe('Kho A / Kệ 2')
  })

  it('Đã cấp cho dự án nào, ngày nào, số lượng bao nhiêu?', () => {
    expect(vt.issues.rows.map((r) => [r.project?.code, r.issue.issuedOn, r.line.qty])).toEqual([
      ['DA003', '2026-11-15', 20], ['DA002', '2026-11-10', 30], ['DA001', '2026-11-02', 120],
    ])
  })

  it('Ai đề nghị, ai duyệt, ai cấp, ai nhận?', () => {
    expect(vt.requests.rows.map((r) => r.request.approverName)).toEqual(['Lê Duyệt', 'Trần Duyệt'])
    const first = vt.issues.rows.at(-1)
    expect([first?.requester, first?.issuer, first?.receiver]).toEqual(['Nguyễn Đề Nghị', 'Thủ Kho', 'Phạm Nhận'])
  })

  it('Đã hoàn trả chưa, ngày nào, tình trạng thế nào?', () => {
    expect(mm.returns.rows.map((r) => [r.asset?.mgmtCode, r.ret.returnedOn, r.bucket])).toEqual([
      ['MM-0004', '2026-11-22', 'disposed'], ['MM-0003', '2026-11-21', 'repair'], ['MM-0002', '2026-11-20', 'good'],
    ])
  })

  it('Tồn kho hiện tại còn bao nhiêu?', () => {
    expect(vt.stock.rows.reduce((s, r) => s + r.qty, 0)).toBe(vt.stock.physical)
    expect(mm.stock.physical).toBe(1)
  })

  it('Vật tư nào sắp hết hoặc đã vượt ngưỡng?', () => {
    expect(vt.alerts.map((a) => a.alert.kind)).toContain('below_threshold')
    expect(mm.alerts.map((a) => a.alert.kind)).toContain('below_threshold')
    expect(vt.alerts.find((a) => a.alert.kind === 'batch_expiring')?.batch?.batchNo).toBe('LOT-B')
  })

  it('Dự án nào đang vượt Budget hoặc vượt số lượng dự kiến?', () => {
    const over = vt.alerts.filter((a) => a.alert.kind === 'over_request' || a.alert.kind === 'over_received')
    expect(over.map((a) => a.project?.code)).toEqual(['DA003', 'DA003'])
    expect(projectTrace(ix, DA003.id).alerts.map((a) => a.alert.kind)).toEqual(['over_request', 'over_received'])
  })

  it('Xu hướng sử dụng vật tư của toàn xưởng và từng dự án như thế nào?', () => {
    // The dated issues per project are the trend's points; Phân tích charts them.
    const byProject = new Map<string, Array<[string, number]>>()
    for (const r of [...vt.issues.rows].reverse()) {
      const k = r.project?.code ?? ''
      byProject.set(k, [...(byProject.get(k) ?? []), [r.issue.issuedOn, r.line.qty]])
    }
    expect(Object.fromEntries(byProject)).toEqual({
      DA001: [['2026-11-02', 120]], DA002: [['2026-11-10', 30]], DA003: [['2026-11-15', 20]],
    })
  })
})

describe('history and edits (M-1)', () => {
  const h = materialTrace(ix, HIS01.id)

  it('shows imported history like live rows: the closed phiếu, its delivery, an issue without a stock row', () => {
    expect(h.requests.rows.map((r) => [r.request.number, r.line.historical, r.status, r.lateDays])).toEqual([
      ['0050-2025-YCDX-DA001', true, 'Đã nhận đủ', null],
    ])
    expect(h.deliveries.rows.map((r) => [r.delivery.deliveredOn, r.delivery.historical, r.warehouse, r.short, r.lateDays, r.putAway])).toEqual([
      ['2025-06-10', true, 'Kho A', 0, null, []],
    ])
    const hist = h.issues.rows.find((r) => r.issue.historical)
    expect([hist?.line.qty, hist?.place, hist?.issuer, hist?.usageLocation]).toEqual([8, null, null, null])
  })

  it('shows an edited issue by its replacement line only', () => {
    expect(h.issues.rows.map((r) => [r.issue.id, r.line.id, r.line.qty])).toEqual([['i:e', 'il:e1', 5], ['i:h', 'il:h', 8]])
    expect(h.issues.total).toBe(13)
    expect(batchTrace(ix, 'b:H').issues.map((r) => r.line.id)).toEqual(['il:e1'])
  })

  it('raises ALR-5 Vượt dự trù and ALR-6 Toàn xưởng vượt dự kiến', () => {
    expect(h.alerts.map((a) => [a.alert.kind, a.project?.code ?? null, a.alert.value])).toEqual([
      ['over_request', 'DA001', 1],
      ['over_received', 'DA001', 1],
      ['over_budget', 'DA001', 3],
      ['workshop_over', null, 3],
    ])
  })
})

describe('projectTrace (TRC-2)', () => {
  it('one VT-CALC row per material and the lists of the project only', () => {
    const t = projectTrace(ix, DA002.id)
    expect(t.rows.map((r) => [r.material?.code, r.calc.budget, r.calc.requested, r.calc.pctRequested, r.calc.delivered,
      r.calc.undelivered, r.calc.issued, r.calc.returned, r.calc.projectStock, r.calc.needToBuy])).toEqual([
      ['MM01', 2, 0, 0, 0, 0, 0, 0, 0, 2],
      ['VT001', 300, 200, 200 / 300, 50, 150, 30, 0, 170, 100],
    ])
    expect(t.requests.rows.map((r) => r.request.number)).toEqual(['0101-2026-YCDX-DA002'])
    expect(t.deliveries.rows.map((r) => r.delivery.id)).toEqual(['d:3'])
    expect(t.issues.rows.map((r) => r.issue.id)).toEqual(['i:2'])
    expect(t.returns.rows).toEqual([])
    expect(t.alerts.every((a) => a.alert.projectId === DA002.id)).toBe(true)
    expect(projectTrace(ix, DA001.id).returns.rows.map((r) => r.asset?.mgmtCode)).toEqual(['MM-0004', 'MM-0003', 'MM-0002'])
  })
})

describe('batchTrace (TRC-3)', () => {
  it('put-away rows, stock now, issue lines with project and receiver', () => {
    const t = batchTrace(ix, 'b:A')
    expect(t.material?.code).toBe('VT001')
    expect(t.daysLeft).toBe(270)
    expect(t.ledger.map((r) => [r.movement.occurredOn, r.movement.kind, r.place, r.movement.qty, r.project?.code ?? null, r.requestNumber])).toEqual([
      ['2026-11-26', 'putaway', 'Kho B', 50, 'DA002', '0101-2026-YCDX-DA002'],
      ['2026-11-15', 'issue', 'Kho B', -20, 'DA003', null],
      ['2026-11-02', 'issue', 'Kho A / Kệ 1', -120, 'DA001', null],
      ['2026-10-18', 'putaway', 'Kho A / Kệ 1', 200, 'DA001', '0100-2026-YCDX-DA001'],
    ])
    expect(t.stock.map((r) => [r.place, r.qty])).toEqual([['Kho A / Kệ 1', 80], ['Kho B', 30]])
    expect(t.total).toBe(110)
    expect(t.issues.map((r) => [r.issue.issuedOn, r.project?.code, r.line.qty, r.receiver])).toEqual([
      ['2026-11-15', 'DA003', 20, 'Đỗ Nhận'], ['2026-11-02', 'DA001', 120, 'Phạm Nhận'],
    ])
  })
})

describe('assetTrace (TRC-4)', () => {
  it('every event newest first; within one transaction the replacing event above its cancel', () => {
    const t = assetTrace(ix, 'a:2')
    expect([t.asset.mgmtCode, t.material?.code, t.place]).toEqual(['MM-0002', 'MM01', 'Kho A / Kệ 2'])
    expect(t.events.map((e) => [e.event.kind, e.event.eventOn, e.place, e.condition])).toEqual([
      ['return', '2026-11-20', 'Kho A / Kệ 2', 'good'],
      ['issue', '2026-10-20', null, null],
      ['issue_cancel', '2026-10-19', null, null],
      ['issue', '2026-10-19', null, null],
      ['register', '2026-10-14', 'Kho A / Kệ 1', null],
    ])
    expect(t.events[0].project?.code).toBe(DA001.code)
  })
})
