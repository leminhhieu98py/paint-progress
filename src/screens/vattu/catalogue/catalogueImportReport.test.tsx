import { screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CatalogueRow } from '../../../domain/vattu/imports/types'
import { renderApp } from '../../../test/renderApp'
import { catalogueSpec } from '../imports/catalogueImport'
import { useImageUploadProgress } from './catalogueImportReport'

const api = vi.hoisted(() => ({ importMaterials: vi.fn(), uploadVattuFile: vi.fn(), setMaterialImages: vi.fn() }))
vi.mock('../../../lib/vattuApi', () => ({ ...api, materialImagePath: (id: string) => `materials/${id}.jpg` }))
vi.mock('../../../lib/vattu/image', () => ({ resizeToJpeg: async () => new Blob(['jpg']) }))

function Probe() {
  useImageUploadProgress()
  return null
}

const row: CatalogueRow = {
  row: 2, code: 'A', name: 'A', grp: 'VTTH', unit: 'Cái', unitPrice: null, warnThreshold: null, spec: null, active: null,
  batchTracked: null, image: { sheetName: 'DIM_Vattu', row: 2, col: 5, extension: 'png', data: new Uint8Array([1]) },
}

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset()
})

describe('useImageUploadProgress (M-4)', () => {
  it('says "Đang tải ảnh N/M" while a catalogue import uploads its images, and nothing after', async () => {
    let finish: () => void = () => {}
    api.importMaterials.mockResolvedValue({ logId: 'l', summary: {}, ids: { a: 'id-a' } })
    api.uploadVattuFile.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))
    api.setMaterialImages.mockResolvedValue(1)
    renderApp(<Probe />)
    const commit = catalogueSpec.commit({
      rows: [row], mode: null, mapping: {}, options: {}, fileName: 'f.xlsx', summary: {}, workbook: { sheets: [], images: [] },
    })
    expect(await screen.findByText('Đang tải ảnh 0/1')).toBeInTheDocument()
    finish()
    await commit
    // Gone: the notice leaves (jsdom never ends antd's leave motion, so its class says so).
    await waitFor(() => expect(screen.getByText('Đang tải ảnh 1/1').closest('.ant-message-notice-wrapper'))
      .toHaveClass('ant-message-move-up-leave'))
  })
})
