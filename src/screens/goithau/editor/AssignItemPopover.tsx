import { Popover, Select } from 'antd'
import { useState } from 'react'
import { IconAction } from '../../../components/IconAction'
import { searchSelectProps } from '../../../components/searchSelect'

/** The Select's value for «Chưa gán»: a Select holds no null. */
const NONE = '__none__'

export interface AssignOption {
  itemId: string
  /** The leaf as the tree numbers it, "1.1.1 Structure". */
  label: string
}

/**
 * «Gán hạng mục» (GT-DRW-3/4, contract §6.6): the selected zones go to the
 * leaf picked -- one whose drawing is this one or none, of either mode -- or
 * back to «Chưa gán». Applies on pick and closes. Disabled with nothing
 * selected, or with a zone that has progress in the selection (R-MERGE), and
 * then the tooltip says why.
 */
export function AssignItemPopover({ options, disabled, reason, onAssign }: {
  options: AssignOption[]
  disabled: boolean
  /** Why it is disabled, for its tooltip. */
  reason?: string
  onAssign: (itemId: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover
      trigger="click"
      placement="bottomRight"
      open={open && !disabled}
      onOpenChange={(next) => setOpen(next && !disabled)}
      destroyOnHidden
      content={(
        <Select<string>
          aria-label="Hạng mục"
          {...searchSelectProps}
          autoFocus
          placeholder="Chọn hạng mục"
          options={[
            { value: NONE, label: 'Chưa gán' },
            ...options.map((o) => ({ value: o.itemId, label: o.label })),
          ]}
          onChange={(value) => {
            onAssign(value === NONE ? null : value)
            setOpen(false)
          }}
          style={{ width: 280 }}
        />
      )}
    >
      <span style={{ display: 'inline-flex' }}>
        <IconAction verb="assign" label="Gán hạng mục" tooltip={disabled ? reason : undefined} disabled={disabled} />
      </span>
    </Popover>
  )
}
