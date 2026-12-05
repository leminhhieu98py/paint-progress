import { Select } from 'antd'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import type { Person, PersonRef } from '../../../domain/vattu/types'
import { palette, space } from '../../../theme'
import { useTypeScale } from '../../../components/typeScale'

const keyOfPerson = (p: Person) => `${p.kind}:${p.id}`

/** The option a stored reference points at; a name-only snapshot has none. */
function keyOfRef(ref: PersonRef): string | null {
  if (ref.employeeId !== null) return `employee:${ref.employeeId}`
  if (ref.profileId !== null) return `account:${ref.profileId}`
  return null
}

/** A stored person that matches no option: shown as it was saved, under a value no option has. */
const SNAPSHOT = 'snapshot'

/**
 * A person of a Vật tư form -- Người đề xuất, cấp, nhận, trả (B2/B3): the
 * active employees and the active accounts in one list, by name; an
 * account is captioned "Tài khoản", so two people of one name stay apart.
 */
export function PersonSelect({ people, value, onChange, ariaLabel, allowClear }: {
  people: Person[]
  value: PersonRef | null
  onChange: (p: PersonRef | null) => void
  ariaLabel: string
  allowClear?: boolean
}) {
  const fullOptions = useFullOptionsProps()
  const type = useTypeScale()
  const options = people.map((p) => ({
    value: keyOfPerson(p),
    title: p.name,
    searchKey: p.name,
    label: p.kind === 'account'
      ? (
        <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: space.sm }}>
          {p.name}
          <span style={{ ...type.caption, color: palette.textTertiary }}>Tài khoản</span>
        </span>
      )
      : p.name,
  }))
  const key = value === null ? null : keyOfRef(value)
  const listed = key !== null && options.some((o) => o.value === key)
  const selected = value === null ? null : listed ? key : SNAPSHOT

  return (
    <Select
      aria-label={ariaLabel}
      placeholder={ariaLabel}
      {...searchSelectProps}
      {...fullOptions}
      style={{ width: '100%' }}
      value={selected}
      allowClear={allowClear}
      onChange={(k: string | undefined) => {
        const person = people.find((p) => keyOfPerson(p) === k)
        if (person === undefined) {
          onChange(k === SNAPSHOT ? value : null)
          return
        }
        onChange({
          employeeId: person.kind === 'employee' ? person.id : null,
          profileId: person.kind === 'account' ? person.id : null,
          name: person.name,
        })
      }}
      options={value !== null && !listed
        ? [{ value: SNAPSHOT, title: value.name, searchKey: value.name, label: value.name }, ...options]
        : options}
    />
  )
}
