import { describe, expect, it } from 'vitest'
import { RP_PCT_EVENTS, RP_ZONE_EVENTS } from '../../../domain/goithau/__fixtures__/dailyRp'
import { latestLive } from './latestLive'

describe('latestLive', () => {
  it('keeps the highest-id live event per key, skipping undone ones', () => {
    const zones = latestLive(RP_ZONE_EVENTS, (e) => e.zoneId)
    expect(Object.fromEntries([...zones].map(([k, e]) => [k, e.id]))).toEqual({
      'z-s1': 1, 'z-s2': 5, 'z-s3': 4, 'z-t1': 6,
    })
    expect(zones.has('z-t2')).toBe(false)
  })

  it('keys percent events by item', () => {
    const items = latestLive(RP_PCT_EVENTS, (e) => e.itemId)
    expect(items.get('it-floor')?.id).toBe(7)
    expect(items.get('it-floor')?.batchId).toBe('b-p2')
  })

  it('answers an empty map for no events', () => {
    expect(latestLive([], () => 'x').size).toBe(0)
  })
})
