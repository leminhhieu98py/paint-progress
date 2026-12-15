import { Alert, App, Button, DatePicker, Divider, Form, Input, InputNumber, Modal, Select } from 'antd'
import dayjs from 'dayjs'
import { useRef, useState } from 'react'
import { InfoTip } from '../../../components/InfoTip'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps } from '../../../components/searchSelect'
import { PACKAGE_STATUS_LABEL } from '../../../domain/goithau/format'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { DayKey, GtContractor, GtPackage, GtPackageStatus } from '../../../domain/goithau/types'
import { listContractors } from '../../../lib/goithauApi/contractors'
import { savePackage } from '../../../lib/goithauApi/packages'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { ContractorModal } from '../contractors/ContractorModal'

interface Values {
  projectId: string | null
  contractorId: string | null
  code: string
  name: string
  startDate: DayKey | null
  endDate: DayKey | null
  status: GtPackageStatus
  editWindowDays: number | null
}

function valuesOf(p: GtPackage | null): Values {
  return {
    projectId: p?.projectId ?? null,
    contractorId: p?.contractorId ?? null,
    code: p?.code ?? '',
    name: p?.name ?? '',
    startDate: p?.startDate ?? null,
    endDate: p?.endDate ?? null,
    status: p?.status ?? 'active',
    editWindowDays: p?.editWindowDays ?? 3,
  }
}

const STATUS_OPTIONS = (['active', 'done'] as const).map((s) => ({ value: s, label: PACKAGE_STATUS_LABEL[s] }))

/** The fields the server would refuse, said the same way (GT_MSG) before the round trip. */
function problemsOf(v: Values) {
  return {
    projectId: v.projectId === null ? GT_MSG.projectRequired : null,
    contractorId: v.contractorId === null ? GT_MSG.contractorRequired : null,
    code: v.code.trim() === '' ? GT_MSG.packageCodeRequired : null,
    name: v.name.trim() === '' ? GT_MSG.packageNameRequired : null,
    dates: v.startDate === null || v.endDate === null ? GT_MSG.packageDatesRequired : null,
    order: v.startDate !== null && v.endDate !== null && v.endDate < v.startDate ? GT_MSG.packageEndBeforeStart : null,
    editWindowDays: v.editWindowDays === null || v.editWindowDays < 0 || v.editWindowDays > 30
      ? GT_MSG.editWindowRange
      : null,
  }
}

const day = (d: DayKey | null) => (d === null ? null : dayjs(d))
const dayOf = (d: dayjs.Dayjs | null): DayKey | null => (d === null ? null : d.format('YYYY-MM-DD'))

/**
 * «Thêm gói thầu» / «Sửa gói thầu» (GT-PKG-2, contract §6.3): project,
 * contractor -- with «Thêm nhà thầu» at the foot of its list -- code, name,
 * dates, status and how many days back a contractor may still record. A
 * missing field is said beside it once a save was tried; a wrong date order
 * at once. What the server refuses shows at the top; the dialog stays open.
 */
export function PackageModal({ open, initial, contractors, projects, onClose, onSaved }: {
  open: boolean
  /** Null: a new package. */
  initial: GtPackage | null
  contractors: GtContractor[]
  projects: Array<{ id: string; name: string; code: string }>
  onClose: () => void
  onSaved: (id: string) => void
}) {
  const phone = useFieldPhone()
  const { message } = App.useApp()
  const [values, setValues] = useState<Values>(() => valuesOf(initial))
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The contractors read again after one was added here; until then, the caller's.
  const [refreshed, setRefreshed] = useState<GtContractor[] | null>(null)
  const [addingContractor, setAddingContractor] = useState(false)
  const busy = useRef(false)
  const set = (patch: Partial<Values>) => setValues((v) => ({ ...v, ...patch }))

  const problems = problemsOf(values)
  const invalid = Object.values(problems).some((p) => p !== null)
  // Blanks only after a save was tried; a wrong date order or day count at once.
  const shown = (p: string | null, always = false) =>
    p !== null && (tried || always) ? { validateStatus: 'error' as const, help: p } : {}
  const datesShown = problems.dates !== null && tried

  // A contractor no longer worked with is offered only to the package that already has it.
  const contractorOptions = (refreshed ?? contractors)
    .filter((c) => c.active || c.id === initial?.contractorId)
    .map((c) => ({ value: c.id, label: c.name }))
  const projectOptions = projects.map((p) => ({ value: p.id, label: `${p.name} (${p.code})` }))
  // The package's own project and contractor read by name while the lists are still on their way.
  if (initial !== null && !projectOptions.some((o) => o.value === initial.projectId)) {
    projectOptions.unshift({ value: initial.projectId, label: `${initial.projectName} (${initial.projectCode})` })
  }
  if (initial !== null && !contractorOptions.some((o) => o.value === initial.contractorId)) {
    contractorOptions.unshift({ value: initial.contractorId, label: initial.contractorName })
  }

  const save = async () => {
    setTried(true)
    if (invalid || busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    const code = values.code.trim()
    try {
      const id = await savePackage({
        id: initial?.id ?? null,
        projectId: values.projectId as string,
        contractorId: values.contractorId as string,
        code,
        name: values.name.trim(),
        startDate: values.startDate as DayKey,
        endDate: values.endDate as DayKey,
        status: values.status,
        editWindowDays: values.editWindowDays as number,
      })
      message.success(initial === null ? `Đã thêm gói thầu ${code}` : `Đã lưu gói thầu ${code}`)
      onSaved(id)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  const contractorAdded = async (id: string) => {
    setAddingContractor(false)
    try {
      setRefreshed(await listContractors())
    } catch (e) {
      setError((e as Error).message)
      return
    }
    set({ contractorId: id })
  }

  return (
    <>
      <Modal
        open={open}
        title={initial === null ? 'Thêm gói thầu' : 'Sửa gói thầu'}
        width={600}
        onCancel={() => !saving && onClose()}
        {...modalProps}
        footer={[
          <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
          <Button key="ok" type="primary" loading={saving} onClick={() => void save()}>Lưu</Button>,
        ]}
      >
        <Form layout="vertical" component="div">
          {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', columnGap: space.lg }}>
            <Form.Item label="Dự án" required {...shown(problems.projectId)} style={{ gridColumn: '1 / -1' }}>
              <Select<string>
                aria-label="Dự án"
                {...searchSelectProps}
                placeholder="Chọn dự án"
                value={values.projectId ?? undefined}
                onChange={(v) => set({ projectId: v })}
                options={projectOptions}
              />
            </Form.Item>
            <Form.Item label="Nhà thầu" required {...shown(problems.contractorId)} style={{ gridColumn: '1 / -1' }}>
              <Select<string>
                aria-label="Nhà thầu"
                {...searchSelectProps}
                placeholder="Chọn nhà thầu"
                value={values.contractorId ?? undefined}
                onChange={(v) => set({ contractorId: v })}
                options={contractorOptions}
                popupRender={(menu) => (
                  <>
                    {menu}
                    <Divider style={{ margin: `${space.xs}px 0` }} />
                    <Button type="link" onClick={() => setAddingContractor(true)}>Thêm nhà thầu</Button>
                  </>
                )}
              />
            </Form.Item>
            <Form.Item label="Mã gói" required {...shown(problems.code)}>
              <Input aria-label="Mã gói" maxLength={50} value={values.code} onChange={(e) => set({ code: e.target.value })} />
            </Form.Item>
            <Form.Item label="Trạng thái">
              <Select<GtPackageStatus>
                aria-label="Trạng thái"
                {...searchSelectProps}
                value={values.status}
                onChange={(v) => set({ status: v })}
                options={STATUS_OPTIONS}
              />
            </Form.Item>
            <Form.Item label="Tên gói" required {...shown(problems.name)} style={{ gridColumn: '1 / -1' }}>
              <Input aria-label="Tên gói" maxLength={200} value={values.name} onChange={(e) => set({ name: e.target.value })} />
            </Form.Item>
            <Form.Item
              label="Ngày bắt đầu"
              required
              {...(datesShown && values.startDate === null ? shown(problems.dates) : {})}
            >
              <DatePicker
                inputReadOnly={phone}
                aria-label="Ngày bắt đầu"
                format="DD/MM/YYYY"
                style={{ width: '100%' }}
                value={day(values.startDate)}
                onChange={(d) => set({ startDate: dayOf(d) })}
              />
            </Form.Item>
            <Form.Item
              label="Ngày kết thúc"
              required
              {...(datesShown && values.startDate !== null ? shown(problems.dates) : shown(problems.order, true))}
            >
              <DatePicker
                inputReadOnly={phone}
                aria-label="Ngày kết thúc"
                format="DD/MM/YYYY"
                style={{ width: '100%' }}
                value={day(values.endDate)}
                onChange={(d) => set({ endDate: dayOf(d) })}
              />
            </Form.Item>
            <Form.Item
              label={(
                <span>
                  Số ngày được sửa
                  <InfoTip text="Nhà thầu nhập được tiến độ của hôm nay và số ngày trước đó" />
                </span>
              )}
              {...shown(problems.editWindowDays, true)}
            >
              <InputNumber
                aria-label="Số ngày được sửa"
                min={0}
                max={30}
                precision={0}
                style={{ width: '100%' }}
                value={values.editWindowDays}
                onChange={(v) => set({ editWindowDays: v })}
              />
            </Form.Item>
          </div>
        </Form>
      </Modal>
      {addingContractor && (
        <ContractorModal
          open
          initial={null}
          onClose={() => setAddingContractor(false)}
          onSaved={(id) => void contractorAdded(id)}
        />
      )}
    </>
  )
}
