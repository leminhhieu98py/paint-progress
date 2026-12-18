import { screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RP_MATERIALS, RP_STOCK } from '../../../domain/goithau/__fixtures__/dailyRp'
import { materialPlans } from '../../../domain/goithau/paint'
import { materialTableRows } from '../../../domain/goithau/stock'
import { renderApp } from '../../../test/renderApp'
import { setViewport } from '../../../test/viewport'
import { MaterialTable } from './MaterialTable'

const ROWS = materialTableRows(RP_MATERIALS, RP_STOCK, materialPlans(RP_MATERIALS, new Map([['m-01', 59]]), false))
const ADMIN_ROWS = materialTableRows(RP_MATERIALS, RP_STOCK, materialPlans(RP_MATERIALS, new Map([['m-01', 59]]), true))

const card = () => screen.getByRole('heading', { name: 'Bảng vật tư' }).closest('section') as HTMLElement
const headers = () => [...card().querySelectorAll('.ant-table-thead th')].map((th) => th.textContent)
const firstRow = () => card().querySelector('.ant-table-tbody > tr.ant-table-row') as HTMLElement

let restore: () => void = () => {}
beforeEach(() => {
  restore = setViewport(1280)
})
afterEach(() => restore())

describe('MaterialTable («Bảng vật tư», R8-VT-2)', () => {
  it('in the Vật tư tab: filters above, bordered, the admin split columns only with isAdmin', () => {
    const { unmount } = renderApp(<MaterialTable rows={ADMIN_ROWS} isAdmin />)
    expect(screen.getByRole('search')).toBeInTheDocument()
    expect(card().querySelector('.ant-table-bordered')).not.toBeNull()
    expect(headers()).toContain('Tính theo định mức')
    expect(headers()).toContain('PMC chốt')
    unmount()
    renderApp(<MaterialTable rows={ROWS} isAdmin={false} />)
    expect(headers()).not.toContain('Tính theo định mức')
    expect(headers()).not.toContain('PMC chốt')
  })

  it('read-only (Tổng quan): no filter bar, one line per row, the whole name, an in-card scroll', () => {
    renderApp(<MaterialTable rows={ROWS} isAdmin={false} readOnly />)
    expect(screen.queryByRole('search')).toBeNull()
    expect(screen.queryByRole('textbox', { name: 'Tìm vật tư' })).toBeNull()
    expect(headers()).toEqual([
      'Tên vật tư', 'ĐVT', 'Nhóm vật tư', 'PMC dự kiến cấp', 'Đã nhận', '% đã nhận', 'Đã xuất', 'Tồn kho',
      'SL còn phải cấp', 'Trạng thái',
    ])
    expect((card().querySelector('.ant-table-content table') as HTMLElement).style.width).toBe('max-content')
    const name = firstRow().querySelector('td') as HTMLElement
    expect(name).toHaveTextContent('Interzinc 52E, Grey')
    expect(name.querySelector('[title]')).toBeNull()
    for (const td of firstRow().querySelectorAll('td')) expect(td).toHaveStyle({ whiteSpace: 'nowrap' })
  })

  it('says so when the package has no material', () => {
    renderApp(<MaterialTable rows={[]} isAdmin={false} />)
    expect(screen.getByText('Chưa có vật tư nào')).toBeInTheDocument()
    expect(screen.queryByRole('search')).toBeNull()
  })
})
