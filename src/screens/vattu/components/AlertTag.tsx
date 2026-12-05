import { StatusPill, type StatusTone } from '../../../components/StatusPill'
import { VT_ALERT_META, type VtAlertKind, type VtAlertSeverity } from '../../../domain/vattu/alerts'
import { formatLate } from '../../../domain/vattu/format'

/** Đỏ, cam, vàng (contract CR-13). */
const TONE: Record<VtAlertSeverity, StatusTone> = { red: 'danger', orange: 'warn', yellow: 'gold' }

/** One alert of Vật tư (VT-ALR) by its title, in the tone of its severity; `days` adds how late. */
export function AlertTag({ kind, days }: { kind: VtAlertKind; days?: number | null }) {
  const meta = VT_ALERT_META[kind]
  return (
    <StatusPill tone={TONE[meta.severity]}>
      {days === undefined || days === null ? meta.title : `${meta.title} · ${formatLate(days)}`}
    </StatusPill>
  )
}
