import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DAILY_RP, RP_PLAN_ZONES } from '../../../domain/goithau/__fixtures__/dailyRp'
import { renderApp } from '../../../test/renderApp'
import { PlanListCard } from './PlanListCard'
import { planListRows } from './planView'

const ROWS = planListRows(RP_PLAN_ZONES, DAILY_RP.zones, DAILY_RP.states, DAILY_RP.steps, { 'pz-a': '#eb2f96' })

describe('PlanListCard (R8-PROG-1 d)', () => {
  it('lists each plan zone: dot, name, step, dates, done / plan m², % -- and a row opens it', async () => {
    const onOpen = vi.fn()
    renderApp(<PlanListCard rows={ROWS} onOpen={onOpen} />)
    const card = within(screen.getByTestId('gt-plan-list'))
    expect(card.getByRole('heading', { name: 'Kế hoạch' })).toBeInTheDocument()
    const row = card.getByRole('button', { name: /Khu A/ })
    expect(within(row).getByText('Lớp 3')).toBeInTheDocument()
    expect(within(row).getByText('12/12 – 16/12')).toBeInTheDocument()
    expect(within(row).getByText('200,00 / 400,00 m²')).toBeInTheDocument()
    expect(within(row).getByText('50,00%')).toBeInTheDocument()
    expect(row.querySelector('[data-color="#eb2f96"]')).not.toBeNull()
    await userEvent.click(row)
    expect(onOpen).toHaveBeenCalledWith(ROWS[0])
  })

  it('says «Chưa có zone kế hoạch» with none', () => {
    renderApp(<PlanListCard rows={[]} onOpen={() => {}} />)
    expect(within(screen.getByTestId('gt-plan-list')).getByText('Chưa có zone kế hoạch')).toBeInTheDocument()
  })
})
