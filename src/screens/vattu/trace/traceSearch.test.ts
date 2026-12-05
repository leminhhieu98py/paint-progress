import { describe, expect, it } from 'vitest'
import { DATA, MASTERS } from './traceFixtures'
import { hitHref, pickHit, resolveTraceParams, searchTrace, traceHref, traceTargets } from './traceSearch'

const targets = traceTargets(DATA, MASTERS)
const found = (q: string) => searchTrace(targets, q).map((h) => `${h.kind}:${h.code}`)
const resolve = (query: string) => resolveTraceParams(new URLSearchParams(query), targets)

describe('searchTrace (TRC-5, C10)', () => {
  it('matches code, name, batch no, Mã quản lý, project code, request number and YCXK number', () => {
    expect(found('VT001')).toEqual(['material:VT001'])
    expect(found('son lot')).toEqual(['material:VT001'])
    expect(found('lot-b')).toEqual(['batch:LOT-B'])
    expect(found('MM-0003')).toEqual(['asset:MM-0003'])
    expect(found('DA002')).toEqual(['project:DA002', 'request:0101-2026-YCDX-DA002'])
    expect(found('0102-2026')).toEqual(['request:0102-2026-YCDX-DA001'])
    expect(found('ycxk-02')).toEqual(['ycxk:YCXK-02'])
  })

  it('lists exact matches first, then by kind and code; nothing for a blank query', () => {
    expect(found('MM01')).toEqual(['material:MM01'])
    expect(found('MM0')).toEqual(['material:MM01'])
    expect(found('mm-000')).toEqual(['asset:MM-0001', 'asset:MM-0002', 'asset:MM-0003', 'asset:MM-0004'])
    expect(found('DA001')[0]).toBe('project:DA001')
    expect(found('  ')).toEqual([])
  })

  it('does not offer a YCXK number of a cancelled line', () => {
    expect(targets.filter((t) => t.kind === 'ycxk').map((t) => t.code)).toEqual(['YCXK-01', 'YCXK-02'])
  })
})

describe('pickHit', () => {
  it('opens the one exact match, or the one hit; a phiếu or YCXK only on an exact match', () => {
    expect(pickHit(searchTrace(targets, 'da001'), 'da001')?.code).toBe('DA001')
    expect(pickHit(searchTrace(targets, 'lot-b'), 'lot-b')?.code).toBe('LOT-B')
    // LOT-A is a batch of two materials: listed, not guessed.
    expect(pickHit(searchTrace(targets, 'lot-a'), 'lot-a')).toBeNull()
    expect(pickHit(searchTrace(targets, 'mm-000'), 'mm-000')).toBeNull()
    expect(pickHit(searchTrace(targets, '0102-2026'), '0102-2026')).toBeNull()
    expect(pickHit(searchTrace(targets, 'ycxk-01'), 'ycxk-01')?.kind).toBe('ycxk')
  })
})

describe('links (contract §5.1)', () => {
  it('builds the trace and Đề xuất mua links by what a person reads', () => {
    expect(traceHref({ code: 'VT001' })).toBe('/vat-tu/truy-xuat?code=VT001')
    expect(traceHref({ batch: 'LOT A', code: 'VT001' })).toBe('/vat-tu/truy-xuat?batch=LOT+A&code=VT001')
    const hrefs = Object.fromEntries(targets.map((t) => [`${t.kind}:${t.code}`, hitHref(t)]))
    expect(hrefs['project:DA001']).toBe('/vat-tu/truy-xuat?project=DA001')
    expect(hrefs['asset:MM-0002']).toBe('/vat-tu/truy-xuat?asset=MM-0002')
    expect(hitHref(targets.find((t) => t.id === 'b:A') as (typeof targets)[number])).toBe('/vat-tu/truy-xuat?batch=LOT-A&code=VT001')
    expect(hitHref(targets.find((t) => t.id === 'b:H') as (typeof targets)[number])).toBe('/vat-tu/truy-xuat?batch=LOT-A&code=HIS01')
    expect(hrefs['request:0100-2026-YCDX-DA001']).toBe('/vat-tu/de-xuat?q=0100-2026-YCDX-DA001')
    expect(hrefs['ycxk:YCXK-01']).toBe('/vat-tu/de-xuat?q=YCXK-01')
  })
})

describe('resolveTraceParams', () => {
  it('resolves ?code, ?project, ?batch(&code), ?asset by code (any case) or id', () => {
    expect(resolve('code=vt001')).toEqual({ target: { kind: 'material', id: 'm:VT001' } })
    expect(resolve('code=m:MM01')).toEqual({ target: { kind: 'material', id: 'm:MM01' } })
    expect(resolve('project=DA003')).toEqual({ target: { kind: 'project', id: 'p:DA003' } })
    expect(resolve('batch=LOT-A&code=VT001')).toEqual({ target: { kind: 'batch', id: 'b:A' } })
    expect(resolve('batch=b:B')).toEqual({ target: { kind: 'batch', id: 'b:B' } })
    expect(resolve('asset=mm-0004')).toEqual({ target: { kind: 'asset', id: 'a:4' } })
  })

  it('accepts the codes other screens link with, trimmed and in any case', () => {
    expect(resolve('code=%20vt001%20&batch=%20lot-a%20')).toEqual({ target: { kind: 'batch', id: 'b:A' } })
    expect(resolve('project=%20da001')).toEqual({ target: { kind: 'project', id: 'p:DA001' } })
    expect(resolve('asset=Mm-0002%20')).toEqual({ target: { kind: 'asset', id: 'a:2' } })
    expect(resolve('code=Mm01%20')).toEqual({ target: { kind: 'material', id: 'm:MM01' } })
  })

  it('lists the batches of one number shared by two materials when ?code= does not say which', () => {
    expect(resolve('batch=LOT-A')).toMatchObject({ hits: [{ id: 'b:A', materialCode: 'VT001' }, { id: 'b:H', materialCode: 'HIS01' }] })
    expect(resolve('batch=lot-a&code=his01')).toEqual({ target: { kind: 'batch', id: 'b:H' } })
  })

  it('says what was not found', () => {
    expect(resolve('code=XX9')).toEqual({ missing: 'Không tìm thấy mã vật tư XX9' })
    expect(resolve('project=ZZ')).toEqual({ missing: 'Không tìm thấy dự án ZZ' })
    expect(resolve('batch=LOT-A&code=MM01')).toEqual({ missing: 'Không tìm thấy lô LOT-A' })
    expect(resolve('asset=MM-9')).toEqual({ missing: 'Không tìm thấy Mã quản lý MM-9' })
  })

  it('?q opens the one match or lists the hits; nothing asked, nothing resolved', () => {
    expect(resolve('q=VT001')).toEqual({ target: { kind: 'material', id: 'm:VT001' } })
    expect(resolve('q=mm-000')).toMatchObject({ hits: [{ code: 'MM-0001' }, { code: 'MM-0002' }, { code: 'MM-0003' }, { code: 'MM-0004' }] })
    expect(resolve('q=0100-2026')).toMatchObject({ hits: [{ kind: 'request' }] })
    expect(resolve('q=0100-2026-ycdx-da001')).toEqual({ redirect: '/vat-tu/de-xuat?q=0100-2026-YCDX-DA001' })
    expect(resolve('q=%20YCXK-02')).toEqual({ redirect: '/vat-tu/de-xuat?q=YCXK-02' })
    expect(resolve('q=khong-co')).toEqual({ hits: [] })
    expect(resolve('')).toBeNull()
  })
})
