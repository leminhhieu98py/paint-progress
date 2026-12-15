import { PaperClipOutlined } from '@ant-design/icons'
import { Button, DatePicker, Form, Input, Select, Upload } from 'antd'
import dayjs from 'dayjs'
import { useState } from 'react'
import { IconAction } from '../../../components/IconAction'
import { InfoTip } from '../../../components/InfoTip'
import { StatusPill } from '../../../components/StatusPill'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { useTypeScale } from '../../../components/typeScale'
import { CONDITION_LABEL } from '../../../domain/vattu/format'
import type { DayKey, Location, Person, ReturnCondition, VtProject, Warehouse } from '../../../domain/vattu/types'
import { palette, space } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'
import { PersonSelect } from '../components/PersonSelect'
import { WarehouseLocationSelect } from '../components/WarehouseLocationSelect'
import { RETURN_CONDITIONS } from './assetRows'
import { REPAIR_FILE_ACCEPT, repairFileError, type ReturnDraft } from './returnForm'

/**
 * The fields of a Hoàn trả, one column (designed at 390 px first): Người
 * trả, Ngày trả (up to today), Dự án, Tình trạng, Người tiếp nhận, the Kho /
 * vị trí it goes back to (not for Thanh lý), and for Hư hỏng the damage
 * note, the repair slip number and its file (PDF or image, up to 10 MB).
 * Thanh lý says how many assets it disposes of.
 */
export function ReturnFields({ value, onChange, count, mixedProjects, people, projects, warehouses, locations, today }: {
  value: ReturnDraft
  onChange: (next: ReturnDraft) => void
  /** The assets picked. */
  count: number
  /** The picked assets are on different projects: no project picked returns each to its own. */
  mixedProjects: boolean
  people: Person[]
  projects: VtProject[]
  warehouses: Warehouse[]
  locations: Location[]
  today: DayKey
}) {
  const phone = useFieldPhone()
  const type = useTypeScale()
  const fullOptions = useFullOptionsProps()
  const [fileError, setFileError] = useState<string | null>(null)
  const set = (patch: Partial<ReturnDraft>) => onChange({ ...value, ...patch })

  return (
    <Form layout="vertical" component="div" style={{ minWidth: 0 }}>
      <Form.Item label="Người trả">
        <PersonSelect people={people} value={value.returner} onChange={(returner) => set({ returner })} ariaLabel="Người trả" allowClear />
      </Form.Item>
      <Form.Item label="Ngày trả">
        <DatePicker
          inputReadOnly={phone}
          aria-label="Ngày trả"
          format="DD/MM/YYYY"
          allowClear={false}
          style={{ width: '100%' }}
          value={value.day === null ? null : dayjs(value.day)}
          // Today is the Vietnam day (`today`), not the browser's clock.
          disabledDate={(d) => d.format('YYYY-MM-DD') > today}
          onChange={(d) => set({ day: d === null ? null : d.format('YYYY-MM-DD') })}
        />
      </Form.Item>
      <Form.Item label="Dự án">
        {/*
          Every project, old ones marked (Ngưng), as VtProjectSelect's filter: an asset comes back from whatever
          project it went to. Its own Select for the placeholder: empty means each asset's own project.
        */}
        <Select<string>
          aria-label="Dự án"
          placeholder={mixedProjects ? 'Dự án của từng tài sản' : 'Dự án'}
          {...searchSelectProps}
          {...fullOptions}
          style={{ width: '100%' }}
          allowClear
          value={value.projectId}
          onChange={(projectId) => set({ projectId: projectId ?? null })}
          options={projects.map((p) => {
            const label = `${p.name} (${p.code})${p.active ? '' : ' (Ngưng)'}`
            return { value: p.id, label, title: label }
          })}
        />
      </Form.Item>
      <Form.Item
        label={(
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.xs }}>
            Tình trạng
            <InfoTip text="Tài sản bị mất ghi nhận là Thanh lý – trả lại XTBTH." />
          </span>
        )}
      >
        <Select<ReturnCondition>
          aria-label="Tình trạng"
          placeholder="Tình trạng"
          {...searchSelectProps}
          {...fullOptions}
          style={{ width: '100%' }}
          value={value.condition}
          onChange={(condition) => set({ condition })}
          options={RETURN_CONDITIONS.map((c) => ({ value: c, label: CONDITION_LABEL[c], title: CONDITION_LABEL[c] }))}
        />
      </Form.Item>
      {value.condition === 'disposed' && (
        <div style={{ marginBottom: space.lg }}>
          <StatusPill tone="danger">{`Thanh lý ${count} tài sản`}</StatusPill>
        </div>
      )}
      <Form.Item label="Người tiếp nhận">
        <PersonSelect people={people} value={value.receiver} onChange={(receiver) => set({ receiver })} ariaLabel="Người tiếp nhận" allowClear />
      </Form.Item>
      {value.condition !== 'disposed' && (
        <Form.Item label="Kho / vị trí sau khi trả">
          <WarehouseLocationSelect
            warehouses={warehouses}
            locations={locations}
            value={value.place}
            onChange={(place) => set({ place })}
            activeOnly
            required
            ariaLabel="Kho nhận"
          />
        </Form.Item>
      )}
      {value.condition === 'damaged' && (
        <>
          <Form.Item label="Ghi chú hư hỏng" required>
            <Input.TextArea
              aria-label="Ghi chú hư hỏng"
              autoSize={{ minRows: 2, maxRows: 5 }}
              maxLength={500}
              value={value.damageNote}
              onChange={(e) => set({ damageNote: e.target.value })}
            />
          </Form.Item>
          <Form.Item label="Số phiếu sửa chữa" required>
            <Input aria-label="Số phiếu sửa chữa" maxLength={100} value={value.repairSlipNo} onChange={(e) => set({ repairSlipNo: e.target.value })} />
          </Form.Item>
          <Form.Item
            label="File phiếu sửa chữa"
            help={fileError ?? undefined}
            validateStatus={fileError === null ? undefined : 'error'}
            style={{ marginBottom: 0 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: space.md, flexWrap: 'wrap', minWidth: 0 }}>
              <Upload
                accept={REPAIR_FILE_ACCEPT}
                showUploadList={false}
                maxCount={1}
                beforeUpload={(file) => {
                  const invalid = repairFileError(file)
                  setFileError(invalid)
                  if (invalid === null) set({ file })
                  // Uploaded after the return is recorded, under its id.
                  return false
                }}
              >
                <Button icon={<PaperClipOutlined aria-hidden />}>{value.file === null ? 'Chọn file' : 'Đổi file'}</Button>
              </Upload>
              {value.file !== null && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm, minWidth: 0 }}>
                  <span style={{ ...type.body, color: palette.textSecondary, overflowWrap: 'anywhere' }}>{value.file.name}</span>
                  <IconAction verb="deselect" label="Bỏ file" onClick={() => set({ file: null })} />
                </span>
              )}
            </div>
          </Form.Item>
        </>
      )}
    </Form>
  )
}
