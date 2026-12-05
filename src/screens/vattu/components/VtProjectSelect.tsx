import { Select } from 'antd'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import type { VtProject } from '../../../domain/vattu/types'

/**
 * A project picker of Vật tư, "name (code)" (RLP-01). An `input` (a new
 * issue, a request) offers the active projects only, keeping one already
 * chosen; a `filter` offers every project, the inactive ones marked
 * "(Ngưng)" (R-INACTIVE).
 */
export function VtProjectSelect({ projects, value, onChange, mode, ariaLabel = 'Dự án', allowClear }: {
  projects: VtProject[]
  value: string | null
  onChange: (id: string | null) => void
  mode: 'input' | 'filter'
  ariaLabel?: string
  allowClear?: boolean
}) {
  const fullOptions = useFullOptionsProps()
  const options = projects
    .filter((p) => mode === 'filter' || p.active || p.id === value)
    .map((p) => {
      const label = `${p.name} (${p.code})${p.active ? '' : ' (Ngưng)'}`
      return { value: p.id, label, title: label }
    })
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
