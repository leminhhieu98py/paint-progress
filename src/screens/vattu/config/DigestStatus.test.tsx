import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DigestSendResult, DigestStatus as Status } from '../../../lib/vattuApi'
import { renderApp } from '../../../test/renderApp'
import { DigestStatus } from './DigestStatus'

const api = vi.hoisted(() => ({ getDigestStatus: vi.fn(), sendDigest: vi.fn() }))
vi.mock('../../../lib/vattuApi', () => api)

const READY: Status = { configured: true, missing: [], digestEnabled: true, recipients: 2 }
const sent = (over: Partial<DigestSendResult> = {}): DigestSendResult => ({ sent: true, reason: null, recipients: 2, ...over })

const status = () => screen.getByRole('status', { name: 'Trạng thái email cảnh báo' })
// The loading icon lingers in the name while it animates out.
const testButton = () => screen.getByRole('button', { name: /Gửi thử$/ })

beforeEach(() => {
  api.getDigestStatus.mockReset().mockResolvedValue(READY)
  api.sendDigest.mockReset().mockResolvedValue(sent())
})

describe('DigestStatus (VT-MAIL)', () => {
  it('shows a configured setup, the daily switch and the recipients count', async () => {
    renderApp(<DigestStatus digestEnabled recipients={2} />)
    expect(await screen.findByText('Đã cấu hình')).toBeInTheDocument()
    expect(status()).toHaveTextContent('Đã cấu hình')
    expect(status()).not.toHaveTextContent('email nhận')
    expect(screen.getByText('Gửi hằng ngày: Bật')).toBeInTheDocument()
    expect(screen.getByText('2 email nhận')).toBeInTheDocument()
    expect(testButton()).toBeEnabled()
  })

  it('says "Chưa cấu hình" with the missing secrets in the tooltip, and cannot test', async () => {
    api.getDigestStatus.mockResolvedValue({ ...READY, configured: false, missing: ['RESEND_API_KEY', 'VT_DIGEST_FROM'] })
    renderApp(<DigestStatus digestEnabled={false} recipients={0} />)
    expect(await screen.findByText('Chưa cấu hình')).toBeInTheDocument()
    expect(screen.getByLabelText('Thiếu RESEND_API_KEY, VT_DIGEST_FROM. Hướng dẫn trong supabase/README.md.')).toBeInTheDocument()
    expect(status()).toHaveTextContent('Chưa cấu hình')
    expect(screen.getByText('Gửi hằng ngày: Tắt')).toBeInTheDocument()
    expect(screen.getByText('0 email nhận')).toBeInTheDocument()
    expect(testButton()).toBeDisabled()
  })

  it('cannot test without a recipient even when configured', async () => {
    renderApp(<DigestStatus digestEnabled recipients={0} />)
    await screen.findByText('Đã cấu hình')
    expect(testButton()).toBeDisabled()
  })

  it('says it could not check, and why, when the function is not reachable', async () => {
    api.getDigestStatus.mockRejectedValue(new Error('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.'))
    renderApp(<DigestStatus digestEnabled recipients={1} />)
    expect(await screen.findByText('Không kiểm tra được')).toBeInTheDocument()
    expect(screen.getByLabelText('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.')).toBeInTheDocument()
    expect(testButton()).toBeDisabled()
  })

  it('"Gửi thử" sends the test digest and says to how many', async () => {
    renderApp(<DigestStatus digestEnabled={false} recipients={2} />)
    await screen.findByText('Đã cấu hình')
    await userEvent.click(testButton())
    await waitFor(() => expect(api.sendDigest).toHaveBeenCalledWith('test'))
    expect(await screen.findByText('Đã gửi thử tới 2 email')).toBeInTheDocument()
  })

  it('says why nothing was sent, and shows a failure as the server words it', async () => {
    api.sendDigest.mockResolvedValueOnce(sent({ sent: false, reason: 'not_configured', recipients: 2 }))
    renderApp(<DigestStatus digestEnabled recipients={2} />)
    await screen.findByText('Đã cấu hình')
    await userEvent.click(testButton())
    expect(await screen.findByText('Email chưa cấu hình, chưa gửi')).toBeInTheDocument()
    await waitFor(() => expect(testButton()).toBeEnabled())
    api.sendDigest.mockRejectedValueOnce(new Error('Không gửi được email. Kiểm tra RESEND_API_KEY và địa chỉ gửi VT_DIGEST_FROM.'))
    await userEvent.click(testButton())
    expect(await screen.findByText('Không gửi được email. Kiểm tra RESEND_API_KEY và địa chỉ gửi VT_DIGEST_FROM.')).toBeInTheDocument()
  })
})
