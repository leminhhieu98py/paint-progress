import { Alert, App, Button, Form, InputNumber, Modal, Select } from 'antd'
import { useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps } from '../../../components/searchSelect'
import { viNumberInputProps } from '../../../components/viNumberInput'
import { GT_MSG } from '../../../domain/goithau/messages'
import { formatGtQty } from '../../../domain/goithau/stock'
import { itemLabel, type GtItemNode } from '../../../domain/goithau/tree'
import type { GtMaterial, GtPaintSystem, GtStep } from '../../../domain/goithau/types'
import { savePaintSystem } from '../../../lib/goithauApi/materials'
import { MISSING } from '../../../lib/format'
import { space } from '../../../theme'

/** The thinner choice "the paint's own"; a select cannot hold null. */
const BY_PAINT = '__paint__'

/** Not a number in (min, max] (or [min, max) / [min, max] as the flags say): the server's checks, before it is asked. */
function outside(v: number | null, min: number, max: number, { minIn = false, maxIn = true } = {}): boolean {
  if (v === null || !Number.isFinite(v)) return true
  return (minIn ? v < min : v <= min) || (maxIn ? v > max : v >= max)
}

/**
 * The paint system of one leaf step (GT-PS-1): its paint, its thinner (the
 * paint's default unless one is picked), NDFT, VS, loss factor, coefficient
 * (100 % unless said) and thinner norm (the package's unless typed). A figure
 * the server would refuse is named beside its field once a save was tried; a
 * refusal it does give -- a paint already issued for this step -- stays at
 * the top, the dialog open.
 */
export function PaintSystemModal({ open, node, step, system, materials, packageNormPct, onClose, onSaved }: {
  open: boolean
  /** The leaf the step belongs to. */
  node: GtItemNode
  step: GtStep
  /** The step's system; null declares one. */
  system: GtPaintSystem | null
  /** The package's materials: the paints and thinners offered. */
  materials: GtMaterial[]
  packageNormPct: number
  onClose: () => void
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const [paintId, setPaintId] = useState<string | null>(system?.paintId ?? null)
  const [thinnerId, setThinnerId] = useState<string | null>(system?.thinnerId ?? null)
  const [ndft, setNdft] = useState<number | null>(system?.ndftUm ?? null)
  const [vs, setVs] = useState<number | null>(system?.vsPct ?? null)
  const [lf, setLf] = useState<number | null>(system?.lfPct ?? null)
  const [coef, setCoef] = useState<number | null>(system?.coefPct ?? 100)
  const [norm, setNorm] = useState<number | null>(system?.thinnerNormPct ?? null)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  const byId = new Map(materials.map((m) => [m.id, m]))
  // A material stays offered while it is the one stored, in use or not.
  const paints = materials.filter((m) => m.grp === 'paint' && (m.active || m.id === system?.paintId))
  const thinners = materials.filter((m) => m.grp === 'thinner' && (m.active || m.id === system?.thinnerId))
  const paintThinner = paintId === null ? null : byId.get(paintId)?.thinnerId ?? null
  const paintThinnerName = paintThinner === null ? MISSING : byId.get(paintThinner)?.name ?? MISSING

  const errors = {
    paint: paintId === null ? GT_MSG.paintRequired : null,
    ndft: outside(ndft, 0, 10000) ? GT_MSG.ndftInvalid : null,
    vs: outside(vs, 0, 100) ? GT_MSG.vsInvalid : null,
    lf: outside(lf, 0, 100, { minIn: true, maxIn: false }) ? GT_MSG.lfInvalid : null,
    // Blank is the server's 100.
    coef: coef !== null && outside(coef, 0, 1000) ? GT_MSG.coefInvalid : null,
    norm: norm !== null && outside(norm, 0, 100, { minIn: true }) ? GT_MSG.thinnerNormInvalid : null,
  }
  const shown = (e: string | null) => (e !== null && tried ? { validateStatus: 'error' as const, help: e } : {})

  const save = async () => {
    setTried(true)
    if (Object.values(errors).some((e) => e !== null) || busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      await savePaintSystem({
        stepId: step.id,
        paintId: paintId as string,
        thinnerId,
        ndftUm: ndft as number,
        vsPct: vs as number,
        lfPct: lf as number,
        coefPct: coef ?? 100,
        thinnerNormPct: norm,
      })
      message.success('Đã lưu hệ sơn')
      onSaved()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  const numberField = (label: string, value: number | null, set: (v: number | null) => void, fieldError: string | null,
    opts: { required?: boolean; placeholder?: string } = {}) => (
    <Form.Item label={label} required={opts.required ?? true} {...shown(fieldError)}>
      <InputNumber
        aria-label={label}
        min={0}
        precision={2}
        {...viNumberInputProps}
        placeholder={opts.placeholder}
        style={{ width: '100%' }}
        value={value}
        onChange={(v) => set(v)}
      />
    </Form.Item>
  )

  return (
    <Modal
      open={open}
      title={`Hệ sơn · ${itemLabel(node)} · ${step.name}`}
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} onClick={() => void save()}>Lưu</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <Form.Item label="Sơn" required {...shown(errors.paint)}>
          <Select<string>
            aria-label="Sơn"
            {...searchSelectProps}
            value={paintId}
            onChange={setPaintId}
            options={paints.map((m) => ({ value: m.id, label: m.name }))}
            style={{ width: '100%' }}
          />
        </Form.Item>
        <Form.Item label="Thinner">
          <Select<string>
            aria-label="Thinner"
            {...searchSelectProps}
            value={thinnerId ?? BY_PAINT}
            onChange={(v) => setThinnerId(v === BY_PAINT ? null : v)}
            options={[
              { value: BY_PAINT, label: `Theo sơn (${paintThinnerName})` },
              ...thinners.map((m) => ({ value: m.id, label: m.name })),
            ]}
            style={{ width: '100%' }}
          />
        </Form.Item>
        {numberField('NDFT (µm)', ndft, setNdft, errors.ndft)}
        {numberField('VS (%)', vs, setVs, errors.vs)}
        {numberField('Hệ số hao hụt LF (%)', lf, setLf, errors.lf)}
        {numberField('Hệ số (%)', coef, setCoef, errors.coef, { required: false })}
        {numberField('Định mức thinner (%)', norm, setNorm, errors.norm, {
          required: false,
          placeholder: `Theo gói (${formatGtQty(packageNormPct)})`,
        })}
      </Form>
    </Modal>
  )
}
