import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeckLayout } from '../../../domain/types'
import { renderApp } from '../../../test/renderApp'
import { LayoutUploadModal } from './LayoutUploadModal'

const pdfPageCount = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/pdfToPng', () => ({ pdfPageCount: (f: File) => pdfPageCount(f), PDF_RENDER_WIDTH: 2000 }))

const LAYOUT: DeckLayout = {
  id: 'L1', deckId: 'd1', seq: 1, name: 'Mặt trên',
  imagePath: 'p1/d1/L1.png', imageW: 2000, imageH: 1400, drawingName: 'tren.pdf', drawingPage: null,
  totalQty: 1000, qtyMode: 'area', gsEdit: false, gsCeilingQty: null,
}
const pdf = () => new File(['%PDF-1.4'], 'moi.pdf', { type: 'application/pdf' })
const onSubmit = vi.fn()

beforeEach(() => {
  pdfPageCount.mockReset()
  onSubmit.mockReset()
})

const renderModal = () => renderApp(
  <LayoutUploadModal layout={LAYOUT} busy={false} error={null} onCancel={() => {}} onSubmit={onSubmit} />,
)

describe('LayoutUploadModal', () => {
  it('takes PDFs and nothing else', () => {
    renderModal()
    expect(screen.getByLabelText('Bản vẽ (PDF)')).toHaveAttribute('accept', 'application/pdf')
  })

  it('asks which page of a multi-page PDF to take, and hands that page on', async () => {
    pdfPageCount.mockResolvedValue(3)
    renderModal()
    await userEvent.upload(screen.getByLabelText('Bản vẽ (PDF)'), pdf())
    expect(await screen.findByText('Tệp có 3 trang')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Trang'), '{Backspace}2')
    await userEvent.click(screen.getByRole('button', { name: 'Tải lên' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ file: expect.any(File), page: 2, pages: 3 }))
  })

  it('keeps the page whole when a comma is typed in it', async () => {
    pdfPageCount.mockResolvedValue(30)
    renderModal()
    await userEvent.upload(screen.getByLabelText('Bản vẽ (PDF)'), pdf())
    await screen.findByText('Tệp có 30 trang')
    await userEvent.type(screen.getByLabelText('Trang'), '{Backspace}2,5')
    await userEvent.click(screen.getByRole('button', { name: 'Tải lên' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ file: expect.any(File), page: 2, pages: 30 }))
  })

  it('says so when the file cannot be read as a PDF', async () => {
    pdfPageCount.mockRejectedValue(new Error('bad pdf'))
    renderModal()
    await userEvent.upload(screen.getByLabelText('Bản vẽ (PDF)'), pdf())
    expect(await screen.findByText('Không đọc được tệp PDF này. Chọn tệp khác.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tải lên' })).toBeDisabled()
  })
})
