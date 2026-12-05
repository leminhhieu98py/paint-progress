import { FunctionsHttpError } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builder } from '../../test/supabaseBuilder'
import { NO_PERMISSION } from './shared'
import {
  getDigestStatus, getSettings, listAlertRecipients, saveSettings, sendDigest, setAlertRecipients,
} from './settings'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
const invoke = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from, rpc, functions: { invoke } } }))

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
  invoke.mockReset()
})

describe('getSettings', () => {
  it('reads the single row in camelCase', async () => {
    const b = builder({
      data: {
        default_lead_days: 50, batch_warn_days: 100, shortage_warn_days: 30, ycxk_warn_days: 20, digest_enabled: true,
        opening_date: '2026-12-01', history_note: 'Ghi chú',
      },
    })
    from.mockReturnValue(b)
    expect(await getSettings()).toEqual({
      defaultLeadDays: 50, batchWarnDays: 100, shortageWarnDays: 30, ycxkWarnDays: 20, digestEnabled: true,
      openingDate: '2026-12-01', historyNote: 'Ghi chú',
    })
    expect(from).toHaveBeenCalledWith('vt_settings')
    expect(b.eq).toHaveBeenCalledWith('id', 1)
    expect(b.maybeSingle).toHaveBeenCalled()
  })

  it('falls back to the table defaults when no row is visible', async () => {
    from.mockReturnValue(builder({ data: null }))
    expect(await getSettings()).toEqual({
      defaultLeadDays: 50, batchWarnDays: 100, shortageWarnDays: 30, ycxkWarnDays: 30, digestEnabled: false,
      openingDate: null, historyNote: null,
    })
  })

  it('throws the error', async () => {
    from.mockReturnValue(builder({ error: { message: 'boom' } }))
    await expect(getSettings()).rejects.toThrow('boom')
  })
})

describe('saveSettings', () => {
  it('sends only the keys given, in snake_case', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await saveSettings({ batchWarnDays: 90, openingDate: null, digestEnabled: true })
    expect(rpc).toHaveBeenCalledWith('vt_save_settings', { p: { batch_warn_days: 90, opening_date: null, digest_enabled: true } })
  })

  it('maps every key', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await saveSettings({
      defaultLeadDays: 1, batchWarnDays: 2, shortageWarnDays: 3, ycxkWarnDays: 4, digestEnabled: false,
      openingDate: '2026-12-01', historyNote: 'x',
    })
    expect(rpc.mock.calls[0][1]).toEqual({
      p: {
        default_lead_days: 1, batch_warn_days: 2, shortage_warn_days: 3, ycxk_warn_days: 4, digest_enabled: false,
        opening_date: '2026-12-01', history_note: 'x',
      },
    })
  })

  it('42501 → NO_PERMISSION, P0001 passes through', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function vt_save_settings' } })
    await expect(saveSettings({ batchWarnDays: 1 })).rejects.toThrow(NO_PERMISSION)
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Giá trị ngoài khoảng cho phép: batch_warn_days' } })
    await expect(saveSettings({ batchWarnDays: 0 })).rejects.toThrow('Giá trị ngoài khoảng cho phép: batch_warn_days')
  })
})

describe('alert recipients', () => {
  it('lists the active emails, paged by id', async () => {
    const b = builder({ data: [{ id: 'r1', email: 'a@x.vn' }, { id: 'r2', email: 'b@x.vn' }] })
    from.mockReturnValue(b)
    expect(await listAlertRecipients()).toEqual(['a@x.vn', 'b@x.vn'])
    expect(from).toHaveBeenCalledWith('vt_alert_recipients')
    expect(b.eq).toHaveBeenCalledWith('active', true)
    expect(b.order).toHaveBeenCalledWith('id', { ascending: true })
    expect(b.range).toHaveBeenCalledWith(0, 999)
  })

  it('replaces the list', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await setAlertRecipients(['a@x.vn'])
    expect(rpc).toHaveBeenCalledWith('vt_set_alert_recipients', { p_emails: ['a@x.vn'] })
  })
})

describe('digest', () => {
  it('asks vt-digest for its status', async () => {
    invoke.mockResolvedValue({ data: { configured: false, missing: ['RESEND_API_KEY'], digestEnabled: true, recipients: 2 }, error: null })
    expect(await getDigestStatus()).toEqual({ configured: false, missing: ['RESEND_API_KEY'], digestEnabled: true, recipients: 2 })
    expect(invoke).toHaveBeenCalledWith('vt-digest', { body: { action: 'status' } })
  })

  it('sends a test email', async () => {
    invoke.mockResolvedValue({ data: { sent: true, reason: null, recipients: 2 }, error: null })
    expect(await sendDigest('test')).toEqual({ sent: true, reason: null, recipients: 2 })
    expect(invoke).toHaveBeenCalledWith('vt-digest', { body: { action: 'test' } })
  })

  it('shows a 403 as NO_PERMISSION and another refusal by its body', async () => {
    invoke.mockResolvedValue({ data: null, error: new FunctionsHttpError(new Response('{"error":"forbidden"}', { status: 403 })) })
    await expect(getDigestStatus()).rejects.toThrow(NO_PERMISSION)
    invoke.mockResolvedValue({ data: null, error: new FunctionsHttpError(new Response('{"error":"Không gửi được email"}', { status: 500 })) })
    await expect(sendDigest('test')).rejects.toThrow('Không gửi được email')
  })

  it('reports a network failure', async () => {
    invoke.mockResolvedValue({ data: null, error: new Error('Failed to send a request to the Edge Function') })
    await expect(getDigestStatus()).rejects.toThrow('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.')
  })
})
