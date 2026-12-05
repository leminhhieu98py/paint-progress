import type { SheetRows } from '../../piping/imports'
import type { BatchInput } from '../../../lib/vattuApi/stock'
import type { DayKey, MaterialGroup, Person, RequestLine } from '../types'

/**
 * The row shapes the Vật tư parsers hand to the import screens (contract §4.6).
 * Each is the camelCase mirror of what the matching commit RPC takes (§3.1,
 * §3.3); `row` is always the sheet row (the STT for a purchase request) that
 * errors and previews name.
 */

/** An image embedded in a sheet, by its top-left anchor cell (contract §4.5). */
export interface SheetImage {
  sheetName: string
  /** 1-based top-left anchor row. */
  row: number
  /** 1-based top-left anchor column. */
  col: number
  extension: 'png' | 'jpeg' | 'gif'
  data: Uint8Array
}

/** A workbook as `lib/vattu/xlsx.ts` reads it: every sheet's cells, plus its images when asked. */
export interface VtWorkbook {
  sheets: SheetRows[]
  images: SheetImage[]
}

/** One field that an import would change: the label shown in the preview, old and new value. */
export interface FieldChange {
  field: string
  from: string | number | boolean | null
  to: string | number | boolean | null
}

export interface CatalogueRow {
  row: number
  code: string
  name: string
  grp: MaterialGroup
  unit: string
  /** Null = keep the stored value (contract §3.1 `vt_import_materials`). */
  unitPrice: number | null
  warnThreshold: number | null
  spec: string | null
  active: boolean | null
  batchTracked: boolean | null
  image: SheetImage | null
}

export interface ProjectImportRow {
  row: number
  code: string
  name: string
  manager: string | null
  startDate: DayKey | null
  endDate: DayKey | null
}

export interface BudgetImportRow {
  row: number
  projectId: string
  materialId: string
  unit: string
  qty: number
  note: string | null
}

/** The batch of a stock row (`BatchJson`), as `lib/vattuApi/stock.ts` sends it. */
export type { BatchInput } from '../../../lib/vattuApi/stock'

export interface OpeningImportRow {
  row: number
  materialId: string
  warehouseId: string
  locationId: string | null
  batch: BatchInput | null
  qty: number
}

export interface RequestHistoryDelivery {
  row: number
  deliveredOn: DayKey
  qty: number
  warehouseId: string | null
}

export interface RequestHistoryLine {
  /** The first sheet row of the line (duplicates are merged into it, B14). */
  row: number
  materialId: string
  unit: string
  qty: number
  needBy: DayKey | null
  ycxkNo: string | null
  note: string | null
  deliveries: RequestHistoryDelivery[]
}

/** One request of a FACT_Request file (contract §3.3 `vt_import_request_history`). */
export interface RequestHistoryRequest {
  number: string
  projectCode: string
  requestDate: DayKey
  lines: RequestHistoryLine[]
}

export interface IssueHistoryLine {
  row: number
  materialId: string
  unit: string
  qty: number
}

/** One historical issue: the rows of one (project, date, requester, issuer, receiver) (ISS-5). */
export interface IssueHistoryIssue {
  projectCode: string
  issuedOn: DayKey
  requesterName: string | null
  issuerName: string | null
  receiverName: string | null
  lines: IssueHistoryLine[]
}

export interface AssetImportRow {
  row: number
  mgmtCode: string
  materialId: string | null
  name: string
  fullName: string | null
  model: string | null
  maker: string | null
  unit: string | null
  team: string | null
  dept: string | null
  remark: string | null
  /** Null when "Dự án" is blank or names a warehouse. */
  projectCode: string | null
  /** "Dự án" naming a warehouse (KX…): the asset is in stock there. */
  kxWarehouseId: string | null
  receivedOn: DayKey | null
  /** "Ngày trả" up to today: returned to stock. */
  returnedOn: DayKey | null
  /** "Ngày trả" after today: a due date, the asset stays issued (R-MMTBDUE). */
  returnDueOn: DayKey | null
  holderCode: string | null
  holderName: string | null
  /** "Vị trí sử dụng/lưu kho" naming a warehouse; null = the server's KXDVTH fallback. */
  placeWarehouseId: string | null
}

/**
 * A Word document's text as `lib/vattu/docx.ts` reads it (contract §4.5): the
 * body's paragraphs (outside tables, blank ones dropped, trimmed) and every
 * table in document order -- a nested table is a table of its own -- as rows
 * of cell texts (a cell's paragraphs joined with ' ', trimmed).
 */
export interface DocContent {
  paragraphs: string[]
  tables: string[][][]
}

/** One line of a purchase-request document; `row` is its STT. */
export interface PdxLine {
  row: number
  seq: number
  materialId: string
  code: string
  unit: string
  qty: number
  qtyOnHand: number | null
  needBy: DayKey | null
}

export interface PdxParseResult {
  number: string | null
  requestDate: DayKey | null
  /** The one project whose code starts with the token after "YCDX-"; the user confirms it (Q21). */
  suggestedProjectId: string | null
  /** Empty whenever `errors` is not. */
  lines: PdxLine[]
  errors: Array<{ row: number | null; message: string }>
  warnings: Array<{ row: number | null; message: string }>
}

export interface RequestDiff {
  added: PdxLine[]
  changed: Array<{ lineId: string; from: RequestLine; to: PdxLine }>
  removed: Array<{ lineId: string; blocked: boolean }>
  unchanged: PdxLine[]
  errors: Array<{ row: number | null; message: string }>
}

/** How the names of a history file meet Nhân lực and the accounts (B2/B3). */
export interface PeoplePreview {
  /** Names that match an employee (by name, or by the part after " - " of "MC… - Name"). */
  matched: Array<{ name: string; person: Person }>
  /** Names that match an account only: shown "khớp tài khoản". */
  accounts: Array<{ name: string; person: Person }>
  /** Names the import creates as employees. */
  toCreate: string[]
}

/** One unknown project code as the history RPCs take it (contract §3.3); null project = "Tạo dự án cũ (Ngưng)". */
export type { ProjectMapEntry } from '../../../lib/vattuApi/history'
