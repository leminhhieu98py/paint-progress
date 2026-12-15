import { Alert, Button, Modal, Table } from 'antd'
import type { ReactNode } from 'react'
import { KeyFacts } from '../../../components/KeyFacts'
import { modalProps } from '../../../components/modalChrome'
import { StatusPill, type StatusTone } from '../../../components/StatusPill'
import { tablePagination } from '../../../components/tablePagination'
import { useTypeScale } from '../../../components/typeScale'
import { groupIssues, type ImportIssue } from '../../../domain/vattu/imports/common'
import { palette, space } from '../../../theme'
import type { VtImportPreview } from './vtImport'
import { VtLongText } from './VtLongText'

type Line = VtImportPreview['lines'][number]

const CHANGE: Record<Line['change'], { label: string; tone: StatusTone }> = {
  added: { label: 'Thêm', tone: 'ok' },
  changed: { label: 'Sửa', tone: 'info' },
  removed: { label: 'Xoá', tone: 'warn' },
  cancelled: { label: 'Huỷ', tone: 'warn' },
  skipped: { label: 'Bỏ qua', tone: 'off' },
}

const COUNT = new Intl.NumberFormat('vi-VN')

/** The longest warning list said as lines: a 20 000-row file can raise thousands; the rest is counted. */
const MAX_LISTED = 200

/**
 * The preview of a Vật tư import (VT-XLS "kiểm tra lỗi trước khi cập
 * nhật"): the file and its counts, the warnings (which never block), the
 * old → new lines, and what the confirm does -- the file's notes, the
 * spec's consequences, its dangers in the danger tone, the import log line
 * (where the module keeps one).
 * Nothing is written until `onOk`.
 */
export function VtImportPreviewModal({
  open, title, fileName, preview, warnings, notes, controls, saving, error, switching, logged = true, okText, onOk, onCancel,
}: {
  open: boolean
  title: string
  fileName: string
  preview: VtImportPreview | null
  /** The parser's warnings and the preview's, together. */
  warnings: ImportIssue[]
  /** The parser's notes and the preview's, together. */
  notes: string[]
  /** The mode switch and the spec's option switches, above everything else. */
  controls?: ReactNode
  saving: boolean
  error: string | null
  /** A mode is being computed: no confirm until its preview is in. */
  switching: boolean
  /** The confirm is written to the import log, said as the last line; false where there is none (Gói thầu). */
  logged?: boolean
  okText: string
  onOk: () => void
  onCancel: () => void
}) {
  const type = useTypeScale()
  const dangers = preview?.dangers ?? []
  // One line per message, its rows as ranges: 49 × "Đơn giá âm" is one line, not 49.
  const warningLines = groupIssues(warnings)
  const shownWarnings = warningLines.slice(0, MAX_LISTED)
  const moreWarnings = warningLines.length - shownWarnings.length

  return (
    <Modal
      open={open}
      title={`Xem trước ${title}`}
      onCancel={onCancel}
      width={760}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onCancel}>Huỷ</Button>,
        <Button key="ok" type="primary" danger={dangers.length > 0} loading={saving} disabled={switching} onClick={onOk}>
          {okText}
        </Button>,
      ]}
    >
      {preview !== null && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: space.md }}>
          {controls}
          {error !== null && <Alert type="error" showIcon message={error} />}
          <div style={{ display: 'flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
            <span style={type.bodyStrong}>{fileName}</span>
            <KeyFacts
              facts={preview.counts.map((c) => ({
                value: COUNT.format(c.value),
                label: c.label,
                tone: c.tone === 'warn' || c.tone === 'danger' ? 'warning' as const : 'neutral' as const,
              }))}
            />
          </div>
          {warnings.length > 0 && (
            <Alert
              type="warning"
              showIcon
              message={`${COUNT.format(warnings.length)} cảnh báo`}
              description={(
                <ul style={{ margin: 0, paddingInlineStart: space.lg }}>
                  {shownWarnings.map((line, i) => <li key={i}>{line}</li>)}
                  {moreWarnings > 0 && <li>{`và ${COUNT.format(moreWarnings)} dòng cảnh báo khác`}</li>}
                </ul>
              )}
            />
          )}
          {preview.lines.length > 0 && (
            <Table<Line>
              rowKey="key"
              dataSource={preview.lines}
              pagination={tablePagination(preview.lines.length)}
              scroll={{ x: 'max-content' }}
              columns={[
                {
                  title: 'Thay đổi',
                  dataIndex: 'change',
                  align: 'center',
                  width: 110,
                  render: (change: Line['change']) => <StatusPill tone={CHANGE[change].tone}>{CHANGE[change].label}</StatusPill>,
                },
                { title: 'Dòng dữ liệu', dataIndex: 'label', render: (v: string) => <VtLongText text={v} /> },
                { title: 'Cũ', dataIndex: 'from', align: 'center', render: (v: string | null) => <VtLongText text={v} maxWidth={240} center /> },
                { title: 'Mới', dataIndex: 'to', align: 'center', render: (v: string | null) => <VtLongText text={v} maxWidth={240} center /> },
              ]}
            />
          )}
          <ul
            aria-label="Hệ quả"
            style={{
              margin: 0,
              padding: `${space.md}px ${space.lg}px ${space.md}px ${space.xxl}px`,
              display: 'flex',
              flexDirection: 'column',
              gap: space.xs,
              ...type.body,
              color: palette.textSecondary,
              background: palette.bgSubtle,
              border: `1px solid ${palette.borderSplit}`,
              borderRadius: 11,
            }}
          >
            {notes.map((n) => <li key={`n:${n}`}>{n}</li>)}
            {(preview.consequences ?? []).map((c) => <li key={`c:${c}`}>{c}</li>)}
            {dangers.map((d) => <li key={`d:${d}`} style={{ ...type.bodyStrong, color: palette.error }}>{d}</li>)}
            {logged && <li>Lần import được ghi vào lịch sử import.</li>}
          </ul>
        </div>
      )}
    </Modal>
  )
}
