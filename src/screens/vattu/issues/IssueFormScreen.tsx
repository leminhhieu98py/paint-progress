import { PlusOutlined } from '@ant-design/icons'
import { Alert, App, Button, DatePicker, Form, Input, Modal, Select } from 'antd'
import dayjs from 'dayjs'
import { useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../../../auth/AuthProvider'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { searchSelectProps, useFullOptionsProps } from '../../../components/searchSelect'
import { useTypeScale } from '../../../components/typeScale'
import { APP_BASE_PATH } from '../../../config'
import { stockByMaterial } from '../../../domain/vattu/calc'
import { vtToday } from '../../../domain/vattu/dates'
import { formatDay, formatQty, MISSING } from '../../../domain/vattu/format'
import type { IssueWarningKind } from '../../../domain/vattu/issueWarnings'
import type { Asset, DayKey, PersonRef } from '../../../domain/vattu/types'
import { createIssue, editIssue, type IssueResult } from '../../../lib/vattuApi'
import { palette, space } from '../../../theme'
import { FIELD_TAB_BAR_SPACE, useFieldPhone } from '../../gs/fieldSections'
import { PersonSelect } from '../components/PersonSelect'
import { VtPage } from '../components/VtPage'
import { VtProjectSelect } from '../components/VtProjectSelect'
import { useVtMasters } from '../vtMasters'
import {
  assetChoices, assetsReturned, cardWarnings, draftError, draftFromIssue, emptyDraft, expiredCards, lineSpans, newLine, picksAssets,
  releaseIssue, spanLabel, stockForLine, toIssueInput, type FormCtx, type IssueDraft, type LineDraft, type Span,
} from './issueForm'
import { IssueLineCard, IssueWarningPills } from './IssueLineCard'
import { useIssueFormData } from './useIssueData'

/** A desktop gives the one-column form a reading width, not the whole content column. */
const DESKTOP_WIDTH = 720
const LIST_PATH = `${APP_BASE_PATH}/vat-tu/cap-phat`

/** A saved issue's lines, as they were checked before the save: what the after-save warnings show (C15). */
interface Saved {
  lines: Array<{ label: string; title: string; qty: string; warnings: IssueWarningKind[]; before: number | null; after: number | null }>
}

/**
 * Phiếu cấp phát (VT-ISS), designed at 390 px first: Dự án (active ones),
 * Ngày cấp phát (today by default, never later), the three people -- the
 * current user as Người cấp (B2) -- Vị trí sử dụng, Ghi chú, then the lines
 * (Q32), each a card (IssueLineCard); the save stays in reach at the bottom
 * of a phone. The lines' warnings show as they are typed and again after
 * the save, from the same figures (C15, ISS-3); an expired batch needs a
 * confirmation (BAT-3). What the server refuses is said as it says it.
 *
 * At `cap-phat/:issueId/sua` the admin edits an issue (ISS-4): its lines
 * count back as stock, its assets as in stock (B19, B20), its people kept
 * even when no longer active (R-EDITPERSON); an imported (historical) issue
 * edits its lines without places (B10).
 */
export function IssueFormScreen() {
  const { issueId } = useParams()
  const editingId = issueId ?? null
  const { message } = App.useApp()
  const navigate = useNavigate()
  const type = useTypeScale()
  const phone = useFieldPhone()
  const fullOptions = useFullOptionsProps()
  const myId = useAuth().profile?.id ?? null
  const masters = useVtMasters()
  const { data, loading, error, reload } = useIssueFormData(editingId)
  const today = vtToday()
  const m = masters.data

  const editing = data?.editing ?? null
  const historical = editing?.issue.historical ?? false
  const missing = editingId !== null && data !== null && editing === null
  const cancelled = editing?.issue.cancelled ?? false
  // B20, said before the form rather than after it is filled in.
  const returned = editing !== null && data !== null
    && assetsReturned(editing.issue, editing.lines, new Map(data.assets.map((a) => [a.id, a])))

  /** The lists as if the issue being edited had not been made; on a new issue, as read. */
  const base = useMemo(() => {
    if (data === null) return null
    const lists = { stock: data.stock, assets: data.assets, figures: data.figures }
    return editing === null
      ? { ...lists, totals: stockByMaterial(data.stock, data.assets) }
      : releaseIssue(editing.issue, editing.lines, lists)
  }, [data, editing])

  const ctx = useMemo<FormCtx | null>(() => (m === null || base === null ? null : {
    materials: new Map(m.materials.map((x) => [x.id, x])),
    assets: new Map(base.assets.map((a) => [a.id, a])),
    historical,
  }), [m, base, historical])
  const batches = useMemo(() => new Map((data?.batches ?? []).map((b) => [b.id, b])), [data])
  /** The assets a line may take: in stock; on a historical issue, its own. */
  const assetPool = useMemo<Asset[]>(() => {
    if (base === null) return []
    if (!historical || editing === null) return base.assets
    const own = new Set(editing.lines.flatMap((l) => (l.assetId === null || l.cancelled ? [] : [l.assetId])))
    return base.assets.filter((a) => own.has(a.id))
  }, [base, historical, editing])

  const me = useMemo<PersonRef | null>(() => {
    const p = m?.people.find((x) => x.kind === 'account' && x.id === myId)
    return p === undefined ? null : { employeeId: null, profileId: p.id, name: p.name }
  }, [m, myId])
  const initial = useMemo<IssueDraft | null>(() => {
    if (ctx === null || data === null) return null
    if (editing !== null) return draftFromIssue(editing.issue, editing.lines, ctx.assets, ctx)
    return editingId === null ? emptyDraft(today, me) : null
  }, [ctx, data, editing, editingId, today, me])
  const [typed, setTyped] = useState<IssueDraft | null>(null)
  const draft = typed ?? initial
  const update = (f: (d: IssueDraft) => IssueDraft) => {
    setFormError(null)
    setTyped((d) => {
      const current = d ?? initial
      return current === null ? null : f(current)
    })
  }
  const setLine = (i: number, next: LineDraft) =>
    update((d) => ({ ...d, lines: d.lines.map((l, j) => (j === i ? next : l)) }))

  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [expired, setExpired] = useState<number[] | null>(null)
  const [saved, setSaved] = useState<Saved | null>(null)
  /** Set synchronously: a fast double tap writes one issue. */
  const running = useRef(false)

  const spans: Span[] = draft === null || ctx === null ? [] : lineSpans(draft.lines, ctx)
  const warnings: IssueWarningKind[][] = useMemo(() => {
    if (draft === null || ctx === null || base === null || data === null || draft.projectId === null || historical) {
      return draft?.lines.map(() => []) ?? []
    }
    return cardWarnings(draft.projectId, draft.lines, ctx, {
      figures: base.figures, budgetLines: data.budgetLines, stock: base.totals,
    })
  }, [draft, ctx, base, data, historical])

  const titleOf = (l: LineDraft) => {
    const mat = l.materialId === null ? undefined : ctx?.materials.get(l.materialId)
    if (mat !== undefined) return `${mat.code} · ${mat.name}`
    const a = l.assetIds.length > 0 ? ctx?.assets.get(l.assetIds[0]) : undefined
    return a === undefined ? MISSING : l.assetIds.map((id) => ctx?.assets.get(id)?.mgmtCode ?? id).join(', ')
  }
  const qtyOf = (l: LineDraft) => {
    const mat = l.materialId === null ? undefined : ctx?.materials.get(l.materialId)
    const n = ctx !== null && picksAssets(l, ctx) ? l.assetIds.length : l.qty ?? 0
    return `${formatQty(n)} ${mat?.unit ?? ''}`.trim()
  }

  /** After a save: an edit goes back to the list; a new issue clears its lines for the next one. */
  const finish = async () => {
    setSaved(null)
    if (editingId !== null) {
      navigate(LIST_PATH)
      return
    }
    setTyped((d) => (d === null ? d : { ...d, lines: [newLine()], note: '', returnDueOn: null }))
    await reload()
  }

  const write = async (confirmed: ReadonlySet<string>) => {
    if (draft === null || ctx === null || running.current) return
    running.current = true
    setSaving(true)
    setFormError(null)
    const input = toIssueInput(draft, ctx, confirmed)
    // The warnings as they stood before the save, the context never re-read (C15).
    const shown = draft.lines.map((l, i) => ({
      label: spanLabel(spans[i]), title: titleOf(l), qty: qtyOf(l), warnings: warnings[i] ?? [], span: spans[i],
    }))
    try {
      const result: IssueResult = editingId === null ? await createIssue(input) : await editIssue(editingId, input)
      const n = new Intl.NumberFormat('vi-VN').format(input.lines.length)
      message.success(editingId === null ? `Đã lưu phiếu cấp phát: ${n} dòng` : `Đã lưu thay đổi phiếu cấp phát: ${n} dòng`)
      const bySeq = new Map(result.lines.map((l) => [l.seq, l]))
      const warned = shown.filter((s) => s.warnings.length > 0).map(({ span, ...s }) => ({
        ...s, before: bySeq.get(span.first)?.stockBefore ?? null, after: bySeq.get(span.last)?.stockAfter ?? null,
      }))
      if (warned.length > 0) setSaved({ lines: warned })
      else await finish()
    } catch (e) {
      setFormError((e as Error).message)
    } finally {
      running.current = false
      setSaving(false)
    }
  }

  const submit = () => {
    if (draft === null || ctx === null) return
    const invalid = draftError(draft, ctx, today)
    if (invalid !== null) {
      setFormError(invalid)
      return
    }
    const stale = expiredCards(draft.lines, batches, today, ctx)
    if (stale.length > 0) {
      setExpired(stale)
      return
    }
    void write(new Set())
  }

  const addLot = (i: number, rowQty: number) => update((d) => {
    const l = d.lines[i]
    const rest = Math.round(((l.qty ?? 0) - rowQty) * 100) / 100
    const next: LineDraft = { ...newLine(), materialId: l.materialId, qty: rest }
    return { ...d, lines: [...d.lines.slice(0, i), { ...l, qty: rowQty }, next, ...d.lines.slice(i + 1)] }
  })

  const loadError = error ?? masters.error?.message ?? null
  const column = { display: 'flex', flexDirection: 'column', gap: phone ? space.lg : space.xl, minWidth: 0 } as const
  const title = editingId === null ? 'Tạo phiếu cấp phát' : 'Sửa phiếu cấp phát'

  if (missing || cancelled || returned) {
    return (
      <VtPage title={title}>
        <EmptyState
          title={missing ? 'Không tìm thấy phiếu cấp phát'
            : cancelled ? 'Phiếu cấp phát đã huỷ' : 'Tài sản đã hoàn trả, huỷ phiếu trả trước'}
        />
      </VtPage>
    )
  }

  const hasAssets = draft !== null && ctx !== null && draft.lines.some((l) => picksAssets(l, ctx))
  const usageOptions = (m?.usageLocations ?? [])
    .filter((u) => u.active || u.id === draft?.usageLocationId)
    .map((u) => ({ value: u.id, label: u.name, title: u.name }))
  const expiredItems = (expired ?? []).flatMap((i) => {
    const l = draft?.lines[i]
    const b = l?.pick?.batchId ? batches.get(l.pick.batchId) : undefined
    return l === undefined ? [] : [{
      label: titleOf(l),
      meta: `${spanLabel(spans[i])} · Lô ${b?.batchNo ?? MISSING} · HSD ${formatDay(b?.expiryDate ?? null)}`,
    }]
  })

  return (
    <VtPage title={title}>
      <div style={{ ...column, maxWidth: phone ? undefined : DESKTOP_WIDTH }}>
        {loadError !== null && <Alert type="error" showIcon message={loadError} />}
        {draft === null || ctx === null || base === null || m === null ? (
          <EmptyState title={loading || masters.loading ? 'Đang tải' : 'Không tải được dữ liệu'} />
        ) : (
          <>
            <SectionCard title="Phiếu">
              <Form layout="vertical" component="div" style={{ minWidth: 0 }}>
                <Form.Item label="Dự án">
                  <VtProjectSelect
                    projects={m.projects}
                    value={draft.projectId}
                    onChange={(projectId) => update((d) => ({ ...d, projectId }))}
                    mode="input"
                  />
                </Form.Item>
                <Form.Item label="Ngày cấp phát">
                  <DatePicker
                    inputReadOnly={phone}
                    aria-label="Ngày cấp phát"
                    format="DD/MM/YYYY"
                    allowClear={false}
                    style={{ width: '100%' }}
                    value={draft.issuedOn === null ? null : dayjs(draft.issuedOn)}
                    // Today is the Vietnam day (`today`), not the browser's clock.
                    disabledDate={(d) => d.format('YYYY-MM-DD') > today}
                    onChange={(d) => update((x) => ({ ...x, issuedOn: d === null ? null : d.format('YYYY-MM-DD') }))}
                  />
                </Form.Item>
                <Form.Item label="Người đề nghị">
                  <PersonSelect
                    people={m.people}
                    value={draft.requester}
                    onChange={(requester) => update((d) => ({ ...d, requester }))}
                    ariaLabel="Người đề nghị"
                    allowClear
                  />
                </Form.Item>
                <Form.Item label="Người cấp">
                  <PersonSelect
                    people={m.people}
                    value={draft.issuer}
                    onChange={(issuer) => update((d) => ({ ...d, issuer }))}
                    ariaLabel="Người cấp"
                  />
                </Form.Item>
                <Form.Item label="Người nhận">
                  <PersonSelect
                    people={m.people}
                    value={draft.receiver}
                    onChange={(receiver) => update((d) => ({ ...d, receiver }))}
                    ariaLabel="Người nhận"
                  />
                </Form.Item>
                <Form.Item label="Vị trí sử dụng">
                  <Select
                    aria-label="Vị trí sử dụng"
                    placeholder="Vị trí sử dụng"
                    {...searchSelectProps}
                    {...fullOptions}
                    allowClear
                    style={{ width: '100%' }}
                    value={draft.usageLocationId}
                    onChange={(id: string | undefined) => update((d) => ({ ...d, usageLocationId: id ?? null }))}
                    options={usageOptions}
                  />
                </Form.Item>
                {hasAssets && (
                  <Form.Item label="Hạn trả">
                    <DatePicker
                      inputReadOnly={phone}
                      aria-label="Hạn trả"
                      format="DD/MM/YYYY"
                      style={{ width: '100%' }}
                      value={draft.returnDueOn === null ? null : dayjs(draft.returnDueOn)}
                      disabledDate={(d) => draft.issuedOn !== null && d.format('YYYY-MM-DD') < draft.issuedOn}
                      onChange={(d) => update((x) => ({ ...x, returnDueOn: d === null ? null : (d.format('YYYY-MM-DD') as DayKey) }))}
                    />
                  </Form.Item>
                )}
                <Form.Item label="Ghi chú" style={{ marginBottom: 0 }}>
                  <Input
                    aria-label="Ghi chú"
                    value={draft.note}
                    maxLength={500}
                    onChange={(e) => {
                      const note = e.target.value
                      update((d) => ({ ...d, note }))
                    }}
                  />
                </Form.Item>
              </Form>
            </SectionCard>

            {draft.lines.map((l, i) => (
              <IssueLineCard
                key={l.key}
                label={spanLabel(spans[i])}
                line={l}
                ctx={ctx}
                materials={m.materials}
                totals={base.totals}
                stock={stockForLine(base.stock, draft.lines, i, ctx)}
                batches={batches}
                warehouses={m.warehouses}
                locations={m.locations}
                assets={assetPool}
                assetOptions={assetChoices(assetPool, draft.lines, i, ctx)}
                warnings={warnings[i] ?? []}
                today={today}
                onChange={(next) => setLine(i, next)}
                onRemove={() => update((d) => ({ ...d, lines: d.lines.filter((_x, j) => j !== i) }))}
                onAddLot={(rowQty) => addLot(i, rowQty)}
              />
            ))}

            <div style={{ display: 'flex', gap: space.sm, flexWrap: 'wrap' }}>
              <Button icon={<PlusOutlined aria-hidden />} onClick={() => update((d) => ({ ...d, lines: [...d.lines, newLine()] }))}>
                Thêm dòng
              </Button>
              {!historical && (
                <Button
                  icon={<PlusOutlined aria-hidden />}
                  onClick={() => update((d) => ({ ...d, lines: [...d.lines, newLine('asset')] }))}
                >
                  Thêm theo mã quản lý
                </Button>
              )}
            </div>
            {formError !== null && <Alert type="error" showIcon message={formError} />}

            {/* Outside every card, whose overflow clips: on a phone the bar sticks above the bottom bar, edge to edge. */}
            <div
              style={phone ? {
                position: 'sticky',
                bottom: FIELD_TAB_BAR_SPACE,
                zIndex: 2,
                margin: `0 -${space.lg}px`,
                padding: `${space.md}px ${space.lg}px`,
                background: palette.bgContainer,
                borderTop: `1px solid ${palette.borderSplit}`,
              } : undefined}
            >
              <Button type="primary" block loading={saving} onClick={submit}>
                {editingId === null ? 'Lưu phiếu cấp phát' : 'Lưu thay đổi'}
              </Button>
            </div>
          </>
        )}
      </div>

      <ConsequenceModal
        open={expired !== null}
        tone="warn"
        title="Cấp phát lô đã hết hạn?"
        items={expiredItems}
        consequences={['Phiếu ghi nhận đã xác nhận cấp lô hết hạn']}
        okText="Vẫn cấp phát"
        confirmLoading={saving}
        onCancel={() => !saving && setExpired(null)}
        onOk={() => {
          const keys = new Set((expired ?? []).flatMap((i) => (draft?.lines[i] ? [draft.lines[i].key] : [])))
          setExpired(null)
          void write(keys)
        }}
      />
      <Modal
        open={saved !== null}
        title="Cảnh báo sau khi lưu"
        closable={false}
        maskClosable={false}
        footer={<Button type="primary" onClick={() => void finish()}>Đóng</Button>}
      >
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: space.md }}>
          {(saved?.lines ?? []).map((l) => (
            <li key={l.label} style={{ display: 'flex', flexDirection: 'column', gap: space.xs }}>
              <span style={type.bodyStrong}>{`${l.label} · ${l.title}`}</span>
              <span style={{ ...type.caption, color: palette.textSecondary }}>{`Số lượng ${l.qty}`}</span>
              {l.before !== null && l.after !== null && (
                <span style={{ ...type.caption, color: palette.textSecondary }}>
                  {`Tồn xưởng ${formatQty(l.before)} → ${formatQty(l.after)}`}
                </span>
              )}
              <IssueWarningPills kinds={l.warnings} />
            </li>
          ))}
        </ul>
      </Modal>
    </VtPage>
  )
}
