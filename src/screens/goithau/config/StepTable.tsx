import { HolderOutlined } from '@ant-design/icons'
import { Button, Input, InputNumber, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useRef, useState } from 'react'
import { ColorField } from '../../../components/ColorField'
import { IconAction } from '../../../components/IconAction'
import { viNumberInputProps } from '../../../components/viNumberInput'
import type { StepDraft } from '../../../domain/goithau/types'
import { formatPercent } from '../../../lib/format'
import { categoricalColor, palette, space, type, visuallyHidden } from '../../../theme'

const round2 = (n: number) => Math.round(n * 100) / 100
const round6 = (n: number) => Math.round(n * 1e6) / 1e6

/** The first «Lớp n» no step is called yet (case-insensitive, as the server compares). */
function freeName(steps: StepDraft[]): string {
  const taken = new Set(steps.map((s) => s.name.trim().toLowerCase()))
  let n = steps.length
  while (taken.has(`lớp ${n}`)) n += 1
  return `Lớp ${n}`
}

/** The server's limit of steps per item (gt_save_item step 9). */
const MAX_STEPS = 20

/**
 * The first app palette colour no step has yet (two steps may not share one).
 * The palette and its tints run out after a few laps; past those the search
 * stops and hands back the next colour in turn, which the dialog then names
 * as a clash -- never an endless loop.
 */
function freeColor(steps: StepDraft[]): string {
  const taken = new Set(steps.map((s) => s.color.toLowerCase()))
  for (let i = 0; i < 64; i += 1) {
    const color = categoricalColor(i).toLowerCase()
    if (!taken.has(color)) return color
  }
  return categoricalColor(steps.length).toLowerCase()
}

/**
 * A leaf's steps while its dialog is open (GT-CFG-3): name, weight in % and
 * colour per step, in the order the work is done. Rename, recolour and a
 * weight change are always allowed. A step that progress references cannot
 * be deleted (no delete on its row), and once the item has progress the
 * order is fixed (no handle, no drag; new steps go at the end). No new step
 * past the server's 20. The total
 * under the table turns amber while it is not 100%; the dialog says what is
 * wrong and the server decides.
 */
export function StepTable({ value, onChange, lockedStepIds, progressLocked }: {
  value: StepDraft[]
  onChange: (steps: StepDraft[]) => void
  lockedStepIds: Set<string>
  progressLocked: boolean
}) {
  // A hex being typed, by row, until it is a colour; dropped whenever rows move.
  const [hexDraft, setHexDraft] = useState<Record<number, string>>({})
  const dragging = useRef<number | null>(null)
  const reorderable = !progressLocked

  const patch = (index: number, change: Partial<StepDraft>) =>
    onChange(value.map((s, i) => (i === index ? { ...s, ...change } : s)))
  const replace = (next: StepDraft[]) => {
    setHexDraft({})
    onChange(next)
  }
  const move = (from: number, to: number) => {
    const next = [...value]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    replace(next)
  }

  const sum = value.reduce((s, step) => s + (Number.isFinite(step.weight) ? step.weight : 0), 0)
  const balanced = Math.abs(sum - 1) <= 0.000001

  const columns: ColumnsType<StepDraft & { key: number }> = [
    ...(reorderable ? [{
      title: <span style={visuallyHidden}>Kéo để sắp xếp</span>,
      key: 'handle',
      align: 'center' as const,
      width: 34,
      render: () => <HolderOutlined style={{ color: palette.iconMuted, cursor: 'grab' }} />,
    }] : []),
    {
      title: 'Tên bước',
      key: 'name',
      render: (_v, step, i) => (
        <Input aria-label="Tên bước" maxLength={100} value={step.name} onChange={(e) => patch(i, { name: e.target.value })} />
      ),
    },
    {
      title: 'Tỉ trọng (%)',
      key: 'weight',
      align: 'center',
      width: 140,
      render: (_v, step, i) => (
        <InputNumber
          aria-label={`Tỉ trọng · ${step.name}`}
          min={0}
          max={100}
          precision={2}
          {...viNumberInputProps}
          style={{ width: '100%' }}
          value={Number.isFinite(step.weight) ? round2(step.weight * 100) : null}
          // Emptied is not 0: the dialog then names the step whose weight is missing.
          onChange={(pct) => patch(i, { weight: pct === null ? Number.NaN : round6(pct / 100) })}
        />
      ),
    },
    {
      title: 'Màu',
      key: 'color',
      align: 'center',
      width: 200,
      render: (_v, step, i) => (
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <ColorField
            label={step.name}
            value={step.color}
            hex={hexDraft[i]}
            onColor={(color) => {
              setHexDraft((d) => {
                const { [i]: _typed, ...rest } = d
                return rest
              })
              patch(i, { color })
            }}
            onHex={(typed) => setHexDraft((d) => ({ ...d, [i]: typed }))}
          />
        </div>
      ),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      align: 'center',
      width: 90,
      render: (_v, step, i) => (step.id !== null && lockedStepIds.has(step.id) ? null : (
        <IconAction verb="delete" label="Xoá bước" danger onClick={() => replace(value.filter((_s, j) => j !== i))} />
      )),
    },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: space.sm }}>
      <Table<StepDraft & { key: number }>
        // By position: a draft is a new object after every keystroke, and its input must keep focus.
        dataSource={value.map((s, i) => ({ ...s, key: i }))}
        columns={columns}
        pagination={false}
        scroll={{ x: 'max-content' }}
        onRow={(_s, index) => ({
          draggable: reorderable,
          onDragStart: () => { dragging.current = reorderable ? (index ?? null) : null },
          // Without preventDefault the browser refuses the drop.
          onDragOver: (e: { preventDefault: () => void }) => e.preventDefault(),
          onDrop: () => {
            const from = dragging.current
            dragging.current = null
            const to = index ?? 0
            if (reorderable && from !== null && from !== to) move(from, to)
          },
        })}
      />
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: space.md }}>
        {value.length < MAX_STEPS ? (
          <Button
            onClick={() => replace([...value, { id: null, name: freeName(value), weight: 0, color: freeColor(value) }])}
          >
            Thêm bước
          </Button>
        ) : <span />}
        <span
          data-testid="step-total"
          style={{ ...type.bodyStrong, color: balanced ? palette.textSecondary : palette.warning }}
        >
          {`Tổng: ${formatPercent(sum)}`}
        </span>
      </div>
    </div>
  )
}
