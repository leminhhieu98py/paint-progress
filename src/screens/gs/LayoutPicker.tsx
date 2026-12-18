import { ConfigProvider, Segmented } from 'antd'
import type { DeckLayout } from '../../domain/types'
import { ALL_LAYOUTS } from './lastLayout'
import { layoutPickerTheme } from './layoutPickerTheme'

/**
 * The drawing chooser of a deck with several layouts (R8-SAN-9): each
 * layout's name in seq order, then «Tất cả». A Segmented, as the spec asks,
 * over FLT-07's Select (CR5-17). Nothing for a deck with one layout, which
 * is how a 4.1.0 deck keeps its 4.1.0 screen.
 *
 * Its own row scrolls sideways when the names do not fit a phone, so the
 * page itself never does.
 */
export function LayoutPicker({
  layouts, value, onChange, touch = false,
}: {
  layouts: readonly DeckLayout[]
  /** A layout id, or `ALL_LAYOUTS`. */
  value: string
  onChange: (pick: string) => void
  /** A phone: 48 px items (`layoutPickerTheme`). */
  touch?: boolean
}) {
  if (layouts.length < 2) return null
  const ordered = [...layouts].sort((a, b) => a.seq - b.seq)
  const picker = (
    <Segmented
      aria-label="Bản vẽ"
      value={value}
      onChange={(v) => onChange(String(v))}
      options={[
        ...ordered.map((l) => ({ value: l.id, label: l.name })),
        { value: ALL_LAYOUTS, label: 'Tất cả' },
      ]}
    />
  )
  return (
    <div data-testid="layout-picker" style={{ maxWidth: '100%', overflowX: 'auto', minWidth: 0 }}>
      {touch ? <ConfigProvider theme={layoutPickerTheme(true)}>{picker}</ConfigProvider> : picker}
    </div>
  )
}
