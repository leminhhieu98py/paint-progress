import { describe, expect, it } from 'vitest'
import type { Asset, Material } from '../../../domain/vattu/types'
import {
  assetChoices, assetsReturned, assetWarehouses, cardWarnings, draftError, draftFromIssue, emptyDraft, expiredCards, lineSpans, newLine,
  releaseIssue, spanLabel, stockForLine, toIssueInput, type FormCtx, type IssueDraft, type LineDraft,
} from './issueForm'
import {
  asset, batch, budgetLine, figures, issue, issueLine, material, person, ref, stockRow,
} from './issueFixtures'

const TODAY = '2026-12-05'
const SON = material('SON01', 'Lít', 'VTTH_SON', { batchTracked: true, warnThreshold: 5 })
const BULONG = material('BL01', 'Cái')
const KHOAN = material('KHOAN', 'Cái', 'CCDC')
const MATERIALS = new Map<string, Material>([SON, BULONG, KHOAN].map((m) => [m.id, m]))
const A1 = asset('KH-01', KHOAN.id, { warehouseId: 'w:A' })
const A2 = asset('KH-02', KHOAN.id, { warehouseId: 'w:A', locationId: 'l:K1' })
const A3 = asset('KH-03', KHOAN.id, { warehouseId: 'w:B' })
const LOOSE = asset('MQL-9', null, { warehouseId: 'w:B' })
const ASSETS: Asset[] = [A1, A2, A3, LOOSE]
const ctx = (historical = false): FormCtx => ({
  materials: MATERIALS, assets: new Map(ASSETS.map((a) => [a.id, a])), historical,
})
const LINKED = person('account', 'u1', 'Thủ Kho')
const BINH = person('employee', 'e2', 'Bình')

const line = (over: Partial<LineDraft>): LineDraft => ({ ...newLine(), ...over })
const draft = (lines: LineDraft[], over: Partial<IssueDraft> = {}): IssueDraft => ({
  ...emptyDraft(TODAY, ref(LINKED)), projectId: 'p:LDV', receiver: ref(BINH), lines, ...over,
})

describe('lineSpans', () => {
  it('numbers the payload lines a card writes: one per asset (Dòng 2–4)', () => {
    const lines = [
      line({ materialId: BULONG.id }),
      line({ materialId: KHOAN.id, assetIds: [A1.id, A2.id, A3.id] }),
      line({ kind: 'asset', assetIds: [] }),
      line({ materialId: SON.id }),
    ]
    expect(lineSpans(lines, ctx()).map(spanLabel)).toEqual(['Dòng 1', 'Dòng 2–4', 'Dòng 5', 'Dòng 6'])
  })

  it('counts a CCDC line of a historical issue as one quantity line', () => {
    const lines = [line({ materialId: KHOAN.id, qty: 3 }), line({ materialId: BULONG.id })]
    expect(lineSpans(lines, ctx(true)).map(spanLabel)).toEqual(['Dòng 1', 'Dòng 2'])
  })
})

describe('draftError', () => {
  const ok = draft([line({ materialId: BULONG.id, qty: 2, pick: { warehouseId: 'w:A', locationId: null, batchId: null } })])

  it('accepts a complete draft', () => {
    expect(draftError(ok, ctx(), TODAY)).toBeNull()
  })

  it.each<[Partial<IssueDraft>, string]>([
    [{ projectId: null }, 'Cần chọn dự án'],
    [{ issuedOn: null }, 'Thiếu ngày'],
    [{ issuedOn: '2026-12-06' }, 'Không nhập được ngày trong tương lai (06/12/2026)'],
    [{ issuer: null }, 'Cần chọn người cấp'],
    [{ receiver: null }, 'Cần chọn người nhận'],
    [{ lines: [] }, 'Phiếu cần ít nhất một dòng'],
  ])('refuses %o with the server words', (over, message) => {
    expect(draftError({ ...ok, ...over }, ctx(), TODAY)).toBe(message)
  })

  it('names the line of a missing material, quantity, place or Mã quản lý', () => {
    const pick = { warehouseId: 'w:A', locationId: null, batchId: null }
    const at = (l: Partial<LineDraft>) => draftError(draft([line({ materialId: BULONG.id, qty: 1, pick }), line(l)]), ctx(), TODAY)
    expect(at({ materialId: null })).toBe('Dòng 2: Thiếu vật tư')
    expect(at({ materialId: BULONG.id, pick })).toBe('Dòng 2: Thiếu số lượng')
    expect(at({ materialId: BULONG.id, qty: 0, pick })).toBe('Dòng 2: Số lượng phải lớn hơn 0')
    expect(at({ materialId: BULONG.id, qty: 1 })).toBe('Dòng 2: Cần chọn kho xuất')
    expect(at({ materialId: KHOAN.id })).toBe('Dòng 2: Cần chọn mã quản lý')
    expect(at({ kind: 'asset' })).toBe('Dòng 2: Cần chọn mã quản lý')
  })

  it('refuses a Hạn trả before the issue day, only when an asset is issued', () => {
    const assets = draft([line({ materialId: KHOAN.id, assetIds: [A1.id] })], { returnDueOn: '2026-12-04' })
    expect(draftError(assets, ctx(), TODAY)).toBe('Hạn trả trước ngày cấp phát')
    expect(draftError({ ...ok, returnDueOn: '2026-12-04' }, ctx(), TODAY)).toBeNull()
  })

  it('takes a stored name-only person as chosen (R-KEEPNAME)', () => {
    const nameOnly = { employeeId: null, profileId: null, name: 'Người đã xoá' }
    expect(draftError({ ...ok, issuer: nameOnly, receiver: nameOnly }, ctx(), TODAY)).toBeNull()
  })

  it('asks a historical issue for neither the people nor the place', () => {
    const hist = draft([line({ materialId: KHOAN.id, qty: 2 })], { issuer: null, receiver: null })
    expect(draftError(hist, ctx(true), TODAY)).toBeNull()
  })
})

describe('toIssueInput', () => {
  it('writes a quantity line from its pick and one line per asset, at the asset own place', () => {
    const d = draft([
      line({ key: 'k1', materialId: SON.id, qty: 2.5, pick: { warehouseId: 'w:A', locationId: 'l:K1', batchId: 'b1' } }),
      line({ key: 'k2', materialId: KHOAN.id, assetWarehouseId: 'w:A', assetIds: [A1.id, A2.id] }),
      line({ key: 'k3', kind: 'asset', assetIds: [LOOSE.id] }),
    ], { note: '  gấp ', usageLocationId: 'ul1', requester: ref(BINH), returnDueOn: '2026-12-31' })
    expect(toIssueInput(d, ctx(), new Set(['k1']))).toEqual({
      projectId: 'p:LDV', issuedOn: TODAY,
      requester: ref(BINH), issuer: ref(LINKED), receiver: ref(BINH),
      usageLocationId: 'ul1', note: 'gấp', returnDueOn: '2026-12-31',
      lines: [
        { materialId: SON.id, qty: 2.5, warehouseId: 'w:A', locationId: 'l:K1', batchId: 'b1', assetId: null, expiredConfirmed: true, returnDueOn: null },
        { materialId: KHOAN.id, qty: 1, warehouseId: 'w:A', locationId: null, batchId: null, assetId: A1.id, expiredConfirmed: false, returnDueOn: null },
        { materialId: KHOAN.id, qty: 1, warehouseId: 'w:A', locationId: 'l:K1', batchId: null, assetId: A2.id, expiredConfirmed: false, returnDueOn: null },
        { materialId: null, qty: 1, warehouseId: 'w:B', locationId: null, batchId: null, assetId: LOOSE.id, expiredConfirmed: false, returnDueOn: null },
      ],
    })
  })

  it('sends no Hạn trả and a null note when nothing calls for them', () => {
    const d = draft([line({ materialId: BULONG.id, qty: 1, pick: { warehouseId: 'w:A', locationId: null, batchId: null } })], {
      returnDueOn: '2026-12-31', note: ' ',
    })
    const input = toIssueInput(d, ctx(), new Set())
    expect(input.returnDueOn).toBeNull()
    expect(input.note).toBeNull()
  })

  it('writes a historical CCDC line as a quantity line without a place', () => {
    const d = draft([line({ materialId: KHOAN.id, qty: 3 })])
    expect(toIssueInput(d, ctx(true), new Set()).lines).toEqual([
      { materialId: KHOAN.id, qty: 3, warehouseId: null, locationId: null, batchId: null, assetId: null, expiredConfirmed: false, returnDueOn: null },
    ])
  })
})

describe('stockForLine (B24: each line sees the lines above it)', () => {
  const STOCK = [
    stockRow(SON.id, 'w:A', 3, { batchId: 'b1' }),
    stockRow(SON.id, 'w:A', 5, { batchId: 'b2' }),
    stockRow(BULONG.id, 'w:A', 4),
  ]
  const b1 = { warehouseId: 'w:A', locationId: null, batchId: 'b1' }

  it('takes what the lines above took from the same row', () => {
    const lines = [line({ materialId: SON.id, qty: 2, pick: b1 }), line({ materialId: SON.id, qty: 1 })]
    expect(stockForLine(STOCK, lines, 1, ctx()).find((s) => s.batchId === 'b1')?.qty).toBe(1)
    expect(stockForLine(STOCK, lines, 0, ctx())).toEqual(STOCK)
  })

  it('empties a row the lines above took whole', () => {
    const lines = [line({ materialId: SON.id, qty: 3, pick: b1 }), line({ materialId: SON.id })]
    expect(stockForLine(STOCK, lines, 1, ctx()).find((s) => s.batchId === 'b1')?.qty).toBe(0)
  })
})

describe('asset choices', () => {
  it('offers the in-stock assets of the material at the warehouse, not those another line took', () => {
    const lines = [
      line({ materialId: KHOAN.id, assetWarehouseId: 'w:A', assetIds: [A1.id] }),
      line({ materialId: KHOAN.id, assetWarehouseId: 'w:A' }),
    ]
    expect(assetChoices(ASSETS, lines, 1, ctx()).map((a) => a.mgmtCode)).toEqual(['KH-02'])
    expect(assetChoices(ASSETS, lines, 0, ctx()).map((a) => a.mgmtCode)).toEqual(['KH-01', 'KH-02'])
  })

  it('offers every in-stock asset by Mã quản lý (B8 included)', () => {
    const lines = [line({ kind: 'asset' })]
    expect(assetChoices(ASSETS, lines, 0, ctx()).map((a) => a.mgmtCode)).toEqual(['KH-01', 'KH-02', 'KH-03', 'MQL-9'])
  })

  it('lists the warehouses that hold the material in stock', () => {
    expect(assetWarehouses(ASSETS, KHOAN.id)).toEqual(['w:A', 'w:B'])
  })
})

describe('expiredCards (BAT-3)', () => {
  const batches = new Map([['old', batch('old', SON.id, 'B-OLD', '2026-12-04')], ['new', batch('new', SON.id, 'B-NEW', '2026-12-05')]])
  it('names the lines that take an expired batch; the expiry day itself is good', () => {
    const lines = [
      line({ materialId: SON.id, pick: { warehouseId: 'w:A', locationId: null, batchId: 'new' } }),
      line({ materialId: SON.id, pick: { warehouseId: 'w:A', locationId: null, batchId: 'old' } }),
    ]
    expect(expiredCards(lines, batches, TODAY, ctx())).toEqual([1])
    expect(expiredCards(lines, batches, TODAY, ctx(true))).toEqual([])
  })
})

describe('cardWarnings (C15)', () => {
  it('evaluates each line as issued, cumulative over the lines above, an asset line by its count', () => {
    const lines = [
      line({ materialId: BULONG.id, qty: 3 }),
      line({ materialId: BULONG.id, qty: 3 }),
      line({ materialId: KHOAN.id, assetIds: [A1.id, A2.id] }),
    ]
    const warnings = cardWarnings('p:LDV', lines, ctx(), {
      figures: [figures('p:LDV', BULONG.id, { budget: 10, requested: 5, delivered: 5, issued: 0 }), figures('p:LDV', KHOAN.id, { requested: 2, delivered: 2 })],
      budgetLines: [budgetLine('p:LDV', BULONG.id, 10)],
      stock: new Map([[BULONG.id, 20], [KHOAN.id, 3]]),
    })
    expect(warnings).toEqual([[], ['over_request', 'over_received'], ['outside_budget']])
  })
})

describe('releaseIssue (B19/B20: an edit sees its own lines as stock)', () => {
  const old = issue('i1', 'p:LDV', '2026-12-01')
  const lines = [
    issueLine('x1', 'i1', 1, SON.id, 2, { warehouseId: 'w:A', batchId: 'b1' }),
    issueLine('x2', 'i1', 2, BULONG.id, 4, { warehouseId: 'w:A' }),
    issueLine('x3', 'i1', 3, KHOAN.id, 1, { warehouseId: 'w:B', assetId: A3.id }),
    issueLine('x0', 'i1', 1, BULONG.id, 9, { warehouseId: 'w:A', cancelled: true }),
  ]
  const issued = asset('KH-03', KHOAN.id, { status: 'issued', warehouseId: null })

  it('adds the live lines back to their rows, puts their assets back in stock, takes them off the project figures', () => {
    const base = releaseIssue(old, lines, {
      stock: [stockRow(SON.id, 'w:A', 1, { batchId: 'b1' })],
      assets: [A1, issued],
      figures: [figures('p:LDV', BULONG.id, { issued: 10 }), figures('p:LDV', KHOAN.id, { issued: 1 })],
    })
    expect(base.stock).toEqual([
      stockRow(SON.id, 'w:A', 3, { batchId: 'b1' }),
      { materialId: BULONG.id, warehouseId: 'w:A', locationId: null, batchId: null, qty: 4, firstInOn: null },
    ])
    expect(base.assets.find((a) => a.id === issued.id)).toMatchObject({ status: 'in_stock', warehouseId: 'w:B', locationId: null })
    expect(base.figures.map((f) => f.issued)).toEqual([6, 0])
    expect(base.totals).toEqual(new Map([[SON.id, 3], [BULONG.id, 4], [KHOAN.id, 2]]))
  })

  it('releases only the assets still issued (B20)', () => {
    const returned = asset('KH-03', KHOAN.id, { status: 'in_stock', warehouseId: 'w:C' })
    const base = releaseIssue(old, lines, { stock: [], assets: [returned], figures: [] })
    expect(base.assets[0]).toEqual(returned)
    expect(assetsReturned(old, lines, new Map([[returned.id, returned]]))).toBe(true)
    expect(assetsReturned(old, lines, new Map([[issued.id, issued]]))).toBe(false)
    expect(assetsReturned({ ...old, historical: true }, lines, new Map([[returned.id, returned]]))).toBe(false)
  })

  it('changes nothing for a historical issue', () => {
    const input = { stock: [stockRow(SON.id, 'w:A', 1)], assets: [A1], figures: [figures('p:LDV', BULONG.id, { issued: 10 })] }
    const base = releaseIssue({ ...old, historical: true }, lines.map((l) => ({ ...l, historical: true })), input)
    expect(base.stock).toEqual(input.stock)
    expect(base.figures).toEqual(input.figures)
  })
})

describe('draftFromIssue', () => {
  it('reads the header and the live lines back, the assets of one material and warehouse in one line', () => {
    const old = issue('i1', 'p:LDV', '2026-12-01', {
      requester: ref(BINH), issuer: ref(LINKED), receiver: { employeeId: 'e-left', profileId: null, name: 'Người cũ' },
      usageLocationId: 'ul1', note: 'gấp',
    })
    const issuedA1 = { ...A1, status: 'issued' as const, returnDueOn: '2026-12-31' }
    const d = draftFromIssue(old, [
      issueLine('x2', 'i1', 2, KHOAN.id, 1, { warehouseId: 'w:A', assetId: A1.id }),
      issueLine('x1', 'i1', 1, SON.id, 2, { warehouseId: 'w:A', batchId: 'b1' }),
      issueLine('x3', 'i1', 3, KHOAN.id, 1, { warehouseId: 'w:A', locationId: 'l:K1', assetId: A2.id }),
      issueLine('x4', 'i1', 4, null, 1, { warehouseId: 'w:B', assetId: LOOSE.id }),
      issueLine('x0', 'i1', 1, BULONG.id, 9, { cancelled: true }),
    ], new Map([issuedA1, A2, LOOSE].map((a) => [a.id, a])), ctx())
    expect({ ...d, lines: d.lines.map(({ key: _key, ...rest }) => rest) }).toEqual({
      projectId: 'p:LDV', issuedOn: '2026-12-01', requester: ref(BINH), issuer: ref(LINKED),
      receiver: { employeeId: 'e-left', profileId: null, name: 'Người cũ' }, usageLocationId: 'ul1',
      returnDueOn: '2026-12-31', note: 'gấp',
      lines: [
        { kind: 'material', materialId: SON.id, qty: 2, pick: { warehouseId: 'w:A', locationId: null, batchId: 'b1' }, assetWarehouseId: null, assetIds: [] },
        { kind: 'material', materialId: KHOAN.id, qty: null, pick: null, assetWarehouseId: 'w:A', assetIds: [A1.id, A2.id] },
        { kind: 'asset', materialId: null, qty: null, pick: null, assetWarehouseId: null, assetIds: [LOOSE.id] },
      ],
    })
  })
})
