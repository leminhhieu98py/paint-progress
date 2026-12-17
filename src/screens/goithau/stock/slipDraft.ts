import { GT_MSG } from '../../../domain/goithau/messages'
import { formatGtQty, issueDraftError, issueStepOptions, receiptDraftError, type IssueStep } from '../../../domain/goithau/stock'
import type { GtMaterial, GtPaintSystem, GtStep, GtStockRow } from '../../../domain/goithau/types'

/**
 * The client checks of a multi-line slip (R8-VT-4), in the order
 * gt_save_receipt_slip / gt_save_issue_slip run them, so what is refused
 * before calling reads as the server would say it: «Dòng n: …» for a line.
 * The header (date, slip number, note) is checked by the dialogs.
 */

/** One line of a slip being entered; `key` is the row's React key, `stepId` the picked step (issues). */
export interface SlipLineDraft {
  key: number
  materialId: string | null
  qty: number | null
  stepId: string | null
}

/** A slip's refusal: the line it names (1-based; null for the slip) and its message. */
export interface SlipError {
  line: number | null
  message: string
}

const lineError = (line: number, message: string): SlipError => ({ line, message: GT_MSG.slipLine(line, message) })

/** The slip dialogs' width from 768 px: the lines' columns side by side. */
export const SLIP_DIALOG_WIDTH = 720

/** A refusal as it came (the server's, as it is), with the line its «Dòng n: …» names. */
export const faultOf = (message: string): SlipError => ({ message, line: slipErrorLine(message) })

/** The line a «Dòng n: …» message names, from the server or the client; null for a message about the slip. */
export function slipErrorLine(message: string): number | null {
  const m = /^Dòng (\d+): /.exec(message)
  return m ? Number(m[1]) : null
}

/** A receipt slip's lines: a material, not twice (CR5-15), a quantity. */
export function receiptSlipError(lines: SlipLineDraft[], materials: GtMaterial[]): SlipError | null {
  if (lines.length === 0) return { line: null, message: GT_MSG.slipLinesRequired }
  const byId = new Map(materials.map((m) => [m.id, m]))
  for (const [i, l] of lines.entries()) {
    const material = l.materialId === null ? null : byId.get(l.materialId) ?? null
    if (material === null) return lineError(i + 1, GT_MSG.materialRequired)
    const dup = lines.findIndex((o) => o.materialId === material.id)
    if (dup < i) return lineError(i + 1, GT_MSG.slipMaterialDuplicate(material.name, dup + 1))
    const err = receiptDraftError({ material, qty: l.qty, slipNo: null, note: '' })
    if (err !== null) return lineError(i + 1, err)
  }
  return null
}

interface IssueContext {
  materials: GtMaterial[]
  systems: GtPaintSystem[]
  steps: GtStep[]
}

/** A line's step (GT-STK-3) under the slip's hạng mục: the one step taken, a picked one kept only among the asked. */
export function issueLineStep(
  line: SlipLineDraft,
  itemId: string | null,
  ctx: IssueContext,
): { resolution: IssueStep; stepId: string | null } {
  const material = ctx.materials.find((m) => m.id === line.materialId)
  if (material === undefined) return { resolution: { kind: 'none' }, stepId: null }
  const resolution = issueStepOptions(itemId, material, ctx.systems, ctx.steps)
  const stepId = resolution.kind === 'auto'
    ? resolution.stepId
    : resolution.kind === 'ask' && line.stepId !== null && resolution.stepIds.includes(line.stepId) ? line.stepId : null
  return { resolution, stepId }
}

/**
 * An issue slip's lines: a material, its step, not the same material on the
 * same step twice (CR5-15), a quantity, then the stock -- the earlier lines
 * of the slip taken from it first (GT-STK-5).
 */
export function issueSlipError(input: IssueContext & {
  itemId: string | null
  lines: SlipLineDraft[]
  stock: GtStockRow[]
}): SlipError | null {
  if (input.lines.length === 0) return { line: null, message: GT_MSG.slipLinesRequired }
  const byId = new Map(input.materials.map((m) => [m.id, m]))
  const taken = new Map<string, number>()
  const seen: { materialId: string; stepId: string | null }[] = []
  for (const [i, l] of input.lines.entries()) {
    const n = i + 1
    const material = l.materialId === null ? null : byId.get(l.materialId) ?? null
    if (material === null) return lineError(n, GT_MSG.materialRequired)
    const { resolution, stepId } = issueLineStep(l, input.itemId, input)
    if (resolution.kind === 'needLeaf') return lineError(n, GT_MSG.issueNeedsLeaf)
    if (resolution.kind === 'refused') return lineError(n, GT_MSG.issuePaintNotInSystem)
    if (resolution.kind === 'ask' && stepId === null) return lineError(n, GT_MSG.issueStepRequired)
    const dup = seen.findIndex((s) => s.materialId === material.id && s.stepId === stepId)
    if (dup >= 0) return lineError(n, GT_MSG.slipMaterialDuplicate(material.name, dup + 1))
    const row = input.stock.find((s) => s.materialId === material.id)
    const available = (row?.received ?? 0) - (row?.issued ?? 0) - (taken.get(material.id) ?? 0)
    const err = issueDraftError({
      itemId: input.itemId, stepId, material, qty: l.qty, available: Math.max(0, available), resolution, note: '',
    })
    if (err !== null) return lineError(n, err)
    seen.push({ materialId: material.id, stepId })
    taken.set(material.id, (taken.get(material.id) ?? 0) + (l.qty as number))
  }
  return null
}

/** What a line may still issue of its material: the stock less the earlier lines of the slip. */
export function lineAvailable(lines: SlipLineDraft[], index: number, stock: GtStockRow[]): number | null {
  const materialId = lines[index]?.materialId
  if (materialId === null || materialId === undefined) return null
  const row = stock.find((s) => s.materialId === materialId)
  const earlier = lines.slice(0, index).reduce((sum, l) => sum + (l.materialId === materialId && l.qty !== null && l.qty > 0 ? l.qty : 0), 0)
  return Math.max(0, (row?.received ?? 0) - (row?.issued ?? 0) - earlier)
}

/** «Tồn: 12 Lít», a line's hint. */
export const availableText = (qty: number, unit: string): string => `Tồn: ${formatGtQty(qty)} ${unit}`
