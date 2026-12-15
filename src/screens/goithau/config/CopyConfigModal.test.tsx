import { screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DAILY_RP } from '../../../domain/goithau/__fixtures__/dailyRp'
import { renderApp } from '../../../test/renderApp'
import { CopyConfigModal } from './CopyConfigModal'

vi.mock('../../../lib/goithauApi/packages', () => ({
  listPackages: vi.fn().mockResolvedValue([]),
  copyConfig: vi.fn(),
}))

describe('CopyConfigModal (GT-PKG-3 extended)', () => {
  it('lists what is copied -- items, roles and settings, materials and paint systems -- and what is not', () => {
    renderApp(<CopyConfigModal open target={DAILY_RP.pkg} onClose={vi.fn()} onCopied={vi.fn()} />)
    const items = within(screen.getByRole('dialog')).getAllByRole('listitem').map((li) => li.textContent)
    expect(items).toEqual([
      'Sao chép hạng mục, tỉ trọng, loại, diện tích hạng mục theo % và các bước',
      'Sao chép vai trò nhân lực, số giờ mỗi ca, ngưỡng cảnh báo và định mức thinner',
      'Sao chép danh sách vật tư (không gồm kế hoạch) và hệ sơn',
      'Không sao chép bản vẽ, zone, kế hoạch và số liệu',
    ])
  })
})
