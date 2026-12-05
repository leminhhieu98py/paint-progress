import { UploadOutlined } from '@ant-design/icons'
import { Alert, App, Button, Modal, Table, Upload } from 'antd'
import { useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { tablePagination } from '../../../components/tablePagination'
import { useTypeScale } from '../../../components/typeScale'
import { vtToday } from '../../../domain/vattu/dates'
import type { ImportIssue, VtImportContext } from '../../../domain/vattu/imports/common'
import { parseRequestDocument } from '../../../domain/vattu/imports/pdx'
import type { PdxParseResult } from '../../../domain/vattu/imports/types'
import { MISSING, formatDay } from '../../../domain/vattu/format'
import { saveRequest } from '../../../lib/vattuApi'
import { palette, space } from '../../../theme'
import { ImportErrorsButton } from '../components/ImportErrorsButton'
import { VtImportPreviewModal } from '../components/VtImportPreviewModal'
import { VtProjectSelect } from '../components/VtProjectSelect'
import type { VtMasters } from '../vtMasters'
import { initialProjectId, projectConflict, projectWarning, reviewRequest, type PdxReview } from './pdxReview'
import type { RequestData } from './requestRows'

const COUNT = new Intl.NumberFormat('vi-VN')

type Step =
  | { kind: 'errors'; fileName: string; errors: ImportIssue[] }
  | { kind: 'preview'; fileName: string; parsed: PdxParseResult & { number: string; requestDate: string }; review: PdxReview }

/**
 * The upload of a purchase-request document (PDX-1..3, C5, C11): an
 * optional project picked first, then the .docx / Word XML file, read and
 * parsed in the browser. Errors (unknown codes, units, a removed line that
 * was delivered...) are listed and nothing is written; otherwise the
 * preview shows the per-material diff against a stored request of the
 * same number -- "không đổi" when there is none -- with the project to
 * confirm: filled from the stored request or the number when none was
 * picked, an amber warning when the number names another project, an
 * error when the number already belongs to another one.
 */
export function RequestUpload({ data, masters, isAdmin, block = false, onSaved }: {
  data: RequestData
  masters: VtMasters
  isAdmin: boolean
  /** A phone: the select and the button stacked, full width, as a row of their own. */
  block?: boolean
  onSaved: () => Promise<void>
}) {
  const { message } = App.useApp()
  const type = useTypeScale()
  const [projectId, setProjectId] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [step, setStep] = useState<Step | null>(null)
  const [previewProject, setPreviewProject] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  /** Set synchronously: a fast double click must not save twice. */
  const committing = useRef(false)

  const read = async (file: File) => {
    setReading(true)
    setSaveError(null)
    try {
      const { readRequestDocument } = await import('../../../lib/vattu/docx')
      const doc = await readRequestDocument(file)
      const ctx: VtImportContext = {
        today: vtToday(), settings: masters.settings, materials: masters.materials, projects: masters.projects,
        warehouses: masters.warehouses, locations: masters.locations, people: masters.people, isAdmin,
        requests: data.requests,
      }
      const parsed = parseRequestDocument(doc, ctx)
      if (parsed.errors.length > 0 || parsed.number === null || parsed.requestDate === null) {
        setStep({ kind: 'errors', fileName: file.name, errors: parsed.errors })
        return
      }
      const review = reviewRequest(parsed, { ...data, materials: masters.materials })
      if (review.errors.length > 0) {
        setStep({ kind: 'errors', fileName: file.name, errors: review.errors })
        return
      }
      setPreviewProject(initialProjectId(projectId, parsed, review.existing))
      setStep({ kind: 'preview', fileName: file.name, parsed: { ...parsed, number: parsed.number, requestDate: parsed.requestDate }, review })
    } catch (e) {
      // A file that cannot be read at all (too big, a legacy .doc, not Word): one file-level error.
      setStep({ kind: 'errors', fileName: file.name, errors: [{ row: null, message: (e as Error).message }] })
    } finally {
      setReading(false)
    }
  }

  const preview = step?.kind === 'preview' ? step : null
  const chosen = masters.projects.find((p) => p.id === previewProject) ?? null
  const conflict = preview ? projectConflict(preview.review.existing, previewProject, masters.projects) : null
  const warning = preview ? projectWarning(preview.parsed.number, chosen) : null

  const save = async () => {
    if (!preview || previewProject === null || committing.current) return
    committing.current = true
    setSaving(true)
    setSaveError(null)
    const { parsed, fileName } = preview
    // The server matches numbers on lower(btrim()): send the NFC, trimmed text it compares.
    const number = parsed.number.normalize('NFC').trim()
    try {
      const r = await saveRequest({
        number,
        projectId: previewProject,
        requestDate: parsed.requestDate,
        approverName: null,
        note: null,
        sourceFile: fileName,
        lines: parsed.lines.map((l) => ({
          seq: l.seq, materialId: l.materialId, unit: l.unit, qty: l.qty, qtyOnHand: l.qtyOnHand, needBy: l.needBy,
        })),
      })
      message.success(`Đã lưu phiếu ${number}: ${r.added} thêm, ${r.changed} sửa, ${r.cancelled} huỷ, ${r.unchanged} không đổi`)
      setStep(null)
      await onSaved()
    } catch (e) {
      setSaveError((e as Error).message)
    } finally {
      committing.current = false
      setSaving(false)
    }
  }

  const close = () => {
    if (saving) return
    setStep(null)
  }

  return (
    <>
      <div
        role="group"
        aria-label="Tải phiếu đề xuất"
        style={block
          ? { display: 'flex', flexDirection: 'column', gap: space.md, width: '100%' }
          : { display: 'flex', alignItems: 'center', gap: space.md }}
      >
        <div style={{ width: block ? '100%' : 240, maxWidth: '100%' }}>
          <VtProjectSelect
            projects={masters.projects}
            value={projectId}
            onChange={setProjectId}
            mode="input"
            ariaLabel="Dự án của phiếu"
            allowClear
          />
        </div>
        <Upload
          accept=".docx,.doc,.xml"
          disabled={reading}
          showUploadList={false}
          maxCount={1}
          style={block ? { display: 'block', width: '100%' } : undefined}
          beforeUpload={(file) => {
            void read(file)
            // Nothing is uploaded anywhere: the file is read in the browser.
            return false
          }}
        >
          <Button type="primary" block={block} icon={<UploadOutlined aria-hidden />} loading={reading}>
            Nhập phiếu đề xuất
          </Button>
        </Upload>
      </div>

      <Modal
        open={step?.kind === 'errors'}
        title={step ? `Không nhập được ${step.fileName}` : ''}
        onCancel={close}
        width={640}
        {...modalProps}
        footer={[
          ...(step?.kind === 'errors' ? [<ImportErrorsButton key="download" fileName={step.fileName} errors={step.errors} />] : []),
          <Button key="close" onClick={close}>Đóng</Button>,
        ]}
      >
        {step?.kind === 'errors' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: space.md }}>
            <Alert type="error" showIcon message={`${COUNT.format(step.errors.length)} lỗi · phiếu chưa được lưu`} />
            <Table<ImportIssue & { key: number }>
              rowKey="key"
              dataSource={step.errors.map((issue, key) => ({ ...issue, key }))}
              pagination={tablePagination(step.errors.length)}
              columns={[
                {
                  title: 'Dòng',
                  dataIndex: 'row',
                  align: 'center',
                  width: 90,
                  render: (row: number | null) => (row === null ? MISSING : String(row)),
                },
                { title: 'Lỗi', dataIndex: 'message' },
              ]}
            />
          </div>
        )}
      </Modal>

      <VtImportPreviewModal
        open={preview !== null}
        title="phiếu đề xuất"
        fileName={preview?.fileName ?? ''}
        preview={preview?.review.preview ?? null}
        warnings={preview ? [
          ...preview.parsed.warnings,
          ...(warning === null ? [] : [{ row: null, message: warning }]),
        ] : []}
        notes={preview?.review.preview.notes ?? []}
        controls={preview && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: space.sm }}>
            <span style={{ ...type.body, color: palette.textSecondary }}>
              {`Phiếu ${preview.parsed.number} · ngày ${formatDay(preview.parsed.requestDate)}`}
            </span>
            <div style={{ maxWidth: 360 }}>
              <VtProjectSelect
                projects={masters.projects}
                value={previewProject}
                onChange={(id) => {
                  setSaveError(null)
                  setPreviewProject(id)
                }}
                mode="input"
                ariaLabel="Chọn dự án của phiếu"
              />
            </div>
          </div>
        )}
        saving={saving}
        error={saveError ?? conflict}
        // Nothing to save without a project, under another project's number, or when nothing changed.
        switching={previewProject === null || conflict !== null || preview?.review.unchanged === true}
        okText="Lưu phiếu"
        onOk={() => void save()}
        onCancel={close}
      />
    </>
  )
}
