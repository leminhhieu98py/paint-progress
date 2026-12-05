import { Alert, App, Spin } from 'antd'
import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { InfoTip } from '../../../components/InfoTip'
import { useTypeScale } from '../../../components/typeScale'
import type { VtImportContext } from '../../../domain/vattu/imports/common'
import type { VtTemplateKind } from '../../../lib/vattu/templates'
import { palette, space } from '../../../theme'
import { showImageFailures, useImageUploadProgress, type ModalApi } from '../catalogue/catalogueImportReport'
import { VtImportFlow } from '../components/VtImportFlow'
import type { VtImportSpec } from '../components/vtImport'
import { assetsSpec } from '../imports/assetsImport'
import { catalogueSpec } from '../imports/catalogueImport'
import { importContext } from '../imports/importContext'
import { issueHistorySpec } from '../imports/issueHistoryImport'
import { openingSpec } from '../imports/openingImport'
import { projectsSpec } from '../imports/projectsImport'
import { requestHistorySpec } from '../imports/requestHistoryImport'
import type { VtMasters } from '../vtMasters'

/** A history import: its spec, said once, and when it is used. */
interface HistoryImport {
  kind: VtTemplateKind
  title: string
  info: string
  flow: (ctx: VtImportContext, onDone: () => void, modal: ModalApi) => ReactNode
}

/** `report` says what the import's result needs said beyond its counts (the catalogue's images that failed). */
function historyImport<P, R>(spec: VtImportSpec<P, R>, info: string, report?: (r: R, modal: ModalApi) => void): HistoryImport {
  return {
    kind: spec.kind,
    title: spec.title,
    info,
    flow: (ctx, onDone, modal) => (
      <VtImportFlow<P, R>
        spec={spec}
        ctx={ctx}
        primary={false}
        onDone={(r) => {
          report?.(r, modal)
          onDone()
        }}
      />
    ),
  }
}

/** The history imports, in the order Linh's workbook is loaded (spec §16). */
const IMPORTS: HistoryImport[] = [
  historyImport(projectsSpec, 'Sheet DIM_DuAN: thêm dự án mới, cập nhật giám sát trưởng và ngày theo mã.'),
  historyImport(
    catalogueSpec,
    'Sheet DIM_Vattu: thêm hoặc cập nhật vật tư theo mã, kèm ảnh trong cột Hình ảnh vật tư.',
    (r, modal) => showImageFailures(modal, r.imageFailures),
  ),
  historyImport(assetsSpec, 'Sheet DIM_MMTB: thêm tài sản mới, bỏ qua Mã quản lý đã có.'),
  historyImport(requestHistorySpec, 'Sheet FACT_Request: thêm phiếu đề xuất cũ cùng các lần giao, bỏ qua phiếu đã có.'),
  historyImport(issueHistorySpec, 'Sheet FACT_CapPhat: thêm phiếu cấp phát cũ, bỏ qua phiếu đã có.'),
  historyImport(openingSpec, 'Tồn đầu theo kho, vị trí và batch, ghi vào Ngày tồn đầu.'),
]

const KINDS: VtTemplateKind[] = IMPORTS.map((i) => i.kind)

/**
 * Import lịch sử (VT-CFG): the standard import flow of each history file.
 * The context they parse against is read once and again after each import.
 */
export function HistoryImportSection({ masters, onImported }: {
  masters: VtMasters
  /** An import was written: the masters and the import log are read again. */
  onImported: () => Promise<unknown>
}) {
  const type = useTypeScale()
  const { modal } = App.useApp()
  useImageUploadProgress()
  const [ctx, setCtx] = useState<{ base: VtMasters; value: VtImportContext } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    importContext(masters, true, KINDS).then(
      (value) => { if (live) setCtx({ base: masters, value }) },
      (e: unknown) => { if (live) setError((e as Error).message) },
    )
    return () => {
      live = false
    }
  }, [masters])

  if (error !== null) return <Alert type="error" showIcon message="Không tải được dữ liệu để import" description={error} />
  // The context of older masters is not offered: an import parses against what is stored now.
  if (ctx === null || ctx.base !== masters) return <Spin />

  const rows: ReactNode[] = IMPORTS.map(({ kind, title, info, flow }, i) => (
    <Fragment key={kind}>
      {i > 0 && <div style={{ borderTop: `1px solid ${palette.borderSplit}` }} />}
      <div style={{ display: 'flex', alignItems: 'center', gap: space.md, flexWrap: 'wrap', padding: `${space.sm}px 0` }}>
        <span style={{ ...type.bodyStrong, flex: '1 1 200px', display: 'inline-flex', alignItems: 'center', gap: space.xs }}>
          {title}
          <InfoTip text={info} />
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: space.sm }}>
          {flow(ctx.value, () => void onImported(), modal)}
        </span>
      </div>
    </Fragment>
  ))
  return <div style={{ display: 'flex', flexDirection: 'column', maxWidth: 720 }}>{rows}</div>
}
