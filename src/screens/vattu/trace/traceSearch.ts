import { APP_BASE_PATH } from '../../../config'
import { codeKey } from '../../../domain/vattu/text'
import { foldForSearch } from '../../../lib/search'
import { compareVt } from '../components/vtCompare'
import type { TraceData, TraceMasters } from './traceModel'

/**
 * The one search box of Truy xuất (TRC-5, C10) and the links into it
 * (contract §5.1): what a query can find -- a material by code or name, a
 * project by code or name, a batch by its number, an asset by Mã quản lý, a
 * phiếu by its number, a YCXK number -- and which trace a link names. Links
 * carry what a person reads (codes, numbers), never ids, so they stay
 * readable when shared; ids are still accepted.
 */

export type TraceKind = 'material' | 'project' | 'batch' | 'asset'
export type HitKind = TraceKind | 'request' | 'ycxk'

export const HIT_KIND_LABEL: Record<HitKind, string> = {
  material: 'Vật tư',
  project: 'Dự án',
  batch: 'Lô',
  asset: 'Tài sản',
  request: 'Phiếu đề xuất',
  ycxk: 'YCXK',
}

const KIND_ORDER: HitKind[] = ['material', 'project', 'batch', 'asset', 'request', 'ycxk']

/** One thing the search can find. */
export interface TraceHit {
  key: string
  kind: HitKind
  id: string
  /** What it is known by: code, batch no, Mã quản lý, number. */
  code: string
  /** What else names it: the name, the batch's material, the phiếu's project. */
  label: string
  /** A batch's material code, which tells two batches of one number apart. */
  materialCode: string | null
  /** The texts a query is matched against. */
  fields: string[]
}

/** Everything the search box can find, built once per load. */
export function traceTargets(
  data: Pick<TraceData, 'batches' | 'assets' | 'requests' | 'lines'>,
  masters: Pick<TraceMasters, 'materials' | 'projects'>,
): TraceHit[] {
  const out: TraceHit[] = []
  const materials = new Map(masters.materials.map((m) => [m.id, m]))
  const projects = new Map(masters.projects.map((p) => [p.id, p]))
  for (const m of masters.materials) {
    out.push({ key: `material|${m.id}`, kind: 'material', id: m.id, code: m.code, label: m.name, materialCode: m.code, fields: [m.code, m.name] })
  }
  for (const p of masters.projects) {
    out.push({ key: `project|${p.id}`, kind: 'project', id: p.id, code: p.code, label: p.name, materialCode: null, fields: [p.code, p.name] })
  }
  for (const b of data.batches) {
    const m = materials.get(b.materialId)
    out.push({
      key: `batch|${b.id}`, kind: 'batch', id: b.id, code: b.batchNo, label: m ? `${m.code} · ${m.name}` : '',
      materialCode: m?.code ?? null, fields: [b.batchNo],
    })
  }
  for (const a of data.assets) {
    const m = a.materialId === null ? undefined : materials.get(a.materialId)
    out.push({
      key: `asset|${a.id}`, kind: 'asset', id: a.id, code: a.mgmtCode, label: m ? `${a.name} · ${m.code}` : a.name,
      materialCode: m?.code ?? null, fields: [a.mgmtCode],
    })
  }
  for (const r of data.requests) {
    const p = projects.get(r.projectId)
    out.push({
      key: `request|${r.id}`, kind: 'request', id: r.id, code: r.number, label: p ? `${p.name} (${p.code})` : '',
      materialCode: null, fields: [r.number],
    })
  }
  // A YCXK number may cover lines of several phiếu; it is found once, naming them.
  const numbers = new Map(data.requests.map((r) => [r.id, r.number]))
  const ycxk = new Map<string, { code: string; requests: Set<string> }>()
  for (const l of data.lines) {
    const no = (l.ycxkNo ?? '').trim()
    if (l.cancelled || no === '') continue
    const k = codeKey(no)
    const entry = ycxk.get(k) ?? { code: no, requests: new Set<string>() }
    const n = numbers.get(l.requestId)
    if (n !== undefined) entry.requests.add(n)
    ycxk.set(k, entry)
  }
  for (const [k, e] of [...ycxk].sort(([, a], [, b]) => compareVt(a.code, b.code))) {
    out.push({
      key: `ycxk|${k}`, kind: 'ycxk', id: k, code: e.code, label: [...e.requests].sort(compareVt).join(', '),
      materialCode: null, fields: [e.code],
    })
  }
  return out
}

const fold = (s: string): string => foldForSearch(s).trim()

function isExact(h: TraceHit, q: string): boolean {
  return h.fields.some((f) => fold(f) === q)
}

/** The hits of a query, tone- and case-blind: exact matches first, then by kind, then by code. */
export function searchTrace(targets: readonly TraceHit[], query: string): TraceHit[] {
  const q = fold(query)
  if (q === '') return []
  return targets
    .filter((h) => h.fields.some((f) => foldForSearch(f).includes(q)))
    .sort((a, b) => Number(isExact(b, q)) - Number(isExact(a, q))
      || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)
      || compareVt(a.code, b.code))
}

/**
 * What a query opens by itself: its one exact match, else its one hit. A
 * phiếu or YCXK number opens Đề xuất mua, and only on an exact match -- a
 * partial number lists its hits instead (ruling M-2).
 */
export function pickHit(hits: readonly TraceHit[], query: string): TraceHit | null {
  const q = fold(query)
  const exact = hits.filter((h) => isExact(h, q))
  if (exact.length === 1) return exact[0]
  if (exact.length === 0 && hits.length === 1 && hits[0].kind !== 'request' && hits[0].kind !== 'ycxk') return hits[0]
  return null
}

/** What a trace link names: `?code=`, `?project=`, `?batch=` (with the material's `code`), `?asset=`. */
export interface TraceLink { code?: string; project?: string; batch?: string; asset?: string }

export function traceHref(link: TraceLink): string {
  const params = new URLSearchParams()
  for (const k of ['batch', 'asset', 'project', 'code'] as const) {
    const v = link[k]
    if (v !== undefined) params.set(k, v)
  }
  return `${APP_BASE_PATH}/vat-tu/truy-xuat?${params.toString()}`
}

/** Đề xuất mua searched for a phiếu or YCXK number. */
export function requestsHref(number: string): string {
  return `${APP_BASE_PATH}/vat-tu/de-xuat?${new URLSearchParams({ q: number }).toString()}`
}

export function hitHref(h: TraceHit): string {
  switch (h.kind) {
    case 'material': return traceHref({ code: h.code })
    case 'project': return traceHref({ project: h.code })
    case 'batch': return traceHref(h.materialCode === null ? { batch: h.code } : { batch: h.code, code: h.materialCode })
    case 'asset': return traceHref({ asset: h.code })
    default: return requestsHref(h.code)
  }
}

export interface TraceTarget { kind: TraceKind; id: string }

/** What the address asks for: one trace, a list of hits, what could not be found, or Đề xuất mua for a phiếu. */
export type ResolvedTrace = { target: TraceTarget } | { hits: TraceHit[] } | { missing: string } | { redirect: string }

const MISSING: Record<TraceKind, string> = {
  material: 'Không tìm thấy mã vật tư',
  project: 'Không tìm thấy dự án',
  batch: 'Không tìm thấy lô',
  asset: 'Không tìm thấy Mã quản lý',
}

/**
 * The trace of the address: `?batch=` (narrowed by `?code=`, the batch's
 * material), else `?asset=`, `?project=`, `?code=`, each by its code in any
 * case or by id; else `?q=` searched, an exact phiếu or YCXK number sent on
 * to Đề xuất mua. Null when nothing is asked.
 */
export function resolveTraceParams(params: URLSearchParams, targets: readonly TraceHit[]): ResolvedTrace | null {
  const find = (kind: TraceKind, value: string, materialCode: string | null): ResolvedTrace => {
    const key = codeKey(value)
    let found = targets.filter((t) => t.kind === kind && (t.id === value || codeKey(t.code) === key))
    if (materialCode !== null) found = found.filter((t) => t.materialCode !== null && codeKey(t.materialCode) === codeKey(materialCode))
    if (found.length === 1) return { target: { kind, id: found[0].id } }
    if (found.length > 1) return { hits: found }
    return { missing: `${MISSING[kind]} ${value.trim()}` }
  }
  const get = (k: string): string | null => {
    const v = params.get(k)
    return v === null || v.trim() === '' ? null : v
  }
  const batch = get('batch')
  if (batch !== null) return find('batch', batch, get('code'))
  const asset = get('asset')
  if (asset !== null) return find('asset', asset, null)
  const project = get('project')
  if (project !== null) return find('project', project, null)
  const code = get('code')
  if (code !== null) return find('material', code, null)
  const q = get('q')
  if (q === null) return null
  const hits = searchTrace(targets, q)
  const pick = pickHit(hits, q)
  if (pick === null) return { hits }
  if (pick.kind === 'request' || pick.kind === 'ycxk') return { redirect: hitHref(pick) }
  return { target: { kind: pick.kind, id: pick.id } }
}
