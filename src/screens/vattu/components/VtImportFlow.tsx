import { UploadOutlined } from '@ant-design/icons'
import { Alert, App, Button, Modal, Segmented, Select, Switch, Table, Upload } from 'antd'
import { useRef, useState } from 'react'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { IconAction } from '../../../components/IconAction'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps } from '../../../components/searchSelect'
import { tablePagination } from '../../../components/tablePagination'
import { useTypeScale } from '../../../components/typeScale'
import type {
  ImportIssue, ProjectMapping, VtImportContext, VtParseResult,
} from '../../../domain/vattu/imports/common'
import type { VtWorkbook } from '../../../domain/vattu/imports/types'
import { MISSING } from '../../../domain/vattu/format'
import { codeKey, similarProjects } from '../../../domain/vattu/text'
import type { VtTemplateKind } from '../../../lib/vattu/templates'
import { palette, space } from '../../../theme'
import { ImportErrorsButton } from './ImportErrorsButton'
import type { VtImportFlowContext, VtImportOption, VtImportPreview, VtImportSpec } from './vtImport'
import { VtImportPreviewModal } from './VtImportPreviewModal'

const COUNT = new Intl.NumberFormat('vi-VN')
const NO_DATA_ROWS = 'File không có dòng dữ liệu nào'
const OK_TEXT = 'Xác nhận import'
/** The "Mã dự án lạ" choice that creates an old, inactive project (C17); a select cannot hold `{ create: true }`. */
const CREATE = '__create__'

type Step<P> =
  | { kind: 'errors'; fileName: string; errors: ImportIssue[]; mode: string | null; workbook?: VtWorkbook }
  | { kind: 'mapping'; fileName: string; parsed: VtParseResult<P>; mode: string | null; workbook: VtWorkbook; mapping: ProjectMapping }
  | {
    kind: 'preview'; fileName: string; parsed: VtParseResult<P>; mode: string | null; workbook: VtWorkbook
    mapping: ProjectMapping; preview: VtImportPreview
  }

/**
 * The one import flow of Vật tư (VT-XLS, contract §5.2), the behaviour of
 * Piping's PlanImportFlow: "Tải file mẫu" (an icon action) downloads the
 * spec's template; the upload button reads the picked workbook in the
 * browser and parses it. Then either
 * - the row errors, paginated -- nothing is written, no half import;
 * - or, when the file names project codes no project has, the "Mã dự án
 *   lạ" step (C17): each code is mapped to an existing project or to "Tạo
 *   dự án cũ (Ngưng)" (the default; the admin's only -- CR-8), with a hint
 *   where a similar code exists;
 * - then the preview of what the confirm changes, with the mode switch
 *   when the spec has modes (re-parsing the file in the mode picked).
 * The spec's options are switches in the preview, back at their defaults
 * for every file. A preview with dangers asks for XOÁ typed. The write is the spec's; the
 * success message carries the preview's counts.
 */
export function VtImportFlow<P, R, C extends VtImportFlowContext = VtImportContext>({ spec, ctx, primary = true, onDone }: {
  spec: VtImportSpec<P, R, C>
  ctx: C
  primary?: boolean
  onDone: (r: R) => void
}) {
  const { message } = App.useApp()
  const type = useTypeScale()
  const [reading, setReading] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [step, setStep] = useState<Step<P> | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [arming, setArming] = useState(false)
  const [switching, setSwitching] = useState<string | null>(null)
  const [optionValues, setOptionValues] = useState<Record<string, boolean>>(() => defaultsOf(spec.options))
  /** Set synchronously: a fast double click must not import twice. */
  const committing = useRef(false)
  /** Only the last evaluation lands: a slow preview of an earlier pick is dropped. */
  const evaluation = useRef(0)

  const downloadTemplate = async () => {
    setDownloading(true)
    try {
      // The spec's own template (CR3-1): the Vật tư templates are not loaded at all.
      if (spec.template) {
        const [{ blob, fileName }, { downloadWorkbook }] = await Promise.all([
          spec.template(),
          import('../../../lib/projectReport'),
        ])
        downloadWorkbook(blob, fileName)
        return
      }
      const [{ buildVtTemplate, vtTemplateFileName }, { downloadWorkbook }] = await Promise.all([
        import('../../../lib/vattu/templates'),
        import('../../../lib/projectReport'),
      ])
      const kind = spec.kind as VtTemplateKind
      downloadWorkbook(await buildVtTemplate(kind), vtTemplateFileName(kind))
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setDownloading(false)
    }
  }

  /** The preview of the parsed rows with every unknown code mapped; a refusal of the spec is one file error. */
  const toPreview = async (
    fileName: string, workbook: VtWorkbook, parsed: VtParseResult<P>, mode: string | null, mapping: ProjectMapping,
  ): Promise<Step<P>> => {
    try {
      const preview = await spec.preview(parsed.rows, ctx, mode, mapping)
      return { kind: 'preview', fileName, workbook, parsed, mode, mapping, preview }
    } catch (e) {
      return { kind: 'errors', fileName, errors: [{ row: null, message: (e as Error).message }], mode, workbook }
    }
  }

  /** The file in one mode: its errors, the "Mã dự án lạ" step while a code has no answer, or its preview. */
  const evaluate = async (
    fileName: string, workbook: VtWorkbook, mode: string | null, mapping: ProjectMapping,
  ): Promise<Step<P>> => {
    let parsed: VtParseResult<P>
    try {
      parsed = spec.parse(workbook, ctx, mode)
    } catch (e) {
      return { kind: 'errors', fileName, errors: [{ row: null, message: (e as Error).message }], mode, workbook }
    }
    // A header with no data (the template sent back untouched) is refused like any other error.
    const errors = parsed.errors.length > 0 || parsed.rows.length > 0 ? parsed.errors : [{ row: null, message: NO_DATA_ROWS }]
    if (errors.length > 0) return { kind: 'errors', fileName, errors, mode, workbook }
    const unanswered = parsed.unknownProjectCodes.filter((c) => mapping[codeKey(c)] === undefined)
    if (unanswered.length > 0) {
      const next: ProjectMapping = { ...mapping }
      // C17: "Tạo dự án cũ (Ngưng)" by default -- for the admin, who alone may create one (CR-8).
      if (ctx.isAdmin) for (const c of unanswered) next[codeKey(c)] = { create: true }
      return { kind: 'mapping', fileName, workbook, parsed, mode, mapping: next }
    }
    return toPreview(fileName, workbook, parsed, mode, pickMapping(mapping, parsed.unknownProjectCodes))
  }

  const read = async (file: File) => {
    setReading(true)
    evaluation.current += 1
    setSwitching(null)
    const mode = spec.modes?.[0]?.value ?? null
    setOptionValues(defaultsOf(spec.options))
    try {
      const { readVtWorkbook } = await import('../../../lib/vattu/xlsx')
      const workbook = await readVtWorkbook(file, { images: spec.withImages === true })
      setSaveError(null)
      setStep(await evaluate(file.name, workbook, mode, {}))
    } catch (e) {
      // A file that cannot be opened at all (too big, not .xlsx): one file-level error.
      setStep({ kind: 'errors', fileName: file.name, errors: [{ row: null, message: (e as Error).message }], mode })
    } finally {
      setReading(false)
    }
  }

  const switchMode = async (mode: string) => {
    if (step?.workbook === undefined || saving) return
    const token = ++evaluation.current
    if (mode === step.mode) {
      setSwitching(null)
      return
    }
    setSwitching(mode)
    const next = await evaluate(step.fileName, step.workbook, mode, 'mapping' in step ? step.mapping : {})
    if (token !== evaluation.current) return
    setSaveError(null)
    setStep(next)
    setSwitching(null)
  }

  const continueMapping = async () => {
    if (step?.kind !== 'mapping') return
    const token = ++evaluation.current
    const next = await toPreview(
      step.fileName, step.workbook, step.parsed, step.mode, pickMapping(step.mapping, step.parsed.unknownProjectCodes),
    )
    if (token === evaluation.current) setStep(next)
  }

  const confirm = async () => {
    if (step?.kind !== 'preview' || committing.current) return
    committing.current = true
    setSaving(true)
    setSaveError(null)
    try {
      const warnings = step.parsed.warnings.length + step.preview.warnings.length
      const result = await spec.commit({
        rows: step.parsed.rows,
        mode: step.mode,
        mapping: step.mapping,
        options: optionValues,
        fileName: step.fileName,
        summary: {
          sheet: step.parsed.sheetName,
          rows: step.parsed.rowCount,
          warnings,
          ...(spec.modes ? { mode: step.mode } : {}),
          ...optionValues,
        },
        workbook: step.workbook,
      })
      const counts = step.preview.counts.map((c) => `${COUNT.format(c.value)} ${c.label}`).join(', ')
      message.success(counts === '' ? `Đã import ${spec.title}` : `Đã import ${spec.title}: ${counts}`)
      setArming(false)
      setStep(null)
      onDone(result)
    } catch (e) {
      setSaveError((e as Error).message)
    } finally {
      committing.current = false
      setSaving(false)
    }
  }

  const close = () => {
    if (saving) return
    evaluation.current += 1
    setSwitching(null)
    setArming(false)
    setStep(null)
  }

  const modes = spec.modes ?? []
  const modeSwitch = modes.length > 0 && step?.workbook !== undefined && (
    <Segmented<string>
      aria-label="Chế độ import"
      value={switching ?? step.mode ?? modes[0].value}
      disabled={saving}
      onChange={(mode) => void switchMode(mode)}
      options={modes.map(({ value, label }) => ({ value, label }))}
      style={{ alignSelf: 'flex-start' }}
    />
  )
  const optionSwitches = (spec.options ?? []).map((o) => (
    <span key={o.key} style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm, ...type.body }}>
      <Switch
        aria-label={o.label}
        checked={optionValues[o.key] ?? o.defaultValue}
        disabled={saving}
        onChange={(on) => setOptionValues((v) => ({ ...v, [o.key]: on }))}
      />
      <span aria-hidden>{o.label}</span>
    </span>
  ))
  const dangers = step?.kind === 'preview' ? step.preview.dangers ?? [] : []

  return (
    <>
      <IconAction verb="template" label="Tải file mẫu" loading={downloading} onClick={() => void downloadTemplate()} />
      <Upload
        accept=".xlsx"
        disabled={reading}
        showUploadList={false}
        maxCount={1}
        beforeUpload={(file) => {
          void read(file)
          // Nothing is uploaded anywhere: the file is read in the browser.
          return false
        }}
      >
        <Button type={primary ? 'primary' : 'default'} icon={<UploadOutlined aria-hidden />} loading={reading}>
          {spec.importText}
        </Button>
      </Upload>

      <Modal
        open={step?.kind === 'errors'}
        title={step ? `Không import được ${step.fileName}` : ''}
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
            {modeSwitch}
            <Alert type="error" showIcon message={`${COUNT.format(step.errors.length)} lỗi · chưa có dòng nào được import`} />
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

      <Modal
        open={step?.kind === 'mapping'}
        title="Mã dự án lạ"
        onCancel={close}
        width={720}
        {...modalProps}
        footer={[
          <Button key="cancel" onClick={close}>Huỷ</Button>,
          <Button
            key="ok"
            type="primary"
            disabled={step?.kind !== 'mapping'
              || step.parsed.unknownProjectCodes.some((c) => step.mapping[codeKey(c)] === undefined)}
            onClick={() => void continueMapping()}
          >
            Tiếp tục
          </Button>,
        ]}
      >
        {step?.kind === 'mapping' && (
          <Table<{ code: string }>
            rowKey="code"
            dataSource={step.parsed.unknownProjectCodes.map((code) => ({ code }))}
            pagination={tablePagination(step.parsed.unknownProjectCodes.length)}
            columns={[
              { title: 'Mã dự án', dataIndex: 'code', width: 160 },
              {
                title: 'Dự án',
                key: 'project',
                render: (_: unknown, { code }) => {
                  const choice = step.mapping[codeKey(code)]
                  const similar = similarProjects(code, ctx.projects)
                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: space.xs }}>
                      <Select
                        aria-label={`Dự án cho ${code}`}
                        placeholder="Chọn dự án"
                        {...searchSelectProps}
                        style={{ width: '100%' }}
                        value={choice === undefined ? null : 'projectId' in choice ? choice.projectId : CREATE}
                        onChange={(v: string) => setStep({
                          ...step,
                          mapping: { ...step.mapping, [codeKey(code)]: v === CREATE ? { create: true } : { projectId: v } },
                        })}
                        options={[
                          ...(ctx.isAdmin ? [{ value: CREATE, label: 'Tạo dự án cũ (Ngưng)' }] : []),
                          ...ctx.projects.map((p) => ({
                            value: p.id,
                            label: `${p.name} (${p.code})${p.active ? '' : ' (Ngưng)'}`,
                          })),
                        ]}
                      />
                      {similar.length > 0 && (
                        <span style={{ ...type.caption, color: palette.textSecondary }}>
                          {`Có thể là ${similar.map((p) => `${p.name} (${p.code})`).join(', ')}`}
                        </span>
                      )}
                    </div>
                  )
                },
              },
            ]}
          />
        )}
      </Modal>

      <VtImportPreviewModal
        open={step?.kind === 'preview'}
        title={spec.title}
        fileName={step?.fileName ?? ''}
        preview={step?.kind === 'preview' ? step.preview : null}
        warnings={step?.kind === 'preview' ? [...step.parsed.warnings, ...step.preview.warnings] : []}
        notes={step?.kind === 'preview' ? [...step.parsed.notes, ...step.preview.notes] : []}
        controls={(modeSwitch || optionSwitches.length > 0) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: space.sm }}>
            {modeSwitch}
            {optionSwitches}
          </div>
        )}
        saving={saving}
        error={saveError}
        switching={switching !== null}
        logged={spec.logged !== false}
        okText={OK_TEXT}
        onOk={() => (dangers.length > 0 ? setArming(true) : void confirm())}
        onCancel={close}
      />

      <ConsequenceModal
        open={arming && step?.kind === 'preview'}
        tone="danger"
        title={`Import ${spec.title}?`}
        consequences={dangers}
        confirmText="XOÁ"
        confirmLabel="Gõ XOÁ để xác nhận"
        okText={OK_TEXT}
        confirmLoading={saving}
        error={saveError}
        onOk={() => void confirm()}
        onCancel={() => !saving && setArming(false)}
      />
    </>
  )
}

function defaultsOf(options: ReadonlyArray<VtImportOption> | undefined): Record<string, boolean> {
  return Object.fromEntries((options ?? []).map((o) => [o.key, o.defaultValue]))
}

/** The answers for the file's unknown codes only: a code of another mode's parse is not sent. */
function pickMapping(mapping: ProjectMapping, codes: string[]): ProjectMapping {
  const out: ProjectMapping = {}
  for (const c of codes) {
    const answer = mapping[codeKey(c)]
    if (answer !== undefined) out[codeKey(c)] = answer
  }
  return out
}
