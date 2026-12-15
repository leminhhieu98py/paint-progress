import { Alert, App, Button, Input, Switch, Table } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { IconAction } from '../../../components/IconAction'
import { loadingEmpty } from '../../../components/tableEmpty'
import { listAlertRecipients, saveSettings, setAlertRecipients } from '../../../lib/vattuApi'
import { palette, space } from '../../../theme'
import { DigestStatus } from './DigestStatus'

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const MAX_RECIPIENTS = 20

/**
 * Email cảnh báo (VT-MAIL, B4): who receives the daily alert email, and
 * whether it is sent. The list is replaced as a whole on every change;
 * nobody is deleted on the server, only no longer sent to.
 */
export function EmailSection({ digestEnabled, onSettingsChanged }: {
  digestEnabled: boolean
  onSettingsChanged: () => Promise<unknown>
}) {
  const { message } = App.useApp()
  const [emails, setEmails] = useState<string[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [text, setText] = useState('')
  const [inputError, setInputError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const writing = useRef(false)

  useEffect(() => {
    let live = true
    listAlertRecipients().then(
      (list) => { if (live) setEmails(list) },
      (e: unknown) => { if (live) setLoadError((e as Error).message) },
    )
    return () => {
      live = false
    }
  }, [version])

  const write = async (next: string[], success: string): Promise<boolean> => {
    if (writing.current) return false
    writing.current = true
    setBusy(true)
    try {
      await setAlertRecipients(next)
      message.success(success)
      return true
    } catch (e) {
      message.error((e as Error).message)
      return false
    } finally {
      writing.current = false
      setBusy(false)
      setVersion((v) => v + 1)
    }
  }

  const add = async () => {
    const email = text.trim()
    const list = emails ?? []
    if (email === '') return
    if (!EMAIL.test(email)) return setInputError(`Email không hợp lệ: ${email}`)
    if (list.some((e) => e.toLowerCase() === email.toLowerCase())) return setInputError(`Email đã có: ${email}`)
    if (list.length >= MAX_RECIPIENTS) return setInputError('Tối đa 20 email')
    setInputError(null)
    if (await write([...list, email], `Đã thêm ${email}`)) setText('')
  }

  const toggle = async (on: boolean) => {
    setBusy(true)
    try {
      await saveSettings({ digestEnabled: on })
      message.success(on ? 'Đã bật email cảnh báo' : 'Đã tắt email cảnh báo')
      await onSettingsChanged()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (loadError !== null) return <Alert type="error" showIcon message="Không tải được danh sách email" description={loadError} />

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: space.md, maxWidth: 640 }}>
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm }}>
        <Switch aria-label="Gửi email cảnh báo hằng ngày" checked={digestEnabled} loading={busy} onChange={(on) => void toggle(on)} />
        <span aria-hidden>Gửi email cảnh báo hằng ngày</span>
      </label>
      <DigestStatus digestEnabled={digestEnabled} recipients={emails?.length ?? 0} />
      <div style={{ display: 'flex', gap: space.sm, alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 auto', maxWidth: 360 }}>
          <Input
            aria-label="Email nhận cảnh báo"
            placeholder="ten@congty.vn"
            status={inputError ? 'error' : undefined}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setInputError(null)
            }}
            onPressEnter={() => void add()}
          />
          {inputError !== null && <div role="alert" style={{ color: palette.error, marginTop: space.xs }}>{inputError}</div>}
        </div>
        <Button type="primary" disabled={text.trim() === '' || busy} onClick={() => void add()}>Thêm email</Button>
      </div>
      <Table<{ email: string }>
        rowKey="email"
        loading={emails === null}
        dataSource={(emails ?? []).map((email) => ({ email }))}
        pagination={false}
        locale={{ emptyText: loadingEmpty(emails === null, 'Chưa có email nào') }}
        columns={[
          { title: 'Email', dataIndex: 'email' },
          {
            title: 'Thao tác',
            key: 'actions',
            align: 'center',
            width: 100,
            render: (_v, { email }) => (
              <IconAction
                verb="delete"
                label={`Bỏ ${email}`}
                disabled={busy}
                onClick={() => void write((emails ?? []).filter((e) => e !== email), `Đã bỏ ${email}`)}
              />
            ),
          },
        ]}
      />
    </div>
  )
}
