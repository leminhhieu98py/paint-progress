import {
  HEADER_SCAN_ROWS,
  normalizeHeader,
  parseDayCell,
  parseDecimalText,
  parseNumberCell,
  textCell,
  type CellValue,
  type ImportIssue,
  type ParseResult,
  type SheetRows,
} from '../../piping/imports'
import { codeKey, unitKey } from '../text'
import type { Asset, Batch, BudgetLine, DayKey, Issue, Location, Material, MaterialGroup, Person, Request, Settings, StockRow, VtProject, Warehouse } from '../types'

/**
 * Shared rules of the Vật tư imports (spec §17, contract §4.6).
 *
 * Pure, like `domain/piping/imports.ts` whose cell readers it reuses:
 * `lib/vattu/xlsx.ts` and `lib/vattu/docx.ts` turn a file into values, the
 * parsers here find the header, validate every row and diff against what is
 * stored. Nothing here writes.
 *
 * No half import: whenever `errors` is non-empty, `rows` is EMPTY. Errors and
 * warnings carry the sheet row number (the screen shows "Dòng N: …"), or null
 * for the file as a whole. Warnings and notes never block.
 */

export type { CellValue, ImportIssue, ParseResult, SheetRows }
export { HEADER_SCAN_ROWS, normalizeHeader, parseDayCell, parseDecimalText, parseNumberCell, textCell }

export const VT_MAX_IMPORT_ROWS = 20_000

/** A column the importer knows: its label (the template header), aliases, and whether the header row must have it. */
export interface VtColumn {
  label: string
  aliases: readonly string[]
  required?: boolean
}

export interface VtParseResult<P> extends ParseResult<P> {
  /** Preview lines about the file as a whole ("N dòng làm tròn 2 chữ số"). */
  notes: string[]
  /** Project codes of the file that no project has (the "Mã dự án lạ" step, C17), first spelling met. */
  unknownProjectCodes: string[]
}

/** The "Mã dự án lạ" answers, by `codeKey`: an existing project, or "Tạo dự án cũ (Ngưng)". */
export type ProjectMapping = Record<string /* codeKey */, { projectId: string } | { create: true }>

/** What the parsers check a file against: read by the import screen before parsing. */
export interface VtImportContext {
  today: DayKey
  settings: Settings
  materials: Material[]
  projects: VtProject[]
  warehouses: Warehouse[]
  locations: Location[]
  people: Person[]
  isAdmin: boolean
  budgetLines?: BudgetLine[]
  batches?: Batch[]
  stock?: StockRow[]
  assets?: Asset[]
  requests?: Request[]
  issues?: Issue[]
}

// ---------------------------------------------------------------------------
// Header and rows
// ---------------------------------------------------------------------------

/** The column of `spec` in a normalised header row; the label wins over an alias. -1 when absent. */
function columnOf(norm: string[], spec: VtColumn): number {
  const label = norm.indexOf(normalizeHeader(spec.label))
  if (label !== -1) return label
  const aliases = spec.aliases.map(normalizeHeader)
  return norm.findIndex((h) => h !== '' && aliases.includes(h))
}

/**
 * The first row, within `HEADER_SCAN_ROWS` of a sheet, that has every
 * required column. `preferSheet` (a sheet name, e.g. "DIM_Vattu") is looked at
 * first, so a workbook holding every sheet of Linh's file reads the right one;
 * the other sheets follow in workbook order. `headerRow` is the 1-based sheet
 * row of the header; `index` the 0-based column of every key (-1 when the
 * file does not have that optional column).
 */
export function findHeader(
  sheets: SheetRows[],
  columns: Record<string, VtColumn>,
  preferSheet?: string,
): { sheet: SheetRows; headerRow: number; index: Record<string, number> } | { error: ImportIssue } {
  if (sheets.length === 0) return { error: { row: null, message: 'File không có sheet nào' } }
  const prefer = preferSheet === undefined ? '' : normalizeHeader(preferSheet)
  const ordered = [
    ...sheets.filter((s) => prefer !== '' && normalizeHeader(s.name) === prefer),
    ...sheets.filter((s) => prefer === '' || normalizeHeader(s.name) !== prefer),
  ]
  const keys = Object.keys(columns)
  const required = keys.filter((k) => columns[k].required)
  for (const sheet of ordered) {
    const scan = Math.min(HEADER_SCAN_ROWS, sheet.rows.length)
    for (let i = 0; i < scan; i += 1) {
      const norm = (sheet.rows[i] ?? []).map((c) => normalizeHeader(textCell(c) ?? ''))
      const index: Record<string, number> = {}
      for (const k of keys) index[k] = columnOf(norm, columns[k])
      if (required.every((k) => index[k] !== -1)) return { sheet, headerRow: i + 1, index }
    }
  }
  const labels = required.map((k) => columns[k].label).join(', ')
  return { error: { row: null, message: `Không tìm thấy dòng tiêu đề có các cột: ${labels}` } }
}

export interface DataRow {
  /** The sheet row (1-based). */
  row: number
  cells: CellValue[]
}

/** The rows under the header that have anything in a known column, with their sheet row numbers. */
export function dataRows(sheet: SheetRows, headerRow: number, index: Record<string, number>): DataRow[] {
  const columns = Object.values(index).filter((c) => c >= 0)
  const out: DataRow[] = []
  for (let i = headerRow; i < sheet.rows.length; i += 1) {
    const cells = sheet.rows[i] ?? []
    if (columns.every((c) => textCell(cells[c] ?? null) === null)) continue
    out.push({ row: i + 1, cells })
  }
  return out
}

/** The cell of `column` (-1 = the file has no such column → blank). */
export function cellAt(cells: CellValue[], column: number): CellValue {
  return column < 0 ? null : (cells[column] ?? null)
}

/** A text cell, trimmed and NFC (Excel text may arrive decomposed); blank as null. */
export function nfcText(v: CellValue): string | null {
  const t = textCell(v)
  return t === null ? null : t.normalize('NFC')
}

export const TOO_MANY_ROWS: ImportIssue = { row: null, message: 'File vượt quá 20 000 dòng' }

export function emptyResult<P>(sheetName: string | null, errors: ImportIssue[], rowCount = 0): VtParseResult<P> {
  return { sheetName, rows: [], rowCount, errors, warnings: [], notes: [], unknownProjectCodes: [] }
}

export function finishResult<P>(
  sheetName: string,
  rows: P[],
  rowCount: number,
  errors: ImportIssue[],
  warnings: ImportIssue[],
  notes: string[],
  unknownProjectCodes: string[] = [],
): VtParseResult<P> {
  return { sheetName, rows: errors.length > 0 ? [] : rows, rowCount, errors, warnings, notes, unknownProjectCodes }
}

// ---------------------------------------------------------------------------
// Cell readers
// ---------------------------------------------------------------------------

/**
 * A quantity (PDX-2): "1,540" and "1.540" are thousands -- the sample request
 * has "1,540" m of hose, which `parseDecimalText` would read as the vi
 * decimal 1.54. Only with a non-zero lead group and one separator throughout:
 * "0,500" is half a unit. Anything else is `parseNumberCell`. Rounded to 2 decimals,
 * as the server keeps it; `rounded` says the value changed. Blank is null.
 */
export function parseVtQty(v: CellValue): { value: number; rounded: boolean } | { error: string } | null {
  let value: number
  const text = typeof v === 'string' ? v.replace(/\s+/g, '') : null
  if (text !== null && (/^[1-9]\d{0,2}(,\d{3})+$/.test(text) || /^[1-9]\d{0,2}(\.\d{3})+$/.test(text))) {
    value = Number(text.replace(/[.,]/g, ''))
  } else {
    const parsed = parseNumberCell(v)
    if (parsed === null || 'error' in parsed) return parsed
    value = parsed.value
  }
  const rounded = (Math.sign(value) * Math.round(Math.abs(value) * 100)) / 100 + 0
  return { value: rounded, rounded: rounded !== value }
}

/** Lowercase, no diacritics, Đ as D, no spaces/underscores/dashes: how group and yes/no words are compared. */
function foldWord(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[\s_.-]+/g, '')
}

const GROUP_WORDS: Record<string, MaterialGroup> = {
  vtth: 'VTTH',
  ccdc: 'CCDC',
  mmtb: 'MMTB',
  bhld: 'BHLD',
  vtthson: 'VTTH_SON',
  hatmai: 'HAT_MAI',
}

/** "Phân loại" as written in Linh's sheet (VTTH, CCDC, MMTB, BHLĐ, VTTH Sơn, Hạt mài) or as the enum. */
export function parseGroup(v: CellValue): MaterialGroup | null {
  const t = textCell(v)
  return t === null ? null : (GROUP_WORDS[foldWord(t)] ?? null)
}

const YES = new Set(['co', 'yes', 'x', 'true'])
const NO = new Set(['khong', 'no', 'false'])

/** "Có"/"Không", "Yes"/"No", "x"; blank (and anything else) is null -- the caller tells the two apart. */
export function parseYesNo(v: CellValue): boolean | null {
  if (typeof v === 'boolean') return v
  const t = textCell(v)
  if (t === null) return null
  const w = foldWord(t)
  if (YES.has(w)) return true
  if (NO.has(w)) return false
  return null
}

/** A date cell under `label`: the day, null for blank, or pushes `<label>: Ngày không hợp lệ…`. */
export function readDay(v: CellValue, label: string, row: number, errors: ImportIssue[]): DayKey | null | undefined {
  const parsed = parseDayCell(v)
  if (parsed === null) return null
  if ('error' in parsed) {
    errors.push({ row, message: `${label}: ${parsed.error}` })
    return undefined
  }
  return parsed.day
}

/**
 * History rows record what has happened: a day after `today` is refused with
 * the server's words (`vt_check_day`). True when the day may stay (blank included).
 */
export function refuseFuture(day: DayKey | null | undefined, label: string, today: DayKey, row: number, errors: ImportIssue[]): boolean {
  if (!day || day <= today) return true
  errors.push({ row, message: `${label}: Không nhập được ngày trong tương lai (${formatDayText(day)})` })
  return false
}

/**
 * A quantity under `label`: blank is null; text that is not a number, a
 * negative value, or (with `positive`) zero is an error. A value rounded to 2
 * decimals is counted in `rounding` for the "N dòng làm tròn 2 chữ số" note.
 */
export function readQty(
  v: CellValue,
  label: string,
  row: number,
  errors: ImportIssue[],
  rounding: Set<number>,
  positive: boolean,
): number | null | undefined {
  const parsed = parseVtQty(v)
  if (parsed === null) return null
  if ('error' in parsed) {
    errors.push({ row, message: `${label}: ${parsed.error}` })
    return undefined
  }
  if (positive ? parsed.value <= 0 : parsed.value < 0) {
    errors.push({ row, message: `${label} phải ${positive ? '> 0' : '≥ 0'}` })
    return undefined
  }
  if (parsed.rounded) rounding.add(row)
  return parsed.value
}

export function roundingNote(rounding: Set<number>): string[] {
  return rounding.size > 0 ? [`${rounding.size} dòng làm tròn 2 chữ số`] : []
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

/** Anything keyed the way the server keeps it unique (`lower(btrim())`, B13). */
export function indexBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T> {
  const out = new Map<string, T>()
  for (const item of items) {
    const k = codeKey(key(item))
    if (!out.has(k)) out.set(k, item)
  }
  return out
}

/** `Mã X chưa có trong danh mục` / `đơn vị X khác danh mục (Y)`: the code and unit rules every line import shares (Q6, Q36). */
export function checkMaterial(
  code: string,
  unit: string | null,
  materials: Map<string, Material>,
  row: number,
  errors: ImportIssue[],
): Material | null {
  const m = materials.get(codeKey(code))
  if (!m) {
    errors.push({ row, message: `Mã ${code} chưa có trong danh mục` })
    return null
  }
  if (unit !== null && unitKey(unit) !== unitKey(m.unit)) {
    errors.push({ row, message: `đơn vị ${unit} khác danh mục (${m.unit})` })
    return null
  }
  return m
}

const VI_QTY = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })

/** A quantity in a message, vi format. */
export function formatQtyText(n: number): string {
  return VI_QTY.format(n)
}

/** A day in a message, DD/MM/YYYY; "-" for none. */
export function formatDayText(day: DayKey | null): string {
  if (day === null) return '-'
  const [y, m, d] = day.split('-')
  return `${d}/${m}/${y}`
}

/**
 * For "Mã X lặp ở dòng a, b" (B14): `seen` remembers the first row of each
 * key. Returns that first row when `key` repeats, null when it is new.
 */
export function noteFirst(seen: Map<string, number>, key: string, row: number): number | null {
  const first = seen.get(key)
  if (first !== undefined) return first
  seen.set(key, row)
  return null
}

/** Records an unknown project code once (by `codeKey`), keeping the first spelling met. */
export function addUnknownCode(list: string[], seen: Set<string>, code: string): void {
  const k = codeKey(code)
  if (seen.has(k)) return
  seen.add(k)
  list.push(code)
}

/** The part after " - " of an employee kept as "MC004541 - Phạm Ngọc Trường" (ISS-5). */
function nameAfterCode(name: string): string | null {
  const i = name.indexOf(' - ')
  return i === -1 ? null : name.slice(i + 3)
}

/** The "<code>" of a name kept as "<code> - Name", by `codeKey`; null when it has none. */
function codeOfName(name: string): string | null {
  const i = name.indexOf(' - ')
  return i === -1 ? null : codeKey(name.slice(0, i))
}

/** The keys a name matches by, as the server's `vt_person_keys`: the whole name and the part after " - ". */
function personKeys(name: string): string[] {
  const after = nameAfterCode(name)
  return [codeKey(name), ...(after === null ? [] : [codeKey(after)])].filter((k) => k !== '')
}

/** A person found for a name of a history file; `ambiguous` = more than one, which the server refuses. */
export type PersonMatch = { person: Person } | { ambiguous: true } | null

/**
 * A person of a history file (B2/B3), as the server's `vt_import_person`
 * finds one by name (`vt_match_person`): employees whose name or part after
 * " - " meets the name's (either way round), retired ones included when the
 * list has them; only when no employee does, accounts. Then, when the input
 * carries an employee code -- `code` (DIM_MMTB's "Mã nhân viên"), else the
 * "<code>" of a name written "<code> - Name" -- a person kept under a
 * DIFFERENT "<code> - " is dropped (R-PERSONCODE); that never brings the
 * accounts back. Of several, the one whose whole name is the name wins;
 * otherwise they are `ambiguous`. Null = nobody (the admin's import creates
 * an employee).
 */
export function findPerson(name: string, people: readonly Person[], code: string | null = null): PersonMatch {
  const keys = personKeys(name)
  if (keys.length === 0) return null
  const meets = (p: Person) => personKeys(p.name).some((k) => keys.includes(k))
  const employees = people.filter((p) => p.kind === 'employee' && meets(p))
  const byName = employees.length > 0 ? employees : people.filter((p) => p.kind === 'account' && meets(p))
  const tag = code === null ? codeOfName(name) : codeKey(code)
  const found = byName.filter((p) => {
    const own = codeOfName(p.name)
    return tag === null || own === null || own === tag
  })
  if (found.length === 0) return null
  const exact = found.filter((p) => codeKey(p.name) === codeKey(name))
  if (exact.length > 1 || (exact.length === 0 && found.length > 1)) return { ambiguous: true }
  return { person: exact[0] ?? found[0] }
}

/** `findPerson` without the ambiguity: the person, or null for nobody or more than one. */
export function matchPerson(name: string, people: readonly Person[]): Person | null {
  const found = findPerson(name, people)
  return found !== null && 'person' in found ? found.person : null
}

/**
 * The employee kept as "<code> - Name" (AST-2 "Mã nhân viên"); `ambiguous`
 * when more than one is. With no name to go on, an employee whose whole name
 * is the code (the server's first step).
 */
export function findEmployeeCode(code: string, people: readonly Person[], name: string | null = null): PersonMatch {
  const key = codeKey(code)
  const employees = people.filter((p) => p.kind === 'employee')
  const found = employees.filter((p) => codeOfName(p.name) === key)
  if (found.length > 1) return { ambiguous: true }
  if (found.length === 1) return { person: found[0] }
  const whole = name === null ? employees.find((p) => codeKey(p.name) === key) : undefined
  return whole === undefined ? null : { person: whole }
}

/** `findEmployeeCode` without the ambiguity: the employee, or null. */
export function matchEmployeeCode(code: string, people: readonly Person[]): Person | null {
  const found = findEmployeeCode(code, people)
  return found !== null && 'person' in found ? found.person : null
}

/**
 * Issues for reading (import preview): one line per message, in the order
 * the messages first appear, its rows sorted and runs folded into ranges
 * (`Dòng 326–374: Đơn giá âm, bỏ qua`). Rows print plain, as Excel numbers
 * them. A file-level issue (no row) keeps its message alone.
 */
export function groupIssues(issues: readonly ImportIssue[]): string[] {
  const groups = new Map<string, { message: string; rows: number[] | null }>()
  for (const issue of issues) {
    const key = issue.row === null ? `\u0000${issue.message}` : issue.message
    let group = groups.get(key)
    if (group === undefined) {
      group = { message: issue.message, rows: issue.row === null ? null : [] }
      groups.set(key, group)
    }
    if (issue.row !== null) group.rows?.push(issue.row)
  }
  return [...groups.values()].map(({ message, rows }) => (rows === null ? message : `Dòng ${rowRanges(rows)}: ${message}`))
}

function rowRanges(rows: number[]): string {
  const sorted = [...new Set(rows)].sort((a, b) => a - b)
  const parts: string[] = []
  for (let i = 0; i < sorted.length; i += 1) {
    const start = sorted[i]
    while (i + 1 < sorted.length && sorted[i + 1] === sorted[i] + 1) i += 1
    parts.push(start === sorted[i] ? String(start) : `${start}–${sorted[i]}`)
  }
  return parts.join(', ')
}
