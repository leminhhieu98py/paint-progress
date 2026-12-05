import { Select } from 'antd'
import { useMemo } from 'react'
import { StatusPill } from '../../../components/StatusPill'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { compareText } from '../../../domain/piping/text'
import type { Material } from '../../../domain/vattu/types'
import { space } from '../../../theme'
import { MaterialImage } from './MaterialImage'

/**
 * A material picker: a 24 px thumbnail and "Mã · Tên", in code order, found
 * by code or name typed without tones (UI-02).
 *
 * Which materials it offers depends on what the pick is for (B26):
 * `input` (a request, a delivery, Nhập khác) hides the ones Ngừng sử dụng;
 * `issue` shows them only while they still have stock, badged; `filter`
 * shows every one. A material already chosen is always kept.
 */
export function MaterialSelect({ materials, value, onChange, mode, stock, ariaLabel = 'Vật tư', allowClear }: {
  materials: Material[]
  value: string | null
  onChange: (id: string | null) => void
  mode: 'input' | 'issue' | 'filter'
  /** Physical stock per material, for `issue`. */
  stock?: Map<string, number>
  ariaLabel?: string
  allowClear?: boolean
}) {
  const fullOptions = useFullOptionsProps()
  const options = useMemo(() => {
    const shown = materials.filter((m) => {
      if (m.active || m.id === value || mode === 'filter') return true
      return mode === 'issue' && (stock?.get(m.id) ?? 0) > 0
    })
    return [...shown]
      .sort((a, b) => compareText(a.code, b.code))
      .map((m) => ({
        value: m.id,
        title: `${m.code} · ${m.name}`,
        searchKey: `${m.code} ${m.name}`,
        label: (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm, maxWidth: '100%' }}>
            <MaterialImage path={m.imagePath} version={m.updatedAt} size={24} alt="" />
            <span>{`${m.code} · ${m.name}`}</span>
            {!m.active && <StatusPill tone="off">Ngừng sử dụng</StatusPill>}
          </span>
        ),
      }))
  }, [materials, value, mode, stock])

  return (
    <Select
      aria-label={ariaLabel}
      placeholder={ariaLabel}
      {...searchSelectProps}
      {...fullOptions}
      style={{ width: '100%' }}
      value={value}
      allowClear={allowClear}
      onChange={(id: string | undefined) => onChange(id ?? null)}
      options={options}
    />
  )
}
