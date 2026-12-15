import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP, RP_MATERIALS, RP_PAINT_SYSTEMS } from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import { buildItemTree, leafNodes } from '../../../domain/goithau/tree'
import type { GtMaterial, GtPaintSystem, GtStep } from '../../../domain/goithau/types'
import { renderApp } from '../../../test/renderApp'
import { chooseOption, optionTitles } from '../../../test/select'
import { PaintSystemModal } from './PaintSystemModal'

const savePaintSystem = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/goithauApi/materials', () => ({ savePaintSystem: (input: unknown) => savePaintSystem(input) }))

const onClose = vi.fn()
const onSaved = vi.fn()
const struct = leafNodes(buildItemTree(DAILY_RP.items)).find((n) => n.item.id === 'it-struct')!
const step = (id: string) => DAILY_RP.steps.find((s) => s.id === id) as GtStep
const system = (stepId: string) => RP_PAINT_SYSTEMS.find((s) => s.stepId === stepId) as GtPaintSystem

function renderModal(stepId: string, sys: GtPaintSystem | null, materials: GtMaterial[] = RP_MATERIALS) {
  return renderApp(
    <PaintSystemModal
      open
      node={struct}
      step={step(stepId)}
      system={sys}
      materials={materials}
      packageNormPct={10}
      onClose={onClose}
      onSaved={onSaved}
    />,
  )
}

const dialog = () => screen.getByRole('dialog')
const num = (name: string) => within(dialog()).getByRole('spinbutton', { name })
const save = () => userEvent.click(within(dialog()).getByRole('button', { name: 'Lưu' }))
async function retype(name: string, text: string) {
  await userEvent.clear(num(name))
  if (text !== '') await userEvent.type(num(name), text)
}

beforeEach(() => {
  savePaintSystem.mockReset()
  savePaintSystem.mockResolvedValue('ps-new')
  onClose.mockReset()
  onSaved.mockReset()
})

describe('PaintSystemModal (GT-PS-1)', () => {
  it('is titled by the leaf and the step, and opens on the stored system', () => {
    renderModal('st-s1', system('st-s1'))
    expect(within(dialog()).getByText('Hệ sơn · 1.1.1 Structure · Lớp 1')).toBeInTheDocument()
    expect(within(dialog()).getByTitle('Interzinc 52E, Grey')).toBeInTheDocument()
    expect(within(dialog()).getByTitle('Theo sơn (GTA220)')).toBeInTheDocument()
    expect(num('NDFT (µm)')).toHaveValue('85,00')
    expect(num('VS (%)')).toHaveValue('65,00')
    expect(num('Hệ số hao hụt LF (%)')).toHaveValue('50,00')
    expect(num('Hệ số (%)')).toHaveValue('25,00')
    expect(num('Định mức thinner (%)')).toHaveValue('')
    expect(num('Định mức thinner (%)')).toHaveAttribute('placeholder', 'Theo gói (10)')
  })

  it('offers the active paints only, and «Theo sơn» and the thinners for the thinner', async () => {
    const materials = RP_MATERIALS.map((m) => (m.id === 'm-12' ? { ...m, active: false } : m))
    renderModal('st-s5', null, materials)
    // No paint yet: the paint's thinner is none.
    expect(within(dialog()).getByTitle('Theo sơn (-)')).toBeInTheDocument()
    const paints = await optionTitles('Sơn')
    expect(paints).toHaveLength(11)
    expect(paints).not.toContain('Interthane 990 – Signal Green RAL 6032')
    expect(paints).not.toContain('GTA220')
    await chooseOption('Sơn', 'Intergard 251, Grey')
    expect(await optionTitles('Thinner')).toEqual(['Theo sơn (GTA220)', 'GTA220', 'GTA007', 'GTA713'])
  })

  it('declares a system for a step without one, the coefficient 100 by default', async () => {
    renderModal('st-s5', null)
    expect(num('Hệ số (%)')).toHaveValue('100,00')
    await chooseOption('Sơn', 'Interthane 990, Signal Yellow Ral 1003')
    await chooseOption('Thinner', 'GTA007')
    await retype('NDFT (µm)', '60')
    await retype('VS (%)', '57')
    await retype('Hệ số hao hụt LF (%)', '55,5')
    await retype('Định mức thinner (%)', '12')
    await save()
    await waitFor(() => expect(savePaintSystem).toHaveBeenCalledWith({
      stepId: 'st-s5', paintId: 'm-04', thinnerId: 'm-15', ndftUm: 60, vsPct: 57, lfPct: 55.5, coefPct: 100, thinnerNormPct: 12,
    }))
    expect(await screen.findByText('Đã lưu hệ sơn')).toBeInTheDocument()
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('saves the stored system again with «Theo sơn» and «Theo gói» as nulls', async () => {
    renderModal('st-s1', system('st-s1'))
    await save()
    await waitFor(() => expect(savePaintSystem).toHaveBeenCalledWith({
      stepId: 'st-s1', paintId: 'm-01', thinnerId: null, ndftUm: 85, vsPct: 65, lfPct: 50, coefPct: 25, thinnerNormPct: null,
    }))
  })

  it('names every figure the server would refuse beside its field, asking it nothing', async () => {
    renderModal('st-s5', null)
    await retype('NDFT (µm)', '0')
    await retype('VS (%)', '120')
    await retype('Hệ số hao hụt LF (%)', '100')
    await retype('Hệ số (%)', '1200')
    await retype('Định mức thinner (%)', '101')
    await save()
    for (const msg of [GT_MSG.paintRequired, GT_MSG.ndftInvalid, GT_MSG.vsInvalid, GT_MSG.lfInvalid, GT_MSG.coefInvalid,
      GT_MSG.thinnerNormInvalid]) {
      expect(within(dialog()).getByText(msg)).toBeInTheDocument()
    }
    expect(savePaintSystem).not.toHaveBeenCalled()
  })

  it('shows the server\'s refusal at the top and stays open', async () => {
    savePaintSystem.mockRejectedValue(new Error(GT_MSG.paintSystemPaintLocked('Interzinc 52E, Grey')))
    renderModal('st-s1', system('st-s1'))
    await chooseOption('Sơn', 'Intergard 251, Grey')
    await save()
    expect(await within(dialog()).findByText('Lớp này đã có phiếu xuất sơn «Interzinc 52E, Grey», không đổi sơn được'))
      .toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
  })
})
