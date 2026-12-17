import { describe, expect, it } from 'vitest'
import { RP_MATERIALS, RP_PAINT_SYSTEMS, RP_STOCK } from '../../../domain/goithau/__fixtures__/dailyRp'
import { materialRowsOf } from './materialRows'

const AREAS = new Map([['it-struct', 500], ['it-truss', 100], ['it-floor', 4500]])
const input = { materials: RP_MATERIALS, systems: RP_PAINT_SYSTEMS, stock: RP_STOCK, leafArea: AREAS, packageNormPct: 10 }

describe('materialRowsOf («Bảng vật tư» rows for the Vật tư tab and Tổng quan)', () => {
  it('plans from the paint systems over the leaves\' areas, every material in seq', () => {
    const rows = materialRowsOf({ ...input, isAdmin: false })
    expect(rows.map((r) => r.materialId)).toEqual(RP_MATERIALS.map((m) => m.id))
    expect(rows[0]).toMatchObject({ name: 'Interzinc 52E, Grey', plan: 59, received: 60, remaining: 0, status: 'over' })
    expect(rows[0]).not.toHaveProperty('computed')
  })

  it('gives the admin the computed / override split (AC-9)', () => {
    expect(materialRowsOf({ ...input, isAdmin: true })[0]).toMatchObject({ computed: 59, override: null, plan: 59 })
  })
})
