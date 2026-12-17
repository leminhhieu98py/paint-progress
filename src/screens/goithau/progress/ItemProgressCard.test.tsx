import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DAILY_RP } from '../../../domain/goithau/__fixtures__/dailyRp'
import { derivePackage } from '../package/usePackageData'
import { renderApp } from '../../../test/renderApp'
import { ItemProgressCard } from './ItemProgressCard'

describe('ItemProgressCard (R8-PROG-1 a)', () => {
  it('lists every item by its tree label with its progress %, label left and % centred', () => {
    const { nodes, leaves } = derivePackage(DAILY_RP)
    renderApp(<ItemProgressCard nodes={nodes} leaves={leaves} />)
    const card = within(screen.getByTestId('gt-item-progress'))
    expect(card.getByRole('heading', { name: 'Tiến độ theo hạng mục' })).toBeInTheDocument()
    expect(card.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Hạng mục', 'Tiến độ'])
    const row = (name: RegExp) => card.getByRole('row', { name })
    expect(within(row(/^1 DailyRP/)).getByText('53,04%')).toBeInTheDocument()
    expect(within(row(/1\.1\.1 Structure/)).getByText('55,00%')).toBeInTheDocument()
    expect(within(row(/1\.2 Floor CD/)).getByText('54,00%')).toBeInTheDocument()
    const cells = within(row(/1\.2 Floor CD/)).getAllByRole('cell')
    expect(cells[0]).not.toHaveStyle({ textAlign: 'center' })
    expect(cells[1]).toHaveStyle({ textAlign: 'center' })
    expect(card.getAllByRole('row')).toHaveLength(1 + 5)
  })

  it('says so for a package without items', () => {
    renderApp(<ItemProgressCard nodes={[]} leaves={new Map()} />)
    expect(within(screen.getByTestId('gt-item-progress')).getByText('Chưa có hạng mục nào')).toBeInTheDocument()
  })
})
