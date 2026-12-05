import type { Delivery } from '../../../domain/vattu/types'
import { matchesSearch } from '../../../lib/search'
import { compareVt } from '../components/vtCompare'
import type { LineRow } from '../requests/requestRows'

/**
 * What Nhận hàng picks from (RCV-1): the request lines still to be
 * delivered -- not cancelled, not closed, something remaining -- found by
 * phiếu, code or name typed without tones, the earliest need-by first; and
 * the deliveries recorded lately.
 */
export function findOpenLines(rows: LineRow[], query: string): LineRow[] {
  return rows
    .filter((r) => !r.line.cancelled && !r.line.closed && r.remaining > 0
      && matchesSearch(`${r.request.number} ${r.material?.code ?? ''} ${r.material?.name ?? ''}`, query))
    .sort((a, b) => (a.line.needBy ?? '9999').localeCompare(b.line.needBy ?? '9999')
      || compareVt(a.request.number, b.request.number)
      || a.line.seq - b.line.seq)
}

/** The live deliveries typed here (never a history import's), newest first, with their line. */
export function recentDeliveries(rows: LineRow[], deliveries: Delivery[], limit = 10): Array<{ delivery: Delivery; row: LineRow }> {
  const byLine = new Map(rows.map((r) => [r.key, r]))
  return deliveries
    .filter((d) => !d.cancelled && !d.historical && byLine.has(d.lineId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit)
    .map((delivery) => ({ delivery, row: byLine.get(delivery.lineId) as LineRow }))
}
