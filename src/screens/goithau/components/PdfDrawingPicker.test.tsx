import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { chooseOption, optionTitles } from '../../../test/select'
import { PdfDrawingPicker, type PickedDrawing } from './PdfDrawingPicker'

const pdf = vi.hoisted(() => ({ pdfPageCount: vi.fn(), renderPdfPage: vi.fn() }))
vi.mock('../../../lib/pdfToPng', () => ({
  pdfPageCount: (file: File) => pdf.pdfPageCount(file),
  renderPdfPage: (file: File, page: number) => pdf.renderPdfPage(file, page),
}))

const changes: Array<PickedDrawing | null> = []

function Harness({ initial = null }: { initial?: PickedDrawing | null }) {
  const [value, setValue] = useState<PickedDrawing | null>(initial)
  return (
    <PdfDrawingPicker
      value={value}
      onChange={(v) => {
        changes.push(v)
        setValue(v)
      }}
    />
  )
}

const fileInput = () => document.querySelector('input[type="file"]') as HTMLInputElement

beforeEach(() => {
  changes.length = 0
  pdf.pdfPageCount.mockReset()
  pdf.renderPdfPage.mockReset()
})

describe('PdfDrawingPicker', () => {
  it('takes a PDF, PNG or JPG', () => {
    render(<Harness />)
    expect(fileInput()).toHaveAttribute('accept', '.pdf,.png,.jpg,.jpeg')
    expect(screen.getByRole('button', { name: 'Chọn tệp' })).toBeInTheDocument()
  })

  it('reads a PDF\'s page count and offers a page when it has several', async () => {
    pdf.pdfPageCount.mockResolvedValue(3)
    render(<Harness />)
    const file = new File(['%PDF'], 'BB1-A01.pdf', { type: 'application/pdf' })
    await userEvent.upload(fileInput(), file)

    await waitFor(() => expect(changes.at(-1)).toEqual({ file, page: 1, pages: 3 }))
    expect(await optionTitles('Trang')).toEqual(['Trang 1', 'Trang 2', 'Trang 3'])
    await chooseOption('Trang', 'Trang 2')
    expect(changes.at(-1)).toEqual({ file, page: 2, pages: 3 })
    expect(screen.getByText('Đang dùng: BB1-A01.pdf (trang 2)')).toBeInTheDocument()
  })

  it('offers no page for a one-page PDF', async () => {
    pdf.pdfPageCount.mockResolvedValue(1)
    render(<Harness />)
    const file = new File(['%PDF'], 'A.pdf', { type: 'application/pdf' })
    await userEvent.upload(fileInput(), file)
    await waitFor(() => expect(changes.at(-1)).toEqual({ file, page: 1, pages: 1 }))
    expect(screen.queryByRole('combobox', { name: 'Trang' })).toBeNull()
    expect(screen.getByText('Đang dùng: A.pdf')).toBeInTheDocument()
  })

  it('takes an image as one page without reading it as a PDF', async () => {
    render(<Harness />)
    const file = new File(['jpg'], 'anh.jpg', { type: 'image/jpeg' })
    await userEvent.upload(fileInput(), file)
    await waitFor(() => expect(changes.at(-1)).toEqual({ file, page: 1, pages: 1 }))
    expect(pdf.pdfPageCount).not.toHaveBeenCalled()
    expect(screen.getByText('Đang dùng: anh.jpg')).toBeInTheDocument()
  })

  it('says when a PDF cannot be read and keeps nothing', async () => {
    pdf.pdfPageCount.mockRejectedValue(new Error('Invalid PDF'))
    render(<Harness />)
    await userEvent.upload(fileInput(), new File(['x'], 'hong.pdf', { type: 'application/pdf' }))
    expect(await screen.findByText('Không đọc được file PDF này')).toBeInTheDocument()
    expect(changes.at(-1)).toBeNull()
    expect(screen.queryByText(/Đang dùng/)).toBeNull()
  })
  it('keeps the latest file when an earlier PDF finishes reading after it', async () => {
    let finish: (pages: number) => void = () => {}
    pdf.pdfPageCount.mockImplementationOnce(() => new Promise<number>((resolve) => { finish = resolve }))
    render(<Harness />)
    await userEvent.upload(fileInput(), new File(['%PDF'], 'cham.pdf', { type: 'application/pdf' }))
    const image = new File(['jpg'], 'anh.jpg', { type: 'image/jpeg' })
    await userEvent.upload(fileInput(), image)
    await waitFor(() => expect(changes.at(-1)).toEqual({ file: image, page: 1, pages: 1 }))
    finish(4)
    await new Promise((r) => setTimeout(r, 0))
    expect(changes.at(-1)).toEqual({ file: image, page: 1, pages: 1 })
    expect(screen.getByText('Đang dùng: anh.jpg')).toBeInTheDocument()
  })

  it('does not report an earlier PDF\'s read failure over a later file', async () => {
    let fail: (e: Error) => void = () => {}
    pdf.pdfPageCount.mockImplementationOnce(() => new Promise<number>((_resolve, reject) => { fail = reject }))
    render(<Harness />)
    await userEvent.upload(fileInput(), new File(['x'], 'hong.pdf', { type: 'application/pdf' }))
    const image = new File(['png'], 'b.png', { type: 'image/png' })
    await userEvent.upload(fileInput(), image)
    fail(new Error('Invalid PDF'))
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByText('Không đọc được file PDF này')).toBeNull()
    expect(changes.at(-1)).toEqual({ file: image, page: 1, pages: 1 })
  })
})
