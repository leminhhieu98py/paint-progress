import type { StatusTone } from '../../../components/StatusPill'
import type {
  ImportIssue, ProjectMapping, VtImportContext, VtParseResult,
} from '../../../domain/vattu/imports/common'
import type { VtWorkbook } from '../../../domain/vattu/imports/types'
import type { VtTemplateKind } from '../../../lib/vattu/templates'

/** A yes/no choice of an import, shown as a switch in its preview ("Đóng các dòng lịch sử", B31). */
export interface VtImportOption {
  key: string
  label: string
  defaultValue: boolean
}

/**
 * What `VtImportFlow` itself reads of the context: the projects the "Mã dự án
 * lạ" step maps to, and whether the user may create one (CR-8). The rest is
 * the spec's own (R3-SEAMS: Gói thầu passes a context of its own).
 */
export type VtImportFlowContext = Pick<VtImportContext, 'isAdmin' | 'projects'>

/**
 * One Excel import of Vật tư (VT-XLS, contract §5.2), as `VtImportFlow`
 * runs it: the template of `kind`, the pure parser, the preview of what the
 * confirm changes against what is stored, and the write. The flow owns the
 * steps -- errors, "Mã dự án lạ", mode, preview, typed confirm -- and the
 * spec what is specific to its data (the specs live in `vattu/imports/`).
 */
export interface VtImportSpec<P, R, C extends VtImportFlowContext = VtImportContext> {
  /**
   * A Vật tư template kind for a spec on the Vật tư context, so its kind
   * stays checked; any name for a spec on a context of its own, which then
   * brings its `template`.
   */
  kind: C extends VtImportContext ? VtTemplateKind : string
  /** A template of the caller's own; absent = `buildVtTemplate(kind)` as for every Vật tư import. */
  template?: () => Promise<{ blob: Blob; fileName: string }>
  /** What is imported, in the preview's title and the success message: "Danh mục". */
  title: string
  /** The upload button's text: "Nhập Danh mục". */
  importText: string
  /** False for an import of a module with no import log (Gói thầu): its preview claims none. Absent = logged. */
  logged?: boolean
  /** Read the images embedded in the sheets (the catalogue's Hình ảnh column). */
  withImages?: boolean
  /** A mode switch offered with the file (budget: Plan | Update Plan); the first is the default. */
  modes?: ReadonlyArray<{ value: string; label: string }>
  /** Switches offered in the preview, each at its default for every new file; their values go to the write and the log summary. */
  options?: ReadonlyArray<VtImportOption>
  parse: (wb: VtWorkbook, ctx: C, mode: string | null) => VtParseResult<P>
  preview: (rows: P[], ctx: C, mode: string | null, mapping: ProjectMapping) => VtImportPreview | Promise<VtImportPreview>
  commit: (i: {
    rows: P[]
    mode: string | null
    mapping: ProjectMapping
    options: Record<string, boolean>
    fileName: string
    summary: Record<string, unknown>
    workbook: VtWorkbook
  }) => Promise<R>
}

/** What a confirmed import would change, as the spec's diff counts it. */
export interface VtImportPreview {
  /** The facts beside the file name ("2 thêm", "1 sửa"), also the success message's counts. */
  counts: Array<{ label: string; value: number; tone?: StatusTone }>
  lines: Array<{
    key: string
    /** `cancelled`: a stored row the file no longer has, kept but cancelled (a request line, PDX-3). */
    change: 'added' | 'changed' | 'removed' | 'cancelled' | 'skipped'
    label: string
    from: string | null
    to: string | null
  }>
  /** Shown with the parser's own warnings. */
  warnings: ImportIssue[]
  /** Lines about the file as a whole, with the parser's notes. */
  notes: string[]
  /** What else the confirm does, one sentence each. */
  consequences?: string[]
  /** What the confirm destroys, one sentence each: said in the danger tone, and XOÁ must be typed. */
  dangers?: string[]
}
