import { leafNodes, type GtItemNode } from './tree'
import type { DayKey, GtIssue, GtMaterial, GtPackage, GtPaintSystem, GtStep } from './types'

/**
 * Paint and thinner control (GT-CALC-P1..P6, R3-7..R3-9), as Linh's QL_Son
 * computes it. Units: area m², NDFT µm, VS / LF / coefficient / norms as
 * 0..100 numbers, litres. The coefficient applies to the required paint, the
 * theoretical-for-done and the actual loss factor alike (R3-8).
 */

/** Solids volume in litres per m² of one µm, before loss: `coef/100 × ndft / (10 × vs)`. */
const perM2 = (coefPct: number, ndftUm: number, vsPct: number): number => ((coefPct / 100) * ndftUm) / (10 * vsPct)

/** GT-CALC-P1: `area × coef/100 × NDFT / (10 × VS × (1 − LF/100))` (QL_Son J40). */
export function requiredPaintL(areaM2: number, coefPct: number, ndftUm: number, vsPct: number, lfPct: number): number {
  return (areaM2 * perM2(coefPct, ndftUm, vsPct)) / (1 - lfPct / 100)
}

/** GT-CALC-P2: the same over the area done so far (Aᵢ). */
export function theoreticalForDoneL(doneM2: number, coefPct: number, ndftUm: number, vsPct: number, lfPct: number): number {
  return requiredPaintL(doneM2, coefPct, ndftUm, vsPct, lfPct)
}

/**
 * `1 − net / issued`, a fraction; null only without an issue (issued ≤ 0).
 * A negative value is kept (R8-VT-3, reverting the 4.1.0 B4 rule): less
 * issued than the area done needs reads e.g. −5,36 %. 0 stays 0.
 */
function lossFactor(netL: number, issuedL: number): number | null {
  if (issuedL <= 0) return null
  return 1 - netL / issuedL
}

/** GT-CALC-P4: `1 − (done × coef/100 × NDFT / (10 × VS)) / issued`, a fraction (may be negative); null without an issue. */
export function actualLossFactor(doneM2: number, coefPct: number, ndftUm: number, vsPct: number, issuedL: number): number | null {
  return lossFactor(doneM2 * perM2(coefPct, ndftUm, vsPct), issuedL)
}

export type GtPaintStatus = 'noIssue' | 'beforeWork' | 'over' | 'under' | 'within'

/** GT-CALC-P3: no issue; issued before any area; then issued / T − 1 against ±warn %. */
export function paintStatus(issuedL: number, theoreticalL: number, doneM2: number, warnPct: number): GtPaintStatus {
  if (issuedL <= 0) return 'noIssue'
  if (doneM2 <= 0) return 'beforeWork'
  const deviation = issuedL / theoreticalL - 1
  if (deviation > warnPct / 100) return 'over'
  if (deviation < -warnPct / 100) return 'under'
  return 'within'
}

/** The system's thinner, else its paint's default thinner. */
export function effectiveThinnerId(system: GtPaintSystem, materials: Map<string, GtMaterial>): string | null {
  return system.thinnerId ?? materials.get(system.paintId)?.thinnerId ?? null
}

/** The system's thinner norm, else the package's. */
export function systemNormPct(system: GtPaintSystem, pkg: Pick<GtPackage, 'thinnerNormPct'>): number {
  return system.thinnerNormPct ?? pkg.thinnerNormPct
}

/** Plans are whole units, rounded up; a float a hair above an integer stays that integer. */
const ceilQty = (x: number): number => Math.max(0, Math.ceil(x - 1e-9))

/**
 * GT-CALC-P6, keyed by the COMPUTED materials only: a paint named by a system
 * → ⌈Σ Req of its systems⌉; a thinner that is the effective thinner of a
 * system or the default thinner of a non-system paint WITH a plan → ⌈Σ Req ×
 * norm of those systems + Σ (plan of those paints) × package norm⌉ (AM3-7).
 */
export function computedPlans(input: {
  systems: GtPaintSystem[]
  materials: GtMaterial[]
  leafArea: Map<string, number>
  packageNormPct: number
}): Map<string, number> {
  const byId = new Map(input.materials.map((m) => [m.id, m]))
  const paint = new Map<string, number>()
  // A thinner is computed only when something contributes to it (AM3-7): a system, or a non-system paint with a plan.
  const thinner = new Map<string, number>()
  const add = (map: Map<string, number>, id: string, value: number) => map.set(id, (map.get(id) ?? 0) + value)
  for (const s of input.systems) {
    const req = requiredPaintL(input.leafArea.get(s.itemId) ?? 0, s.coefPct, s.ndftUm, s.vsPct, s.lfPct)
    add(paint, s.paintId, req)
    const t = effectiveThinnerId(s, byId)
    if (t !== null) add(thinner, t, (req * (s.thinnerNormPct ?? input.packageNormPct)) / 100)
  }
  for (const m of input.materials) {
    if (m.grp !== 'paint' || paint.has(m.id) || m.thinnerId === null || m.planQty === null) continue
    add(thinner, m.thinnerId, (m.planQty * input.packageNormPct) / 100)
  }
  const out = new Map<string, number>()
  for (const [id, value] of [...paint, ...thinner]) out.set(id, ceilQty(value))
  return out
}

export interface GtMaterialPlan {
  effective: number | null
  /** Admin only: the computed figure (null for a material not computed). */
  computed?: number | null
  /** Admin only: the typed override of a computed material, else null. */
  override?: number | null
}

/**
 * The ONLY source of plan figures for screens and Excel (AC-9, CR3-8): the
 * effective plan for everyone; the computed / override split for the admin
 * only -- a non-admin's object has no other key at all.
 */
export function materialPlans(materials: GtMaterial[], computed: Map<string, number>, isAdmin: boolean): Map<string, GtMaterialPlan> {
  const out = new Map<string, GtMaterialPlan>()
  for (const m of materials) {
    const isComputed = computed.has(m.id)
    const effective = isComputed ? (m.planQty ?? computed.get(m.id) ?? null) : m.planQty
    out.set(m.id, isAdmin
      ? { effective, computed: computed.get(m.id) ?? null, override: isComputed ? m.planQty : null }
      : { effective })
  }
  return out
}

export interface PaintControlRow {
  stepId: string
  stepName: string
  paintId: string
  paintName: string
  doneM2: number
  /** The system's coefficient, 0..100+ (R3-8). */
  coefPct: number
  /** «KL thi công (m²)» (R8-VT-3): done × coef / 100. */
  builtM2: number
  requiredL: number
  theoreticalL: number
  issuedL: number
  /** The system's LF as a fraction. */
  lfTheory: number
  lfActual: number | null
  deltaL: number
  status: GtPaintStatus
}

export interface PaintControlLeaf {
  itemId: string
  rows: PaintControlRow[]
  total: {
    requiredL: number
    theoreticalL: number
    issuedL: number
    deltaL: number
    status: GtPaintStatus
    lfActual: number | null
    /**
     * The Cộng row's «LF lý thuyết» (R8-VT-3): `1 − Σ net / Σ theoretical`
     * over the rows with a theoretical figure, net = done × coef × NDFT /
     * (10 × VS); null while Σ theoretical is 0.
     */
    lfTheory: number | null
  }
}

/**
 * «Kiểm soát sơn» (GT-STK-6): each leaf with a paint system, in tree order,
 * one row per system step by seq. Issued = the issues of that step and of
 * the system's paint dated up to `upTo`; `doneByStep` holds Aᵢ at `upTo`.
 */
export function paintControl(input: {
  nodes: GtItemNode[]
  steps: GtStep[]
  systems: GtPaintSystem[]
  materials: GtMaterial[]
  issues: GtIssue[]
  doneByStep: Map<string, number>
  leafArea: Map<string, number>
  warnPct: number
  upTo: DayKey
}): PaintControlLeaf[] {
  const material = new Map(input.materials.map((m) => [m.id, m]))
  const systemOf = new Map(input.systems.map((s) => [s.stepId, s]))
  const issued = new Map<string, number>()
  for (const i of input.issues) {
    if (i.stepId === null || i.workDate > input.upTo) continue
    const key = `${i.stepId}|${i.materialId}`
    issued.set(key, (issued.get(key) ?? 0) + i.qty)
  }
  const out: PaintControlLeaf[] = []
  for (const node of leafNodes(input.nodes)) {
    const area = input.leafArea.get(node.item.id) ?? 0
    const rows: PaintControlRow[] = []
    let doneSum = 0
    let netSum = 0
    let theoryNet = 0
    let theoryTotal = 0
    for (const step of input.steps.filter((s) => s.itemId === node.item.id).sort((a, b) => a.seq - b.seq)) {
      const s = systemOf.get(step.id)
      if (!s) continue
      const doneM2 = input.doneByStep.get(step.id) ?? 0
      const issuedL = issued.get(`${step.id}|${s.paintId}`) ?? 0
      const theoreticalL = theoreticalForDoneL(doneM2, s.coefPct, s.ndftUm, s.vsPct, s.lfPct)
      const netL = doneM2 * perM2(s.coefPct, s.ndftUm, s.vsPct)
      doneSum += doneM2
      if (issuedL > 0) netSum += netL
      if (theoreticalL > 0) {
        theoryNet += netL
        theoryTotal += theoreticalL
      }
      rows.push({
        stepId: step.id,
        stepName: step.name,
        paintId: s.paintId,
        paintName: material.get(s.paintId)?.name ?? '',
        doneM2,
        coefPct: s.coefPct,
        builtM2: (doneM2 * s.coefPct) / 100,
        requiredL: requiredPaintL(area, s.coefPct, s.ndftUm, s.vsPct, s.lfPct),
        theoreticalL,
        issuedL,
        lfTheory: s.lfPct / 100,
        lfActual: actualLossFactor(doneM2, s.coefPct, s.ndftUm, s.vsPct, issuedL),
        deltaL: issuedL - theoreticalL,
        status: paintStatus(issuedL, theoreticalL, doneM2, input.warnPct),
      })
    }
    if (rows.length === 0) continue
    const sum = (f: (r: PaintControlRow) => number) => rows.reduce((acc, r) => acc + f(r), 0)
    const requiredL = sum((r) => r.requiredL)
    const theoreticalL = sum((r) => r.theoreticalL)
    const issuedL = sum((r) => r.issuedL)
    out.push({
      itemId: node.item.id,
      rows,
      total: {
        requiredL,
        theoreticalL,
        issuedL,
        deltaL: issuedL - theoreticalL,
        status: paintStatus(issuedL, theoreticalL, doneSum, input.warnPct),
        lfActual: lossFactor(netSum, issuedL),
        lfTheory: theoryTotal > 0 ? 1 - theoryNet / theoryTotal : null,
      },
    })
  }
  return out
}

export type GtThinnerStatus = 'noIssue' | 'thinnerOnly' | 'over' | 'under' | 'within'

export interface ThinnerRow {
  /** The leaf; null on the package rows. */
  itemId: string | null
  thinnerId: string
  paintIssuedL: number
  thinnerIssuedL: number
  /** thinner / paint; null without paint. */
  ratio: number | null
  /** Σ paint × norm / Σ paint; the package norm without paint. */
  normPct: number
  status: GtThinnerStatus
}

/** R3-9: the ratio against the norm in percentage points, ±warn. */
function thinnerStatus(paint: number, thinner: number, ratio: number | null, normPct: number, warnPct: number): GtThinnerStatus {
  if (paint <= 0 && thinner <= 0) return 'noIssue'
  if (paint <= 0 || ratio === null) return 'thinnerOnly'
  const gap = ratio * 100 - normPct
  if (gap > warnPct) return 'over'
  if (gap < -warnPct) return 'under'
  return 'within'
}

/**
 * «Thinner» (GT-CALC-P5, CR3-12): each paint issue carries a thinner and a
 * norm -- a system paint issued to a step takes that step's system
 * (effective thinner, its norm or the package's); any other paint its default
 * thinner and the package norm. Rows per (leaf, thinner) in tree order, then
 * per thinner over the whole package («Chung cả gói» issues included), each
 * by material seq. Issues dated up to `upTo`.
 */
export function thinnerControl(input: {
  nodes: GtItemNode[]
  systems: GtPaintSystem[]
  materials: GtMaterial[]
  issues: GtIssue[]
  pkg: GtPackage
  upTo: DayKey
}): { leaf: ThinnerRow[]; package: ThinnerRow[] } {
  const material = new Map(input.materials.map((m) => [m.id, m]))
  const systemOf = new Map(input.systems.map((s) => [s.stepId, s]))
  type Acc = { paint: number; thinner: number; normQty: number }
  const leafAcc = new Map<string, Map<string, Acc>>()
  const pkgAcc = new Map<string, Acc>()
  const accOf = (map: Map<string, Acc>, thinnerId: string): Acc => {
    const found = map.get(thinnerId) ?? { paint: 0, thinner: 0, normQty: 0 }
    map.set(thinnerId, found)
    return found
  }
  const book = (itemId: string | null, thinnerId: string, f: (a: Acc) => void) => {
    f(accOf(pkgAcc, thinnerId))
    if (itemId === null) return
    const byThinner = leafAcc.get(itemId) ?? new Map<string, Acc>()
    leafAcc.set(itemId, byThinner)
    f(accOf(byThinner, thinnerId))
  }
  for (const i of input.issues) {
    if (i.workDate > input.upTo) continue
    const m = material.get(i.materialId)
    if (!m) continue
    if (m.grp === 'thinner') {
      book(i.itemId, m.id, (a) => { a.thinner += i.qty })
    } else if (m.grp === 'paint') {
      const s = i.stepId === null ? undefined : systemOf.get(i.stepId)
      const system = s !== undefined && s.paintId === m.id ? s : undefined
      const thinnerId = system ? effectiveThinnerId(system, material) : m.thinnerId
      const norm = system ? systemNormPct(system, input.pkg) : input.pkg.thinnerNormPct
      if (thinnerId === null) continue
      book(i.itemId, thinnerId, (a) => {
        a.paint += i.qty
        a.normQty += i.qty * norm
      })
    }
  }
  const seq = (id: string) => material.get(id)?.seq ?? Infinity
  const rowsOf = (itemId: string | null, map: Map<string, Acc>): ThinnerRow[] =>
    [...map.entries()]
      .sort(([a], [b]) => seq(a) - seq(b))
      .map(([thinnerId, a]) => {
        const ratio = a.paint > 0 ? a.thinner / a.paint : null
        const normPct = a.paint > 0 ? a.normQty / a.paint : input.pkg.thinnerNormPct
        return {
          itemId,
          thinnerId,
          paintIssuedL: a.paint,
          thinnerIssuedL: a.thinner,
          ratio,
          normPct,
          status: thinnerStatus(a.paint, a.thinner, ratio, normPct, input.pkg.warnPct),
        }
      })
  return {
    leaf: leafNodes(input.nodes).flatMap((n) => rowsOf(n.item.id, leafAcc.get(n.item.id) ?? new Map())),
    package: rowsOf(null, pkgAcc),
  }
}
