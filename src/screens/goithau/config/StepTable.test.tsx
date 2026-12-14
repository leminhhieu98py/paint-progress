import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_STEPS } from '../../../domain/goithau/defaults'
import type { StepDraft } from '../../../domain/goithau/types'
import { categoricalColor, palette } from '../../../theme'
import { StepTable } from './StepTable'

let latest: StepDraft[] = []

function Harness({ initial = DEFAULT_STEPS, locked = new Set<string>(), progressLocked = false }: {
  initial?: StepDraft[]
  locked?: Set<string>
  progressLocked?: boolean
}) {
  const [steps, setSteps] = useState<StepDraft[]>(initial)
  return (
    <StepTable
      value={steps}
      onChange={(next) => {
        latest = next
        setSteps(next)
      }}
      lockedStepIds={locked}
      progressLocked={progressLocked}
    />
  )
}

const rows = () => [...document.querySelectorAll('tbody tr.ant-table-row')] as HTMLElement[]
const total = () => screen.getByTestId('step-total')
const PERSISTED: StepDraft[] = [
  { id: 'st-1', name: 'Lớp 1', weight: 0.6, color: '#fadb14' },
  { id: 'st-2', name: 'Lớp 2', weight: 0.4, color: '#bfbfbf' },
]

beforeEach(() => {
  latest = []
})

describe('StepTable (GT-CFG-3)', () => {
  it('lists each step with its name, weight in % and colour, and the total', () => {
    render(<Harness />)
    const headers = [...document.querySelectorAll('thead th')].map((th) => th.textContent)
    expect(headers).toEqual(['Kéo để sắp xếp', 'Tên bước', 'Tỉ trọng (%)', 'Màu', 'Thao tác'])
    expect(screen.getAllByRole('textbox', { name: 'Tên bước' }).map((i) => (i as HTMLInputElement).value))
      .toEqual(['Lớp 1', 'Lớp 2', 'Lớp 3', 'Lớp 4', 'Final'])
    expect(screen.getByRole('spinbutton', { name: 'Tỉ trọng · Lớp 3' })).toHaveValue('35,00')
    expect(screen.getByRole('textbox', { name: 'Mã màu · Lớp 3' })).toHaveValue('#52c41a')
    expect(total()).toHaveTextContent('Tổng: 100,00%')
    expect(total()).not.toHaveStyle({ color: palette.warning })
  })

  it('shows the total in the warning colour when it is not 100%', async () => {
    render(<Harness />)
    const input = screen.getByRole('spinbutton', { name: 'Tỉ trọng · Lớp 1' })
    await userEvent.clear(input)
    await userEvent.type(input, '20')
    fireEvent.blur(input)
    expect(latest[0].weight).toBeCloseTo(0.2, 6)
    expect(total()).toHaveTextContent('Tổng: 95,00%')
    expect(total()).toHaveStyle({ color: palette.warning })
  })

  it('renames a step and adds one at the end with a free name and colour', async () => {
    render(<Harness />)
    const name = screen.getAllByRole('textbox', { name: 'Tên bước' })[4]
    await userEvent.clear(name)
    await userEvent.type(name, 'Hoàn thiện')
    expect(latest[4].name).toBe('Hoàn thiện')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bước' }))
    expect(latest).toHaveLength(6)
    expect(latest[5]).toMatchObject({ id: null, name: 'Lớp 5', weight: 0 })
    expect(DEFAULT_STEPS.map((s) => s.color.toLowerCase())).not.toContain(latest[5].color.toLowerCase())
  })

  it('deletes a step', async () => {
    render(<Harness />)
    await userEvent.click(within(rows()[1]).getByRole('button', { name: 'Xoá bước' }))
    expect(latest.map((s) => s.name)).toEqual(['Lớp 1', 'Lớp 3', 'Lớp 4', 'Final'])
  })

  it('offers no delete on a step that progress references', () => {
    render(<Harness initial={PERSISTED} locked={new Set(['st-1'])} />)
    expect(within(rows()[0]).queryByRole('button', { name: 'Xoá bước' })).toBeNull()
    expect(within(rows()[1]).getByRole('button', { name: 'Xoá bước' })).toBeInTheDocument()
  })

  it('reorders by dragging a row while the item has no progress', () => {
    render(<Harness initial={PERSISTED} />)
    expect(rows()[0]).toHaveAttribute('draggable', 'true')
    fireEvent.dragStart(rows()[1])
    fireEvent.dragOver(rows()[0])
    fireEvent.drop(rows()[0])
    expect(latest.map((s) => s.id)).toEqual(['st-2', 'st-1'])
  })

  it('keeps the order once the item has progress: no handle, no drag', () => {
    render(<Harness initial={PERSISTED} progressLocked />)
    const headers = [...document.querySelectorAll('thead th')].map((th) => th.textContent)
    expect(headers).not.toContain('Kéo để sắp xếp')
    expect(rows()[0]).not.toHaveAttribute('draggable', 'true')
    fireEvent.dragStart(rows()[1])
    fireEvent.drop(rows()[0])
    // No change was reported.
    expect(latest).toEqual([])
  })
  it('offers no new step once the item has the server\'s 20', () => {
    const twenty = Array.from({ length: 20 }, (_, i): StepDraft => (
      { id: null, name: `Bước ${i + 1}`, weight: i === 0 ? 1 : 0, color: categoricalColor(i) }))
    render(<Harness initial={twenty} />)
    expect(screen.queryByRole('button', { name: 'Thêm bước' })).toBeNull()
  })

  it('finds a free colour for the 20th step when the first 19 palette colours are taken', async () => {
    const nineteen = Array.from({ length: 19 }, (_, i): StepDraft => (
      { id: null, name: `Bước ${i + 1}`, weight: i === 0 ? 1 : 0, color: categoricalColor(i) }))
    render(<Harness initial={nineteen} />)
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bước' }))
    expect(latest).toHaveLength(20)
    const taken = nineteen.map((s) => s.color.toLowerCase())
    expect(taken).not.toContain(latest[19].color.toLowerCase())
    expect(latest[19].color).toMatch(/^#[0-9a-f]{6}$/)
  })
})
