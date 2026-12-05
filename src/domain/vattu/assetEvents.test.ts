import { describe, expect, it } from 'vitest'
import { EVENT_LABEL, sortEvents } from './assetEvents'
import type { AssetEvent, AssetEventKind } from './types'

const event = (id: string, kind: AssetEventKind, eventOn: string, createdAt: string): AssetEvent => ({
  id, assetId: 'a', kind, eventOn, projectId: null, personName: null, warehouseId: null, locationId: null,
  refIssueLineId: null, refReturnId: null, note: null, historical: false, createdAt, createdByName: null,
})

describe('asset events (AST-1 history, TRC-4)', () => {
  it('names every kind', () => {
    expect(EVENT_LABEL.issue_cancel).toBe('Huỷ cấp phát')
    expect(Object.keys(EVENT_LABEL)).toHaveLength(10)
  })

  it('sorts newest written first, the replacing event above its cancel in one transaction', () => {
    const edit = '2026-12-05T08:00:00Z'
    expect(sortEvents([
      event('old', 'issue', '2026-12-01', '2026-12-01T03:00:00Z'),
      event('cancel', 'issue_cancel', '2026-12-05', edit),
      event('new', 'issue', '2026-11-30', edit),
    ]).map((e) => e.id)).toEqual(['new', 'cancel', 'old'])
  })
})
