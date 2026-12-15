import { Alert, App, Button, DatePicker, Form, Input, Modal, Select } from 'antd'
import dayjs from 'dayjs'
import { useRef, useState } from 'react'
import { InfoTip } from '../../../components/InfoTip'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps } from '../../../components/searchSelect'
import { PROJECT_STATUS_LABEL } from '../../../domain/vattu/format'
import { codeKey } from '../../../domain/vattu/text'
import type { DayKey, VtProject } from '../../../domain/vattu/types'
import { createVtProject, updateVtProject } from '../../../lib/vattuApi'
import { space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'

interface Values {
  name: string
  code: string
  manager: string
  startDate: DayKey | null
  endDate: DayKey | null
  active: boolean
}

function valuesOf(p: VtProject | null): Values {
  return {
    name: p?.name ?? '',
    code: p?.code ?? '',
    manager: p?.manager ?? '',
    startDate: p?.startDate ?? null,
    endDate: p?.endDate ?? null,
    active: p?.active ?? true,
  }
}

const STATUS_OPTIONS = [
  { value: 'true', label: PROJECT_STATUS_LABEL.true },
  { value: 'false', label: PROJECT_STATUS_LABEL.false },
]

/**
 * The admin's project dialog (VT-PRJ-2). A new project takes its name and
 * code -- both required, the code unique whatever its case, as on the paint
 * Projects screen -- with Giám sát trưởng and its dates; an existing one
 * keeps its name and code and changes Giám sát trưởng, dates and status.
 */
export function ProjectDialog({ project, projects, onClose, onSaved }: {
  /** Null: a new project. */
  project: VtProject | null
  projects: readonly VtProject[]
  onClose: () => void
  onSaved: () => void
}) {
  const phone = useFieldPhone()
  const { message } = App.useApp()
  const [values, setValues] = useState<Values>(() => valuesOf(project))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const busy = useRef(false)
  const set = (patch: Partial<Values>) => setValues((v) => ({ ...v, ...patch }))

  const code = values.code.trim()
  const duplicate = project === null && code !== '' && projects.some((p) => codeKey(p.code) === codeKey(code))
  const problems = {
    name: project === null && values.name.trim() === '' ? 'Cần nhập tên dự án' : null,
    code: project !== null ? null : code === '' ? 'Cần nhập mã dự án' : duplicate ? 'Mã dự án đã tồn tại' : null,
    endDate: values.startDate !== null && values.endDate !== null && values.endDate < values.startDate
      ? 'Ngày kết thúc phải sau ngày bắt đầu'
      : null,
  }
  const invalid = Object.values(problems).some((p) => p !== null)
  // A duplicate code and a wrong date order are said at once; a blank only after a save was tried.
  const fieldError = (key: keyof typeof problems) => {
    const p = problems[key]
    return p !== null && (tried || key === 'endDate' || duplicate) ? { validateStatus: 'error' as const, help: p } : {}
  }

  const save = async () => {
    setTried(true)
    if (invalid || busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    const manager = values.manager.trim() === '' ? null : values.manager.trim()
    try {
      if (project === null) {
        await createVtProject({ name: values.name.trim(), code, manager, startDate: values.startDate, endDate: values.endDate })
        message.success(`Đã tạo dự án ${code}`)
      } else {
        await updateVtProject(project.id, { manager, startDate: values.startDate, endDate: values.endDate, active: values.active })
        message.success(`Đã lưu dự án ${project.code}`)
      }
      onSaved()
    } catch (e) {
      // The dialog stays open with what was typed; the server's words as they are.
      setError((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  const day = (d: DayKey | null) => (d === null ? null : dayjs(d))
  const dayOf = (d: dayjs.Dayjs | null) => (d === null ? null : d.format('YYYY-MM-DD'))

  return (
    <Modal
      open
      title={project === null ? 'Thêm dự án' : `Sửa dự án ${project.name} (${project.code})`}
      width={560}
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} onClick={() => void save()}>
          {project === null ? 'Thêm dự án' : 'Lưu'}
        </Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', columnGap: space.lg }}>
          {project === null && (
            <>
              <Form.Item label="Tên dự án" required {...fieldError('name')} style={{ gridColumn: '1 / -1' }}>
                <Input aria-label="Tên dự án" value={values.name} onChange={(e) => set({ name: e.target.value })} />
              </Form.Item>
              <Form.Item label="Mã dự án" required {...fieldError('code')}>
                <Input aria-label="Mã dự án" value={values.code} onChange={(e) => set({ code: e.target.value })} />
              </Form.Item>
            </>
          )}
          <Form.Item label="Giám sát trưởng" style={{ gridColumn: project === null ? undefined : '1 / -1' }}>
            <Input aria-label="Giám sát trưởng" value={values.manager} onChange={(e) => set({ manager: e.target.value })} />
          </Form.Item>
          <Form.Item label="Ngày bắt đầu">
            <DatePicker
              inputReadOnly={phone}
              aria-label="Ngày bắt đầu"
              format="DD/MM/YYYY"
              style={{ width: '100%' }}
              value={day(values.startDate)}
              onChange={(d) => set({ startDate: dayOf(d) })}
            />
          </Form.Item>
          <Form.Item label="Ngày kết thúc" {...fieldError('endDate')}>
            <DatePicker
              inputReadOnly={phone}
              aria-label="Ngày kết thúc"
              format="DD/MM/YYYY"
              style={{ width: '100%' }}
              value={day(values.endDate)}
              onChange={(d) => set({ endDate: dayOf(d) })}
            />
          </Form.Item>
          {project !== null && (
            <Form.Item
              label={(
                <span>
                  Trạng thái
                  <InfoTip text="Dự án Ngưng không có trong ô chọn dự án khi nhập liệu; dữ liệu vẫn giữ và vẫn lọc được trong báo cáo" />
                </span>
              )}
            >
              <Select<string>
                aria-label="Trạng thái"
                {...searchSelectProps}
                value={String(values.active)}
                onChange={(v) => set({ active: v === 'true' })}
                options={STATUS_OPTIONS}
              />
            </Form.Item>
          )}
        </div>
      </Form>
    </Modal>
  )
}
