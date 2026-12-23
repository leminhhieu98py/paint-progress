import { HolderOutlined, PlusOutlined } from '@ant-design/icons'
import { Alert, App, Button, Input, InputNumber, Space, Table } from 'antd'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { draftFromLayout, stageNameKey } from '../../domain/layoutStages'
import { duplicateStageFields } from '../../domain/stageFlow'
import type { Stage } from '../../domain/types'
import { formatWeight } from '../../lib/format'
import {
  listLayoutStages, roundStageWeight, saveLayoutStages, stagesRemovedBy, STAGE_WEIGHT_EPSILON,
} from '../../lib/decksApi'
import { randomUUID } from '../../lib/uuid'
import { IconAction } from '../../components/IconAction'
import { SwatchCode } from '../../components/SwatchCode'
import { ColorField, HEX_COLOR } from '../../components/ColorField'
import { useControlHeight } from '../../components/swatch'
import { ConsequenceModal } from '../../components/ConsequenceModal'
import { EmptyState } from '../../components/EmptyState'
import { InfoTip } from '../../components/InfoTip'
import { RulesDisclosure } from '../../components/RulesDisclosure'
import { SectionCard } from '../../components/SectionCard'
import { loadingEmpty } from '../../components/tableEmpty'
import { viNumberInputProps } from '../../components/viNumberInput'
import { palette, space, type, visuallyHidden } from '../../theme'
import { CopyStagesModal } from './CopyStagesModal'

/**
 * What deleting a coat does, as the rule says it (the delete dialog lists the
 * same three facts as items, STAGE_DELETE_ITEMS), as the database carries it out when saveLayoutStages deletes the
 * deck_stages row: every bay AT the coat goes back to not started
 * (cell_states.stage_id ON DELETE SET NULL, 0024); the coat's zones and KPI
 * plan go (zones.stage_id and stage_plans.stage_id ON DELETE CASCADE, 0003 and
 * 0033); the history stays (cell_events holds no FK on a stage since 0005 and
 * snapshots its name, and deck_stages_log_deletion adds one back-to-not-
 * started event per bay, 0026). Bays past the coat keep their stage.
 */
const STAGE_DELETE_EFFECT =
  'Xoá một bước đưa các ô đang ở bước đó về “Chưa bắt đầu” và xoá zone, kế hoạch KPI của bước, còn lịch sử cập nhật giữ nguyên.'

/** STAGE_DELETE_EFFECT's three consequences, as the delete dialog lists them. */
const STAGE_DELETE_ITEMS = [
  'Các ô đang ở bước đó về “Chưa bắt đầu”',
  'Zone và kế hoạch KPI của bước đó bị xoá',
  'Lịch sử cập nhật giữ nguyên',
]

/** Helper text, one sentence each, checked against the code (RUL-01). */
const stageRules = (ofDrawing: boolean) => [
  { id: 'STG-R1', text: 'Lưu được khi tổng trọng số các bước bằng 1.' },
  { id: 'STG-R2', text: 'Lưu được khi không có hai bước trùng tên hoặc trùng màu.' },
  { id: 'STG-R3', text: `Cấu hình chỉ áp cho ${ofDrawing ? 'bản vẽ đang chọn' : 'sàn đang mở'}.` },
  { id: 'STG-R4', text: STAGE_DELETE_EFFECT },
]

/**
 * saveLayoutStages' own guard errors, in the admin's language.
 *
 * projectsApi.ts throws in English and stays that way -- same reasoning as
 * DeckEditor's mergeErrorInVietnamese: the domain layer has no business
 * knowing the UI language. The `!balanced` Alert above pre-empts the weight
 * guard under ordinary use (both check the same total against the same
 * STAGE_WEIGHT_EPSILON), so this is a defensive translation for the gap
 * between that client-side check and the write actually landing, not the
 * primary guard -- but "Stage weights must sum to 1, got 0.9500" reaching an
 * otherwise Vietnamese-only Alert is exactly the kind of thing an admin
 * cannot act on. Matched on a stable marker, not the whole sentence, so a
 * reworded domain message still translates and anything unrecognised falls
 * through unchanged.
 */
function saveStagesErrorInVietnamese(message: string): string {
  if (message.includes('must sum to 1')) {
    return 'Tổng trọng số các bước phải bằng 1. Kiểm tra lại bảng trọng số trước khi lưu.'
  }
  if (message.includes('needs at least one stage')) {
    return 'Sàn cần có ít nhất một bước.'
  }
  if (message.includes('seq values must be unique') || message.includes('ids must be unique')) {
    return 'Có lỗi dữ liệu khi lưu các bước thi công. Tải lại trang rồi thử lại.'
  }
  // Postgres, not projectsApi: `duplicate key value violates unique constraint
  // "deck_stages_…_seq_key"`. The save checks seqs before it sends them, so
  // nothing on this screen should be able to produce it -- but a raw Postgres
  // constraint message in an otherwise Vietnamese-only Alert is a defect in its
  // own right, and this is the last line of defence.
  if (message.includes('duplicate key')) {
    return 'Không lưu được các bước thi công vì thứ tự bước bị trùng. Tải lại trang rồi thử lại.'
  }
  return message
}

/** The draft on screen was loaded for another (work, drawing): saving it would replace that one's steps. */
const FOREIGN_DRAFT = 'Danh sách đang sửa thuộc bản vẽ khác. Tải lại trang rồi sửa lại.'
/** Nothing was read yet, so what a save would delete is unknown. */
const UNREAD_BASELINE = 'Chưa đọc được các bước đang lưu của bản vẽ này. Tải lại trang rồi thử lại.'
/** Somebody saved this list since it was read here: a save would delete the steps they added, unnamed by the warning. */
const CHANGED_LIST = 'Danh sách bước đã thay đổi, tải lại rồi thử lại'
const UNCHECKED_LIST = 'Chưa kiểm tra được danh sách bước đang lưu. Kiểm tra kết nối rồi thử lại.'

/** One saved list, whatever form it was typed in: the server trims and normalises names, and only the order of seq counts. */
const listKey = (stages: Stage[]) => JSON.stringify([...stages]
  .sort((a, b) => a.seq - b.seq)
  .map((s) => [s.id, stageNameKey(s.name), s.color.toLowerCase(), roundStageWeight(s.weight)]))

export function StageConfigPanel({
  workId,
  layoutId,
  editable = true,
  onSaved,
  onDirtyChange,
  workSelect,
  drawing,
}: {
  /** The work whose coats these are: a coat list belongs to a (work, drawing) since 0065. */
  workId: string
  layoutId: string
  /**
   * Whether the deck screen is in Sửa.
   *
   * In Xem the panel still renders -- the stage list and its weights are what
   * every percentage on the deck is computed from, so hiding them means the
   * admin has to enter edit mode to read the spec. What Xem drops is every
   * control that writes: the drag handles, the fields, add, remove and save.
   */
  editable?: boolean
  /**
   * Called after a save that actually persisted. ProjectsScreen's row shows
   * this project's rollup (e.g. "42,31%") computed from the SAME stages this
   * panel edits -- removing a stage nulls every cell recorded at it, changing
   * true progress -- but the row lives in the parent and this panel has no
   * way to reach it on its own. DecksScreen already re-fetches its own list
   * through the editor's onClose after any close, not only a save; this is
   * the same pattern, scoped tighter to when a write actually happened.
   */
  onSaved?: () => void
  /** Told when the panel starts and stops holding steps not saved yet, so the screen can ask before dropping them. */
  onDirtyChange?: (dirty: boolean) => void
  /** The deck screen's choice of work, for a deck in several: in this card's header (M7). */
  workSelect?: ReactNode
  /** On a deck with several drawings only (0065): the one edited here, its select, and those its steps can be copied from. */
  drawing?: { name: string; select: ReactNode; others: { id: string; name: string }[] }
}) {
  /**
   * The rows being edited, each carrying the id it is identified by.
   *
   * A draft row is a full `Stage`, ids included, because the id IS the identity
   * saveLayoutStages keys the save on: a rename, a reweight and a reorder all have
   * to arrive at the database attached to the row they belong to, or the write
   * relabels progress recorded against some other stage. Rows are only ever
   * replaced, never mutated in place -- `persisted` below shares these objects
   * on load, and an in-place edit would quietly move the baseline the diff is
   * taken against.
   */
  const [draft, setDraft] = useState<Stage[]>([])
  /** The read-only colour's circle: a table cell's control height (CLR-01). */
  const swatchDiameter = useControlHeight()
  /**
   * The stage list as last read from the database, kept beside the draft so the
   * confirmation dialog can name the rows a save would actually delete. Written
   * only where `draft` is written, and under the same guards: the two are one
   * pair -- an edit and the baseline it was made against -- and a diff between
   * a fresh baseline and a stale draft would name the wrong stages.
   */
  const [persisted, setPersisted] = useState<Stage[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [copying, setCopying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /**
   * What the admin has typed into a hex field, keyed by stage id, for as long
   * as it is not yet a colour.
   *
   * Kept beside `draft` rather than inside it because `draft[i].color` feeds
   * the swatch, the weight bar and the save payload, all of which need a real
   * colour at every keystroke. Keyed by id, not index, so a reorder or a
   * removal does not move a half-typed value onto a different stage.
   */
  const [hexDraft, setHexDraft] = useState<Record<string, string>>({})
  const { message } = App.useApp()
  const generation = useRef(0)
  // Whether the admin has made a local edit that no refresh has accounted
  // for yet. The generation token alone only orders *overlapping refreshes*
  // against each other -- it does nothing to protect an edit made between a
  // single refresh's start and its resolution, since no later refresh exists
  // to make that one stale by count. `dirty` is the actual guard for that
  // case: refresh skips writing whenever it's set, and it is cleared only
  // right after a successful save, when the draft is known to match what was
  // just persisted.
  const dirty = useRef(false)
  const markDirty = (next: boolean) => {
    if (dirty.current === next) return
    dirty.current = next
    onDirtyChange?.(next)
  }
  /**
   * The (work, drawing) `draft` and `persisted` were read from. The deck screen
   * keys the panel by it; this is the save's own guard for a caller that does
   * not: `refresh` leaves a dirty draft alone, so after a change of drawing the
   * draft is still the old drawing's, and the server would take it as the new
   * one's whole list and delete every step it does not name.
   */
  const target = `${workId}|${layoutId}`
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const refusal = loadedFor === target ? null : loadedFor === null ? UNREAD_BASELINE : FOREIGN_DRAFT

  const refresh = useCallback(async () => {
    const mine = ++generation.current
    setLoading(true)
    try {
      const stages = await listLayoutStages(workId, layoutId)
      // Discard a load a newer refresh has superseded, and discard one that
      // resolves after the admin has resumed editing -- either way, applying
      // it would silently discard something more current than the fetch.
      if (mine !== generation.current || dirty.current) return
      setDraft(stages)
      setPersisted(stages)
      setLoadedFor(`${workId}|${layoutId}`)
      setError(null)
    } catch (e) {
      if (mine === generation.current) setError((e as Error).message)
    } finally {
      if (mine === generation.current) setLoading(false)
    }
  }, [workId, layoutId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const total = useMemo(() => draft.reduce((sum, s) => sum + s.weight, 0), [draft])
  const balanced = Math.abs(total - 1) <= STAGE_WEIGHT_EPSILON

  /**
   * The stages this save would delete, cascading their zones and nulling their
   * cells. The only destructive part of a stage save, and now the only part
   * worth confirming: with identity on the id, a reorder moves nobody's
   * recorded progress, so there is nothing left to disclose about it.
   */
  const removed = useMemo(() => stagesRemovedBy(persisted, draft), [persisted, draft])
  /**
   * Names and colours that more than one stage is claiming.
   *
   * Blocks the save rather than warning about it: a name and a colour are how a
   * stage is recognised, by the admin in the report and by the GS on the
   * drawing, and a deck painted in two identical greens cannot be read back at
   * all. There is no answer the admin could give that would make it correct.
   */
  const clashes = useMemo(() => duplicateStageFields(draft), [draft])
  const hasClash = clashes.names.length > 0 || clashes.colors.length > 0
  /**
   * A hex field mid-keystroke. Blocks the save rather than quietly falling back
   * to the stored colour: an admin who types a colour, saves, and is shown no
   * error will believe the drawing changed.
   *
   * Read off `draft` so an entry left behind by a removed stage cannot lock the
   * save shut with no field on screen to fix.
   */
  const hexPending = draft.some((st) => {
    const typed = hexDraft[st.id]
    return typed !== undefined && !HEX_COLOR.test(typed)
  })

  const patch = (index: number, change: Partial<Stage>) => {
    markDirty(true)
    setDraft((prev) => prev.map((s, i) => (i === index ? { ...s, ...change } : s)))
  }

  /** seq is renumbered 1..n on every structural change. Cumulative progress
   *  reads stages in seq ORDER, so a TIE corrupts every percentage -- two
   *  stages at one seq each count the other's cells. A GAP costs nothing:
   *  computeDeckProgress compares `stageSeqOf(...) >= stage.seq` over a sorted
   *  copy, so only relative order matters. Do not restate that as "a gap or a
   *  tie would corrupt every percentage": overstating the gap half is what once
   *  made the save write the renumbered survivors before deleting the removed row,
   *  which put two rows at one seq and made removing any stage but the last fail
   *  outright. Renumbering itself is free of consequences -- it rewrites display
   *  order and touches no row's id, so no cell's recorded stage moves with it. */
  const renumber = (rows: Stage[]) => rows.map((s, i) => ({ ...s, seq: i + 1 }))

  /**
   * The row being dragged, while it is being dragged.
   *
   * A ref rather than state: nothing renders from it, and dragover fires on
   * every pixel of movement -- re-rendering the whole table on each one makes
   * the drag stutter badly enough to drop rows in the wrong place.
   */
  const dragging = useRef<number | null>(null)

  /**
   * Moves a stage to where it was dropped.
   *
   * Top to bottom is innermost to outermost, which is the order the GS ticks
   * them in and the order cumulative progress reads them in -- so this is not
   * cosmetic, and it is why seq is renumbered from the list's own order rather
   * than being typed.
   */
  const dropOn = (to: number) => {
    const from = dragging.current
    dragging.current = null
    if (from === null || from === to) return
    const rows = [...draft]
    const [moved] = rows.splice(from, 1)
    rows.splice(to, 0, moved)
    markDirty(true)
    setDraft(renumber(rows))
  }

  const addStage = () => {
    markDirty(true)
    setDraft((prev) =>
      renumber([
        ...prev,
        // The id is minted here, not by the database, so the row carries its
        // identity from the moment it exists: the save is keyed on the id,
        // which turns a new stage into an INSERT of a known row rather than a
        // match to be worked out afterwards. See lib/uuid.ts for why this is
        // not a bare crypto.randomUUID() call.
        { id: randomUUID(), seq: 0, name: 'Bước mới', color: '#8c8c8c', weight: 0 },
      ]),
    )
  }

  const removeStage = (index: number) => {
    markDirty(true)
    setDraft((prev) => renumber(prev.filter((_s, i) => i !== index)))
  }

  /**
   * Another drawing's steps as this one's draft. Matched against what is SAVED
   * here, not the draft: a step removed or renamed since still finds its row,
   * and the save's warning names whatever the copy leaves out.
   */
  const copyFrom = (stages: Stage[]) => {
    markDirty(true)
    setHexDraft({})
    setDraft(renumber(draftFromLayout(persisted, stages, randomUUID)))
    setCopying(false)
  }

  /** The database still holds the list this draft was made from; if not, says why the save is refused. */
  const checkUnchanged = async (): Promise<boolean> => {
    setBusy(true)
    try {
      const now = await listLayoutStages(workId, layoutId)
      const same = listKey(now) === listKey(persisted)
      if (!same) setError(CHANGED_LIST)
      return same
    } catch {
      setError(UNCHECKED_LIST)
      return false
    } finally {
      setBusy(false)
    }
  }

  /** The admin's answer to CHANGED_LIST: the saved list in place of the draft, once it has been read. */
  const reload = async () => {
    const mine = ++generation.current
    // Locked: what is typed meanwhile would go with the draft being replaced.
    setBusy(true)
    try {
      const stages = await listLayoutStages(workId, layoutId)
      if (mine !== generation.current) return
      setDraft(stages)
      setPersisted(stages)
      setHexDraft({})
      setError(null)
      markDirty(false)
    } catch (e) {
      if (mine === generation.current) setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const askSave = async () => {
    if (refusal !== null) {
      setError(refusal)
      return
    }
    if (await checkUnchanged()) setConfirming(true)
  }

  const onSave = async () => {
    if (refusal !== null) {
      setConfirming(false)
      setError(refusal)
      return
    }
    // Asked again: the dialog may have been open for a while.
    if (!await checkUnchanged()) {
      setConfirming(false)
      return
    }
    setBusy(true)
    try {
      await saveLayoutStages(workId, layoutId, draft)
      setError(null)
      setConfirming(false)
      // The draft just persisted is the new clean baseline: the background
      // refresh below is only reconciling with what we already know is
      // saved. Clearing `dirty` here lets that refresh write -- unless the
      // admin edits again before it resolves, which flips `dirty` back on
      // and makes `refresh` skip the write instead of clobbering the edit.
      // `persisted` moves with it: what a later save removes, and what a copy
      // keeps, is judged against this list even if that read never lands.
      markDirty(false)
      setPersisted(draft)
      // Deliberately not awaited: the write already succeeded, so the save
      // itself is done and the row should stop being locked down. The
      // reconciliation fetch continues in the background under its own
      // `loading` state; `dirty` and the generation token together are what
      // keep a late-resolving background fetch from clobbering whatever the
      // admin has typed by the time it lands, so it is safe to let them keep
      // working instead of freezing the row for the length of a GET nobody
      // asked to wait for.
      void refresh()
      onSaved?.()
      // Last, after the state transition and the parent's callback. A toast is
      // presentation; raising it mid-transition once left `onSaved` unreached.
      message.success('Đã lưu các bước thi công')
    } catch (e) {
      // Close the dialog before surfacing the error. The Alert lives outside the
      // modal, so leaving it open hides the message behind the mask -- the admin
      // would see the confirm dialog simply not go away, with no reason given.
      setConfirming(false)
      setError(saveStagesErrorInVietnamese((e as Error).message))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SectionCard
      code="A3.2"
      title="Các bước thi công"
      // The one sum on the card (M5): amber while it is not 1 (HLT-01).
      facts={[
        { value: draft.length, label: 'bước' },
        { prefix: 'tổng', value: formatWeight(total), ...(balanced ? {} : { tone: 'warning' as const }) },
      ]}
      collapsible
      bodyPadding={0}
      footer={<RulesDisclosure rules={stageRules(drawing !== undefined)} />}
      extra={
        <Space size={12}>
          {workSelect}
          {drawing?.select}
          {editable && drawing && (
            <IconAction
              verb="copyConfig"
              label="Chép từ bản vẽ khác"
              // Until this drawing's own steps are read, none of them could keep its row.
              disabled={busy || refusal !== null}
              onClick={() => setCopying(true)}
            />
          )}
          {editable && (
            // An icon action (ACT-01); disabled, its tooltip says why.
            <IconAction
              verb="save"
              label="Lưu các bước thi công"
              tooltip={balanced && !hasClash && !hexPending
                ? undefined
                : 'Tổng trọng số phải bằng 1, không trùng tên/màu, và mã màu phải đủ 6 số'}
              type="primary"
              disabled={draft.length === 0 || !balanced || hasClash || hexPending}
              loading={busy}
              onClick={() => void askSave()}
            />
          )}
        </Space>
      }
    >
    <Space direction="vertical" style={{ width: '100%', padding: `${space.lg}px 0 ${space.xs}px` }}>
      {error && (
        <div style={{ padding: `0 ${space.xl}px` }}>
          <Alert
            type="error"
            message={error}
            action={error === CHANGED_LIST && <Button loading={busy} onClick={() => void reload()}>Tải lại</Button>}
            closable
            onClose={() => setError(null)}
          />
        </div>
      )}

      <Table<Stage>
        // By id, not seq: seq is renumbered under the rows on every reorder and
        // removal, so keying React's reconciliation on it makes a row's identity
        // change out from under it -- the same mistake at the UI level that
        // keying the save on seq was at the database level.
        rowKey="id"
        size="small"
        // Sửa only: its fields have a least width, where a name in Xem wraps.
        scroll={editable ? { x: 'max-content' } : undefined}
        // Only the very first fetch (before any row exists to show or edit)
        // should block the table behind Spin's overlay -- antd applies
        // `pointer-events: none` to the whole content while spinning, which
        // would also swallow input during every later background
        // reconciliation refresh, defeating the point of not disabling rows
        // for those (see the `disabled={busy}` comment below). A project
        // always has at least one stage once loaded, so `draft.length === 0`
        // is true only before that first load ever completes.
        loading={loading && draft.length === 0}
        locale={{
          emptyText: loadingEmpty(loading && draft.length === 0, (
            <EmptyState
              title={`${drawing ? 'Bản vẽ' : 'Sàn'} này chưa có bước nào`}
              description="Thêm bước, đặt màu và trọng số."
            />
          )),
        }}
        dataSource={draft}
        pagination={false}
        onRow={(_row, index) => ({
          draggable: editable && !busy,
          'aria-grabbed': false,
          onDragStart: () => { dragging.current = index ?? null },
          // Without preventDefault the browser refuses the drop outright: the
          // default for a dragover is "this is not a drop target".
          onDragOver: (e: { preventDefault: () => void }) => e.preventDefault(),
          onDrop: () => dropOn(index ?? 0),
        })}
        columns={[
          // The handle and the actions exist in Sửa only: in view mode they
          // were two empty columns, one pinned at 72 px (R3).
          ...(editable ? [{
            // The row has been draggable all along with nothing on screen to
            // say so. A handle is not a control here -- the whole row is the
            // drag target -- it is the affordance that makes the gesture
            // discoverable at all.
            title: <span style={visuallyHidden}>Kéo để sắp xếp</span>,
            key: 'handle',
            align: 'center' as const,
            width: 34,
            render: () => (
              <HolderOutlined style={{ color: palette.iconMuted, cursor: busy ? 'not-allowed' : 'grab' }} />
            ),
          }] : []),
          {
            title: editable ? <>Thứ tự<InfoTip text="Kéo hàng để đổi thứ tự" /></> : 'Thứ tự',
            dataIndex: 'seq',
            width: 80,
            align: 'center',
            // Plain `dataIndex` rendering left the seq cell with no handle a
            // test could target unambiguously from other numeric text on the
            // page (e.g. the weight total). A gap or tie here would corrupt
            // every cumulative-progress percentage, so it needs to be
            // directly assertable, not inferred from a text regex.
            render: (v: number, _r, i) => <span data-testid={`seq-${i}`}>{v}</span>,
          },
          {
            title: 'Tên bước',
            dataIndex: 'name',
            render: (v: string, _r, i) => (
              editable ? (
              <Input
                // Stable across a rename, unlike the colour fields beside it:
                // this IS the field the name is typed into, so labelling it
                // with the name would rename the control under the cursor.
                // The row's own name cell gives a screen reader the context.
                aria-label="Tên bước"
                value={v}
                // Only `busy` (an active write) locks this down, not `loading`.
                // `loading` is also true for the background reconciliation
                // fetch after a save, and that fetch is exactly the case the
                // generation-token guard in `refresh` exists to make safe to
                // edit through -- freezing the row for it would make the
                // guard's protection unreachable. `loading` alone (the very
                // first fetch on mount) has nothing rendered yet to disable.
                disabled={busy}
                style={{ minWidth: 160 }}
                onChange={(e) => patch(i, { name: e.target.value })}
              />
              ) : (
                <span style={type.body}>{v}</span>
              )
            ),
          },
          {
            title: 'Màu',
            align: 'center',
            dataIndex: 'color',
            width: 180,
            render: (v: string, row, i) => (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                {/* One fixed-width block, so the circles line up down the column (AD7). */}
                {!editable && <SwatchCode color={v} label={`Màu của ${row.name}`} diameter={swatchDiameter} />}
                {editable && (
                  <ColorField
                    label={row.name}
                    value={v}
                    hex={hexDraft[row.id]}
                    disabled={busy}
                    onColor={(color) => patch(i, { color })}
                    onHex={(typed) => setHexDraft((d) => ({ ...d, [row.id]: typed }))}
                  />
                )}
              </div>
            ),
          },
          {
            title: 'Trọng số',
            align: 'center',
            dataIndex: 'weight',
            width: 130,
            render: (v: number, _r, i) => (!editable ? (
              <div style={{ textAlign: 'center', ...type.body }}>{formatWeight(v)}</div>
            ) : (
              <InputNumber
                value={v}
                min={0}
                max={1}
                disabled={busy}
                // No explicit `step`/`precision`: rc-input-number derives the
                // displayed precision from max(precision of value, precision
                // of step). A step with more decimals than the stored weight
                // (e.g. 0.05) pads the display -- 0.6 renders as "0.60" -- so
                // the input silently stops mirroring the raw stored number.
                // Leaving step at its default (1, precision 0) lets the
                // value's own digits decide the display.
                // A Vietnamese admin types "0,25" for a weight. Without this,
                // antd parses that as 0 and the stage silently loses its
                // weight -- the same class of bug the deck-area field had.
                // The shared props carry decimalSeparator="," and the parser
                // the other decimal fields use.
                {...viNumberInputProps}
                // Clamped to the column's own scale (numeric(6,5)) as it is
                // typed, so the admin never enters a sixth decimal that
                // Postgres rounds away behind their back. That rounding is what
                // turned a successful save into a config whose total no longer
                // summed to 1 on reload, disabling this very button.
                onChange={(n) => patch(i, { weight: roundStageWeight(n ?? 0) })}
              />
            )),
          },
          ...(editable ? [{
            // Wide enough for its header on one line (R3).
            title: <span style={{ whiteSpace: 'nowrap' }}>Thao tác</span>,
            key: 'actions',
            width: 90,
            align: 'center' as const,
            fixed: 'right' as const,
            render: (_v: unknown, _r: unknown, i: number) => (
              <IconAction
                verb="delete"
                label="Xoá"
                tooltip="Xoá bước"
                danger
                disabled={busy || draft.length === 1}
                onClick={() => removeStage(i)}
              />
            ),
          }] : []),
        ]}
      />

      {/*
        The weights as one bar, in the stage colours, filling a track that is
        exactly 1.

        It replaces the table's own summary row as well as the warning. Three
        renderings of one number -- a summary cell, an alert and a chip -- is
        how a test ends up asserting the wrong one, and how an admin ends up
        reading a stale one.
        
        This replaces a warning that said the same thing in words. A number is
        read; a bar that visibly falls short of its own track is seen, and it
        says WHICH stage is carrying too much at the same time. The wording
        stays underneath, because the bar alone cannot say what to do about it.
      */}
      {/* Inset. The table above is full-bleed inside its card, as tables are,
          but a chip and a bar flush against the card's own border read as
          overflow rather than as content. */}
      <div style={{ padding: `0 ${space.xl}px` }}>
        <div
          style={{
            display: 'flex',
            height: 14,
            borderRadius: 999,
            overflow: 'hidden',
            background: palette.track,
            boxShadow: `inset 0 0 0 1px ${palette.borderCard}`,
          }}
        >
          {draft.map((stage) => (
            <div
              key={stage.id}
              data-testid={`weight-bar-${stage.id}`}
              style={{
                width: `${(Math.max(0, Math.min(1, stage.weight)) * 100).toFixed(4)}%`,
                background: stage.color,
                boxShadow: 'inset 0 0 0 1px #16202B33',
                transition: 'width .16s ease',
              }}
            />
          ))}
        </div>
        {/* Only while it is wrong: the empty state carries the no-coats step,
            and a balanced bar is its own answer (CPY-01). */}
        {draft.length > 0 && !balanced && (
          <div style={{ marginTop: 8, ...type.caption, color: palette.textTertiary }}>
            {`Tổng trọng số các bước phải bằng 1; hiện tại ${formatWeight(total)}.`}
          </div>
        )}
      </div>

      {hasClash && (
        <div style={{ padding: `0 ${space.xl}px` }}>
        <Alert
          type="error"
          message="Hai bước đang trùng nhau"
          description={[
            clashes.names.length > 0 ? `Trùng tên: ${clashes.names.join(', ')}.` : '',
            clashes.colors.length > 0 ? `Trùng màu: ${clashes.colors.join(', ')}.` : '',
          ].filter(Boolean).join(' ')}
        />
        </div>
      )}

      {editable && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: `0 ${space.xl}px`,
          }}
        >
          <Button icon={<PlusOutlined aria-hidden />} disabled={busy} onClick={addStage}>
            Thêm bước
          </Button>
        </div>
      )}


      {/* Conditionally rendered rather than toggled via `open`, so that the
       * dialog's presence in the DOM is a direct, immediate reflection of
       * `confirming` -- not something waiting on rc-motion's leave animation
       * (which never completes under jsdom, since no real `transitionend`
       * ever fires there) to unmount. The cost is losing the open/close
       * animation on this one dialog, which is negligible against a save
       * confirmation whose closed state needs to be trustworthy. */}
      {copying && drawing && (
        <CopyStagesModal
          workId={workId}
          sources={drawing.others}
          onClose={() => setCopying(false)}
          onRead={copyFrom}
        />
      )}
      {confirming && (
        <ConsequenceModal
          open
          tone={removed.length > 0 ? 'danger' : 'accent'}
          tag={removed.length > 0 ? 'Thao tác phá huỷ' : 'Xác nhận'}
          title={
            removed.length > 0 ? 'Xoá bước khỏi cấu hình?' : 'Lưu các bước thi công?'
          }
          description={
            removed.length > 0
              ? `Các bước dưới đây bị xoá vĩnh viễn khỏi ${drawing ? `bản vẽ «${drawing.name}»` : 'cấu hình'}:`
              : `Cấu hình này chỉ áp cho ${drawing ? `bản vẽ «${drawing.name}»` : 'sàn đang mở'}:`
          }
          /*
            On a removal: the stages being deleted, by the name the DATABASE
            holds for them -- `removed` comes from the persisted snapshot, and
            these rows are no longer in the draft at all, so there is no edited
            name left to show. On an ordinary save: the configuration about to
            be written, in the order it will be written in.
          */
          items={
            removed.length > 0
              ? removed.map((st) => ({ label: st.name, color: st.color }))
              : draft.map((st) => ({
                  label: `${st.seq}. ${st.name}`,
                  meta: `trọng số ${formatWeight(st.weight)}`,
                  color: st.color,
                }))
          }
          // STAGE_DELETE_EFFECT, one item per consequence (RUL-01).
          consequences={removed.length > 0 ? STAGE_DELETE_ITEMS : undefined}
          okText={removed.length > 0 ? 'Vẫn lưu' : 'Lưu'}
          confirmLoading={busy}
          onCancel={() => setConfirming(false)}
          onOk={() => void onSave()}
        />
      )}
    </Space>
    </SectionCard>
  )
}
