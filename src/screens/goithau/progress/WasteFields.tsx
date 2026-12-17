import { InputNumber, Select } from 'antd'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { viNumberInputProps } from '../../../components/viNumberInput'
import { WASTE_REASONS, wasteReasonLabel } from '../../../domain/effort'
import { GT_MSG } from '../../../domain/goithau/messages'
import { fieldError, fieldType, space } from '../../../theme'
import type { WasteDraft } from './wasteDraft'

/** The field labels of the zone dialog (CellStageModal), so the waste reads as one of its fields. */
const fieldLabel = { display: 'block', marginBottom: 4, ...fieldType.label } as const
/** The reasons of the Sàn dialog, stored as their label (CR5-11). */
const REASON_OPTIONS = WASTE_REASONS.map((r) => ({ value: wasteReasonLabel(r), label: wasteReasonLabel(r) }))

function Required() {
  return <span aria-label="bắt buộc" style={{ color: fieldError }}>*</span>
}

function FieldError({ text }: { text: string | null }) {
  if (text === null) return null
  return (
    <div role="alert" style={{ marginTop: 3, ...fieldType.caption, lineHeight: 1.35, color: fieldError }}>
      {text}
    </div>
  )
}

/**
 * «Giờ hao phí» and, above 0, «Lý do hao phí» (R8-WASTE-1) of the zone,
 * multi-zone and percent dialogs: hours required (0 = không hao phí), the
 * reason from the Sàn list. Full width, one under the other, on every width.
 * `error` is the draft's complaint once a save was tried; it is said under
 * the field it belongs to.
 */
export function WasteFields({ idPrefix, draft, error, onChange }: {
  /** Unique per dialog, for the labels' `htmlFor`. */
  idPrefix: string
  draft: WasteDraft
  error: string | null
  onChange: (next: WasteDraft) => void
}) {
  const fullOptions = useFullOptionsProps()
  const reasonError = error === GT_MSG.wasteReason ? error : null
  const hoursError = error !== null && reasonError === null ? error : null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: space.sm }}>
      <div>
        <label htmlFor={`${idPrefix}-waste-hours`} style={fieldLabel}>
          Giờ hao phí <Required />
        </label>
        <InputNumber
          id={`${idPrefix}-waste-hours`}
          aria-label="Giờ hao phí"
          min={0}
          step={0.5}
          precision={2}
          {...viNumberInputProps}
          style={{ width: '100%' }}
          status={hoursError !== null ? 'error' : undefined}
          value={draft.hours}
          onChange={(v) => onChange({ ...draft, hours: v === null || v === undefined ? null : Number(v) })}
        />
        <FieldError text={hoursError} />
      </div>
      {(draft.hours ?? 0) > 0 && (
        <div>
          <label htmlFor={`${idPrefix}-waste-reason`} style={fieldLabel}>
            Lý do hao phí <Required />
          </label>
          <Select<string>
            id={`${idPrefix}-waste-reason`}
            aria-label="Lý do hao phí"
            {...searchSelectProps}
            {...fullOptions}
            style={{ width: '100%' }}
            status={reasonError !== null ? 'error' : undefined}
            placeholder="Chọn lý do"
            value={draft.reason === '' ? undefined : draft.reason}
            onChange={(v) => onChange({ ...draft, reason: v ?? '' })}
            options={REASON_OPTIONS}
          />
          <FieldError text={reasonError} />
        </div>
      )}
    </div>
  )
}
