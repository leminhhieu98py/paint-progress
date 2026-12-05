import { App, Button } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { InfoTip } from '../../../components/InfoTip'
import { StatusPill } from '../../../components/StatusPill'
import { getDigestStatus, sendDigest, type DigestSendResult } from '../../../lib/vattuApi'
import { palette, space } from '../../../theme'

/** Why "Gửi thử" sent nothing (MAIL-2); `disabled` and `nothing` never apply to a test. */
const NOT_SENT: Record<NonNullable<DigestSendResult['reason']>, string> = {
  not_configured: 'Email chưa cấu hình, chưa gửi',
  no_recipients: 'Chưa có email nhận cảnh báo, chưa gửi',
  disabled: 'Email cảnh báo đang tắt, chưa gửi',
  nothing: 'Không có cảnh báo, chưa gửi',
}

type Check =
  | { state: 'loading' }
  | { state: 'ready'; configured: boolean; missing: string[] }
  | { state: 'error'; message: string }

/**
 * The state of the daily alert email (VT-MAIL, MAIL-2): whether the
 * `vt-digest` function has what it needs to send, the daily switch, how
 * many receive it, and "Gửi thử", which sends now whatever the switch says
 * and even with nothing to report, to prove the setup. Cấu hình is the
 * admin's alone, so is this.
 */
export function DigestStatus({ digestEnabled, recipients }: { digestEnabled: boolean; recipients: number }) {
  const { message } = App.useApp()
  const [check, setCheck] = useState<Check>({ state: 'loading' })
  const [sending, setSending] = useState(false)
  const busy = useRef(false)

  useEffect(() => {
    let live = true
    getDigestStatus().then(
      (s) => { if (live) setCheck({ state: 'ready', configured: s.configured, missing: s.missing }) },
      (e: unknown) => { if (live) setCheck({ state: 'error', message: (e as Error).message }) },
    )
    return () => {
      live = false
    }
  }, [])

  const test = async () => {
    if (busy.current) return
    busy.current = true
    setSending(true)
    try {
      const r = await sendDigest('test')
      if (r.sent) message.success(`Đã gửi thử tới ${r.recipients} email`)
      else message.warning(r.reason === null ? 'Chưa gửi được email' : NOT_SENT[r.reason])
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      busy.current = false
      setSending(false)
    }
  }

  const ready = check.state === 'ready' && check.configured
  return (
    <div
      role="status"
      aria-label="Trạng thái email cảnh báo"
      style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: space.md }}
    >
      <span style={{ display: 'inline-flex', alignItems: 'center' }}>
        {check.state === 'loading' && <StatusPill tone="off">Đang kiểm tra</StatusPill>}
        {check.state === 'error' && (
          <>
            <StatusPill tone="warn">Không kiểm tra được</StatusPill>
            <InfoTip text={check.message} />
          </>
        )}
        {check.state === 'ready' && check.configured && <StatusPill tone="ok">Đã cấu hình</StatusPill>}
        {check.state === 'ready' && !check.configured && (
          <>
            <StatusPill tone="warn">Chưa cấu hình</StatusPill>
            <InfoTip text={`Thiếu ${check.missing.join(', ')}. Hướng dẫn trong supabase/README.md.`} />
          </>
        )}
      </span>
      <span style={{ color: palette.textSecondary }}>Gửi hằng ngày: {digestEnabled ? 'Bật' : 'Tắt'}</span>
      <span style={{ color: palette.textSecondary }}>{recipients} email nhận</span>
      <Button disabled={!ready || recipients === 0} loading={sending} onClick={() => void test()}>Gửi thử</Button>
    </div>
  )
}
