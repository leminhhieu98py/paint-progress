import { Alert, App, Button, Form, Input, Segmented, Select, Space, Spin } from 'antd'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { APP_BASE_PATH, NEW_DECK } from '../../config'
import { listDeckCells, listDeckWorks, type DeckWork } from '../../lib/gsApi'
import { EmptyState } from '../../components/EmptyState'
import {
  createDeck, getDeck, listDecks, listWorkLayoutWeights, updateDeckIdentity, type DeckRow,
} from '../../lib/decksApi'
import { formatAreaM2 } from '../../lib/format'
import { listDeckEvents } from '../../lib/progressApi'
import type { DeckEvent, WorkLayout } from '../../domain/types'
import {
  DEFAULT_QUANTITY_LABEL, deckUnitOf, labelOfWorks, MIXED_QUANTITY_LABEL, unitOfWorks,
} from '../../domain/unit'
import { DeckEditor } from './DeckEditor'
import { StageConfigPanel } from './StageConfigPanel'
import { DeckProgressPanel } from './DeckProgressPanel'
import { EffortHistoryPanel } from './EffortHistoryPanel'
import { DeckForecastPanel } from './DeckForecastPanel'
import { LayoutListCard } from './layouts/LayoutListCard'
import { WeightsCard } from './layouts/WeightsCard'
import { deckRowQuantity, type LayoutCellSums } from './layouts/weightPreview'
import { ConsequenceModal } from '../../components/ConsequenceModal'
import { PageBody, PageHeader } from '../../components/PageHeader'
import { InfoTip } from '../../components/InfoTip'
import { SectionCard } from '../../components/SectionCard'
import { WORK_SELECT_WIDTH, searchSelectProps, useFullOptionsProps } from '../../components/searchSelect'
import { formatPercent } from '../../lib/format'
import { palette, type } from '../../theme'

/** No bays read: what a deck with no GS-drawn layout passes (nothing to total). */
const NO_CELL_SUMS: LayoutCellSums = new Map()

/** One read-only fact about the deck, in the card grid of panel A3.1. */
function IdentityCard({
  label,
  value,
  sub,
  tip,
}: {
  label: string
  value: string
  sub?: string
  /** What the figure means, on the label's (?) (CPY-02). */
  tip?: string
}) {
  return (
    <div
      style={{
        background: palette.bgSubtle,
        border: `1px solid ${palette.borderSplit}`,
        borderRadius: 11,
        padding: '14px 16px 16px',
      }}
    >
      <div style={{ ...type.label, color: palette.textTertiary }}>
        {label}
        {tip !== undefined && <InfoTip text={tip} />}
      </div>
      {/* One size for every value, and a long code or file name wraps where it
          must rather than mid-word everywhere (M4). */}
      <div style={{ marginTop: 9, ...type.cardTitle, lineHeight: 1.25, overflowWrap: 'anywhere' }}>
        {value}
      </div>
      {sub !== undefined && (
        <div style={{ marginTop: 4, ...type.caption, lineHeight: 1.4, color: palette.textTertiary }}>
          {sub}
        </div>
      )}
    </div>
  )
}

/**
 * One deck, at its own address.
 *
 * The deck used to open as a panel over the list, which meant a reload lost it,
 * a link could not name it and the browser's Back went to the projects screen
 * rather than out of the deck. The id is in the URL now, so all three work.
 *
 * Three states, not two: creating (no deck yet), viewing (read-only, with the
 * way into editing) and editing. Creating and editing share the same form --
 * the fields are the same, and a screen that grew a second copy of them would
 * be a screen where they could disagree.
 */
export function DeckDetailScreen() {
  const { deckId } = useParams<{ deckId: string }>()
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const creating = deckId === NEW_DECK

  const [deck, setDeck] = useState<DeckRow | null>(null)
  const [loading, setLoading] = useState(!creating)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(creating)
  const [saving, setSaving] = useState(false)
  const { message } = App.useApp()

  /*
    The deck's own form is its name and code only (5.0.0). The drawing, the
    total and how it is split belong to each layout (the «Bản vẽ» card), and
    the deck's quantity is the sum of its layouts (R8-SAN-3), so neither the
    PDF picker nor the area field lives here any more.
  */
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  /**
   * The deck's own percentage, for the header.
   *
   * Reported up by the progress panel rather than fetched again here: that
   * panel already loads every cell and every stage of this deck to draw them,
   * and a second read of the same payload for one number is the heaviest query
   * on the screen run twice.
   */
  const [progress, setProgress] = useState<number | null>(null)
  /**
   * Every stage change on this deck, read ONCE for the two panels that need it
   * (Feedback Rv2, items 11 and 13). Main Deck on the dev project carries 1.194
   * of them; each panel reading its own copy is that payload twice on one
   * screen open. Oldest first, as the API returns them -- each panel orders it
   * the way it presents it.
   */
  const [events, setEvents] = useState<DeckEvent[] | null>(null)
  const [eventsError, setEventsError] = useState<string | null>(null)
  const [eventsAttempt, setEventsAttempt] = useState(0)
  const reloadEvents = useCallback(() => setEventsAttempt((n) => n + 1), [])
  const loadedDeckId = deck?.id ?? null
  useEffect(() => {
    if (loadedDeckId === null) return
    let cancelled = false
    listDeckEvents(loadedDeckId)
      .then((rows) => {
        if (cancelled) return
        setEventsError(null)
        setEvents(rows)
      })
      .catch((e: Error) => {
        if (!cancelled) setEventsError(e.message)
      })
    return () => {
      cancelled = true
    }
  }, [loadedDeckId, eventsAttempt])
  /**
   * The bays works this deck is part of. Since 0024 a coat list belongs to a
   * (work, deck), so A3.2 shows one panel per work; a deck in no work has no
   * coats to configure and is sent to the Công việc screen instead.
   */
  const [works, setWorks] = useState<DeckWork[] | null>(null)
  const [worksError, setWorksError] = useState<string | null>(null)
  /**
   * Which work's coats A3.2 shows when the deck is in several: a searchable
   * select (FLT-07), the first work until one is chosen. A step list belongs to
   * a (work, drawing) (0065), so the panel is one per pair and a change of
   * either asks before dropping unsaved steps. The weights card of every work
   * shown once stays mounted, hidden, so its unsaved weights survive.
   */
  const [stageWorkId, setStageWorkId] = useState<string | null>(null)
  const [seenStageWorks, setSeenStageWorks] = useState<string[]>([])
  /** The drawing whose steps A3.2 shows; the first one until it is set. */
  const [stageLayoutId, setStageLayoutId] = useState<string | null>(null)
  /** The (work, drawing) whose panel holds unsaved steps: a panel of another pair is a fresh one. */
  const [dirtyStages, setDirtyStages] = useState<string | null>(null)
  /** Bumped to throw A3.2's unsaved steps away (a fresh panel reads the saved ones). */
  const [stagesEpoch, setStagesEpoch] = useState(0)
  const fullOptions = useFullOptionsProps()
  const activeStageWork = works?.find((w) => w.work.id === stageWorkId)?.work.id ?? works?.[0]?.work.id
  /**
   * RV6-36: the deck's quantity is its works'. One work, or several agreeing:
   * `Khối lượng sàn (tấn)`. Works that disagree: `Số lượng sàn`, no unit, and
   * the figure printed bare. A deck in no work yet -- or one whose works have
   * not loaded -- keeps `Diện tích sàn (m²)`.
   */
  // AD4: never a bare figure. Works that disagree keep `Số lượng sàn` and
  // print their first work's unit (`deckUnitOf`).
  const unit: string = deckUnitOf((works ?? []).map((w) => w.work))
  const quantityLabel = works === null || works.length === 0
    ? DEFAULT_QUANTITY_LABEL
    : (unitOfWorks(works.map((w) => w.work)) === null
      ? MIXED_QUANTITY_LABEL
      : labelOfWorks(works.map((w) => w.work)) ?? MIXED_QUANTITY_LABEL)
  const quantityTitle = `${quantityLabel} sàn (${unit})`

  /**
   * Bumped by every write on this screen: the panels that read the deck's
   * progress on mount (progress, forecast) are keyed by it, so a layout,
   * weight or bay change shows in them at once.
   */
  const [panelsVersion, setPanelsVersion] = useState(0)
  /**
   * Bumped only when a layout's picture may have changed (an upload, a copy
   * from a package): re-signs the editor's image. Any other write leaves the
   * drawing on screen as it is.
   */
  const [imageVersion, setImageVersion] = useState(0)

  /** The name and code last read or saved. A field that differs was typed and is not saved. */
  const stored = useRef<{ name: string; code: string } | null>(null)
  /** Reads of the deck, numbered: one asked before the last that landed, or before a saved name, is dropped. */
  const deckRead = useRef(0)
  const deckLanded = useRef(0)
  /**
   * Reads the deck (with its layouts). `quiet` -- every reload after a write
   * -- keeps the page on screen: the cell editor stays mounted with any bays
   * the admin has not saved yet, and only the panels above are re-read. A name
   * or code typed and not saved stays too; another deck opens on its own.
   */
  const load = useCallback(async (quiet = false) => {
    if (creating || !deckId) return
    if (!quiet) {
      setLoading(true)
      stored.current = null
    }
    const read = ++deckRead.current
    try {
      const row = await getDeck(deckId)
      if (read <= deckLanded.current) return
      deckLanded.current = read
      setDeck(row)
      if (row) {
        const last = stored.current
        setName((typed) => (last === null || typed === last.name ? row.name : typed))
        setCode((typed) => (last === null || typed === last.code ? row.code : typed))
        stored.current = { name: row.name, code: row.code }
      }
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [creating, deckId])
  const reload = useCallback(() => {
    setPanelsVersion((v) => v + 1)
    reloadEvents()
    void load(true)
  }, [load, reloadEvents])

  useEffect(() => {
    void load()
  }, [load])

  /**
   * Every (work, deck, layout) weight of the project (R8-SAN-2), re-read with
   * the deck: a layout added or deleted rescales them server-side (R8-RUL-4).
   */
  const [weights, setWeights] = useState<WorkLayout[]>([])
  /**
   * Σ and count of each layout's bays, read only when a layout's total IS its
   * bays (a GS layout), and kept with the deck they were read for.
   */
  const [readSums, setReadSums] = useState<{ deckId: string; sums: LayoutCellSums } | null>(null)
  const hasGsLayout = (deck?.layouts ?? []).some((l) => l.gsEdit)
  const cellSums = hasGsLayout && readSums !== null && readSums.deckId === deck?.id ? readSums.sums : NO_CELL_SUMS
  /** The layout the cell editor shows; the first one until another is chosen. */
  const [editorLayoutId, setEditorLayoutId] = useState<string | null>(null)
  const editorRef = useRef<HTMLDivElement>(null)
  /** Unsaved bays in the cell editor (its `onDirtyChange`). */
  const [editorDirty, setEditorDirty] = useState(false)
  /** Bumped to throw the editor's unsaved bays away (a fresh editor re-reads its layout). */
  const [editorEpoch, setEditorEpoch] = useState(0)
  /** What the admin asked for while the editor, or A3.2, held unsaved changes, held behind the confirmation. */
  const [leaving, setLeaving] = useState<{ cells: boolean; stages: 'layout' | 'work' | null; then: () => void } | null>(null)
  /** At once when nothing it drops is unsaved, else after «Bỏ thay đổi chưa lưu?» (the ManpowerEntryCard pattern). */
  const askDrop = (cells: boolean, stages: 'layout' | 'work' | null, then: () => void) => {
    if (cells || stages !== null) setLeaving({ cells, stages, then })
    else then()
  }
  /** For what replaces the editor's bays only. */
  const confirmDrop = (then: () => void) => askDrop(editorDirty, null, then)
  const dropAndGo = () => {
    const next = leaving
    setLeaving(null)
    if (next?.cells) {
      setEditorDirty(false)
      setEditorEpoch((e) => e + 1)
    }
    if (next?.stages) {
      setDirtyStages(null)
      setStagesEpoch((e) => e + 1)
    }
    next?.then()
  }
  useEffect(() => {
    if (!deck) return
    let cancelled = false
    listWorkLayoutWeights(deck.projectId)
      .then((rows) => { if (!cancelled) setWeights(rows.filter((w) => w.deckId === deck.id)) })
      .catch((e: Error) => { if (!cancelled) setError(e.message) })
    if ((deck.layouts ?? []).some((l) => l.gsEdit)) {
      listDeckCells(deck.id)
        .then((cells) => {
          if (cancelled) return
          const sums = new Map<string, { qty: number; count: number }>()
          for (const c of cells) {
            if (!c.layoutId) continue
            const s = sums.get(c.layoutId) ?? { qty: 0, count: 0 }
            sums.set(c.layoutId, { qty: s.qty + c.areaM2, count: s.count + 1 })
          }
          setReadSums({ deckId: deck.id, sums })
        })
        .catch((e: Error) => { if (!cancelled) setError(e.message) })
    }
    return () => { cancelled = true }
  }, [deck])
  const layouts = deck?.layouts ?? []
  const editorLayout = layouts.find((l) => l.id === editorLayoutId) ?? layouts[0] ?? null
  const stageLayout = layouts.find((l) => l.id === stageLayoutId) ?? layouts[0] ?? null
  const stagesKey = `${activeStageWork}|${stageLayout?.id}|${stagesEpoch}`
  const stagesDirty = dirtyStages === stagesKey
  /** Bays or steps not saved yet, as they stand when a write lands rather than when it began. */
  const unsaved = useRef(false)
  useEffect(() => { unsaved.current = editorDirty || stagesDirty }, [editorDirty, stagesDirty])
  const onStagesDirty = (dirty: boolean) => {
    // A save landing after its panel was left clears that panel's mark only.
    setDirtyStages((marked) => (dirty ? stagesKey : marked === stagesKey ? null : marked))
    // Pinned while unsaved: «the first drawing» may become another one (a
    // reorder), and the draft must stay on the drawing it is of.
    if (dirty) {
      setStageWorkId(activeStageWork ?? null)
      setStageLayoutId(stageLayout?.id ?? null)
    }
  }
  /** `confirmDrop` for A3.2: another work or drawing starts a fresh panel. Names what is being changed. */
  const confirmDropStages = (what: 'layout' | 'work', then: () => void) => askDrop(false, stagesDirty ? what : null, then)
  /** `confirmDrop` for leaving Sửa or the page: the bays and the steps. */
  const confirmDropAll = (then: () => void) => askDrop(editorDirty, stagesDirty ? 'layout' : null, then)
  /** R8-SAN-3: the deck's quantity is the sum of its layouts'. */
  // Until a GS layout's bays are read, the stored total (kept = Σ by 0064) stands.
  const deckQuantity = deck ? deckRowQuantity(deck, cellSums === NO_CELL_SUMS ? undefined : cellSums) : 0

  // Loaded alongside the deck, and again after every save: the works a deck is
  // in are edited on the Công việc screen, so a stale list here would offer a
  // coat panel for a work this deck has just left.
  const deckRowId = deck?.id ?? null
  useEffect(() => {
    if (!deckRowId) return
    let cancelled = false
    listDeckWorks(deckRowId)
      .then((rows) => { if (!cancelled) { setWorks(rows); setWorksError(null) } })
      .catch((e: Error) => { if (!cancelled) setWorksError(e.message) })
    return () => { cancelled = true }
  }, [deckRowId, deck])

  /**
   * Writes the name and the code. A new deck arrives with its first layout
   * («Bản vẽ 1», seeded by the server), whose drawing and total are set on
   * the «Bản vẽ» card once the deck exists.
   */
  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      let id = deck?.id
      const ownerProject = deck?.projectId ?? search.get('project')
      if (!ownerProject) throw new Error('Chưa biết sàn này thuộc dự án nào. Mở lại từ danh sách sàn.')

      if (creating) {
        const siblings = await listDecks(ownerProject)
        id = await createDeck({ projectId: ownerProject, seq: siblings.length + 1, name, code })
      } else if (id) {
        await updateDeckIdentity(id, name, code)
        stored.current = { name, code }
        deckLanded.current = deckRead.current
      }
      if (!id) throw new Error('Không lưu được sàn.')

      // `relative: 'path'` because `..` otherwise walks the ROUTE tree, which
      // is nested differently here than in any test that renders this screen on
      // its own -- and the deck's address is a path, not a route depth.
      // `replace` so Back does not offer to create the deck a second time.
      if (creating) navigate(`../${id}`, { replace: true, relative: 'path' })
      else {
        // Unsaved bays or steps keep Sửa open: Xem would drop the first and show the second as if saved.
        if (!unsaved.current) setEditing(false)
        reload()
        message.success('Đã lưu thông tin sàn')
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <Spin style={{ display: 'block', margin: '25vh auto' }} />

  if (!creating && !deck) {
    return (
      <Space direction="vertical" style={{ width: '100%' }} size="middle">
        {error && <Alert type="error" message={error} />}
        <Alert type="warning" message="Không tìm thấy sàn này." />
        <Button onClick={() => navigate('..', { relative: 'path' })}>Về danh sách sàn</Button>
      </Space>
    )
  }

  const cancelEdit = () => {
    if (creating) {
      navigate('..', { relative: 'path' })
      return
    }
    confirmDropAll(() => {
      setName(stored.current?.name ?? '')
      setCode(stored.current?.code ?? '')
      setEditing(false)
    })
  }
  const leavePage = () => confirmDropAll(() => navigate('..', { relative: 'path' }))

  const identity = (
    /*
      Two fields across, wrapping: the deck's name and code. The drawings, their
      totals and how each is split are on the «Bản vẽ» card below (5.0.0).
    */
    <Form
      layout="vertical"
      style={{ display: 'flex', flexWrap: 'wrap', gap: '0 18px', alignItems: 'flex-start' }}
    >
      {/*
        Ids by hand: these are controlled inputs rather than antd Form fields,
        and without one the label is text sitting next to a box -- no screen
        reader, and no test, can tell which box it belongs to.
      */}
      <Form.Item label="Tên sàn" htmlFor="deck-name" required style={{ flex: '1 1 210px', minWidth: 0 }}>
        <Input id="deck-name" value={name} disabled={saving} onChange={(e) => setName(e.target.value)} />
      </Form.Item>
      <Form.Item label="Mã sàn" htmlFor="deck-code" required style={{ flex: '1 1 210px', minWidth: 0 }}>
        <Input id="deck-code" value={code} disabled={saving} onChange={(e) => setCode(e.target.value)} />
      </Form.Item>
      <Space style={{ flex: '1 1 100%' }}>
        <Button
          type="primary"
          loading={saving}
          disabled={!name || !code}
          onClick={() => void save()}
        >
          {creating ? 'Tạo sàn' : 'Lưu thông tin sàn'}
        </Button>
        <Button disabled={saving} onClick={() => cancelEdit()}>
          Huỷ
        </Button>
      </Space>
    </Form>
  )

  /** «Vẽ ô» on a layout: that layout in the cell editor, scrolled into view. */
  const drawLayout = (layoutId: string) => {
    const show = () => {
      setEditorLayoutId(layoutId)
      editorRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    }
    if (layoutId === editorLayout?.id) show()
    else confirmDrop(show)
  }

  /** The layout chooser of the cell editor, on a deck with several (FLT-07: a searchable select). */
  const layoutSelect = layouts.length > 1 && editorLayout ? (
    <Select
      aria-label="Bản vẽ · Phân ô"
      {...searchSelectProps}
      {...fullOptions}
      style={{ width: WORK_SELECT_WIDTH }}
      value={editorLayout.id}
      onChange={(id: string) => confirmDrop(() => setEditorLayoutId(id))}
      options={layouts.map((l) => ({ label: l.name, value: l.id }))}
    />
  ) : undefined

  return (
    <>
      <PageHeader
        sticky
        title={creating ? 'Sàn mới' : (deck?.name ?? '')}
        badge={creating ? undefined : deck?.code}
        facts={
          creating
            ? undefined
            : [
              deck?.cellCount ? { value: deck.cellCount, label: 'ô' } : { label: 'chưa dựng ô' },
              { value: formatAreaM2(deckQuantity), label: unit ?? undefined },
            ]
        }
        breadcrumbs={[{ label: 'Sàn', onClick: leavePage }]}
        onBack={leavePage}
        extra={
          creating ? undefined : (
            <>
              {progress !== null && (
                <div style={{ textAlign: 'right' }}>
                  <div style={{ ...type.label, color: palette.textTertiary }}>
                    Tiến độ sàn
                    <InfoTip text="Tổng hợp các công việc" />
                  </div>
                  <div style={{ marginTop: 7, ...type.displaySm, letterSpacing: '-0.032em' }}>
                    {formatPercent(progress)}
                  </div>
                </div>
              )}
              {/*
                A mode switch, not a "Sửa" button. Curating a deck replaces
                every bay, so which mode you are in has to be legible at a
                glance rather than inferred from whether a form is on screen.
              */}
              <Segmented
                value={editing ? 'edit' : 'view'}
                onChange={(v) => (v === 'edit' ? setEditing(true) : cancelEdit())}
                options={[
                  { label: 'Xem', value: 'view' },
                  { label: 'Sửa', value: 'edit' },
                ]}
              />
            </>
          )
        }
      />

      <PageBody>
        {error && <Alert type="error" message={error} closable onClose={() => setError(null)} />}

        <SectionCard
          code="A3.1"
          title="Thông tin sàn"
          facts={creating ? undefined : [{ value: layouts.length, label: 'bản vẽ' }]}
          collapsible
        >
          {/*
            The read-only cards are NOT an alternative to the form -- they sit
            above it in both modes. In edit mode they are what the admin checks
            their typing against: the deck as it is stored right now, beside the
            fields about to overwrite it.
          */}
          {(
            <div
              data-testid="deck-identity"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(196px, 1fr))',
                gap: 14,
              }}
            >
              <IdentityCard label="Tên sàn" value={deck?.name ?? ''} />
              <IdentityCard label="Mã sàn" value={deck?.code ?? ''} />
              <IdentityCard
                label={quantityTitle}
                value={formatAreaM2(deckQuantity)}
                tip="Tổng khối lượng các bản vẽ của sàn"
              />
              <IdentityCard label="Số ô" value={String(deck?.cellCount ?? 0)} />
              <IdentityCard label="Số bản vẽ" value={String(layouts.length)} />
            </div>
          )}
          {editing && (
            <div
              style={{
                marginTop: 18,
                paddingTop: 18,
                borderTop: `1px solid ${palette.borderSplit}`,
              }}
            >
              {identity}
            </div>
          )}
        </SectionCard>

        {/* The deck's drawings (R8-SAN-1): each with its image, total, split and GS rights. */}
        {deck && (
          <LayoutListCard
            deck={deck}
            editable={editing}
            works={works}
            weights={weights}
            cellSums={cellSums}
            onChanged={reload}
            onDraw={drawLayout}
            confirmDrop={(layoutId, then) => (layoutId === editorLayout?.id ? confirmDrop(then) : then())}
            onImageChanged={() => setImageVersion((v) => v + 1)}
          />
        )}

        {/*
          Above the drawing tools on purpose: the stages are what the bays are
          eventually painted to, so they are the deck's spec and the bays are
          the work against it. Declaring them after drawing 180 bays reads
          backwards.

          The drawing tools belong to editing, and only once there is a deck to
          attach them to: in create mode there is no deck id, no drawing and no
          cells for them to work on.

          Beside each work's coats, its weight of each drawing (R8-SAN-2) --
          only on a deck with several; one drawing holds 100 %.
        */}
        {deck && works !== null && works.length === 0 && (
          <SectionCard code="A3.2" title="Các bước thi công">
            <EmptyState
              title="Sàn này chưa thuộc công việc nào"
              description="Gán sàn vào một công việc trước, rồi quay lại đây cấu hình các bước thi công."
            />
            <div style={{ textAlign: 'center', marginTop: 12 }}>
              <Link to={`${APP_BASE_PATH}/admin/works?project=${deck.projectId}`}>Mở Công việc</Link>
            </div>
          </SectionCard>
        )}
        {worksError && <Alert type="error" showIcon message={worksError} />}
        {deck && works !== null && works.length > 0 && stageLayout && (
          <>
            <StageConfigPanel
              key={stagesKey}
              workId={activeStageWork ?? works[0].work.id}
              layoutId={stageLayout.id}
              editable={editing}
              onSaved={reload}
              onDirtyChange={onStagesDirty}
              // In the card's header, named by the card (M7).
              workSelect={works.length > 1 && (
                <Select
                  aria-label="Công việc · Các bước thi công"
                  {...searchSelectProps}
                  {...fullOptions}
                  style={{ width: WORK_SELECT_WIDTH }}
                  value={activeStageWork}
                  onChange={(id: string) => confirmDropStages('work', () => {
                    if (activeStageWork !== undefined) {
                      setSeenStageWorks((seen) => (seen.includes(activeStageWork) ? seen : [...seen, activeStageWork]))
                    }
                    setStageWorkId(id)
                  })}
                  options={works.map((x) => ({ label: x.work.name, value: x.work.id }))}
                />
              )}
              drawing={layouts.length > 1 ? {
                name: stageLayout.name,
                others: layouts.filter((l) => l.id !== stageLayout.id).map((l) => ({ id: l.id, name: l.name })),
                select: (
                  <Select
                    aria-label="Bản vẽ · Các bước thi công"
                    {...searchSelectProps}
                    {...fullOptions}
                    style={{ width: WORK_SELECT_WIDTH }}
                    value={stageLayout.id}
                    onChange={(id: string) => confirmDropStages('layout', () => setStageLayoutId(id))}
                    options={layouts.map((l) => ({ label: l.name, value: l.id }))}
                  />
                ),
              } : undefined}
            />
            {layouts.length > 1 && works
              .filter((w) => w.work.id === activeStageWork || seenStageWorks.includes(w.work.id))
              .map((w) => (
                <div key={w.work.id} hidden={w.work.id !== activeStageWork}>
                  <WeightsCard
                    workId={w.work.id}
                    workName={w.work.name}
                    deckId={deck.id}
                    layouts={layouts}
                    weights={weights}
                    editable={editing}
                    onSaved={reload}
                  />
                </div>
              ))}
          </>
        )}

        {/*
          One drawing at a time (R8-SAN-10): keyed by the layout, so choosing
          another starts a fresh editor on that layout's bays alone.
        */}
        {deck && editorLayout && (
          <div ref={editorRef}>
            <DeckEditor
              key={`${editorLayout.id}:${editorEpoch}`}
              deck={deck}
              layout={editorLayout}
              editable={editing}
              quantityLabel={quantityLabel}
              unit={unit}
              layoutSelect={layoutSelect}
              onSaved={reload}
              onDirtyChange={setEditorDirty}
              imageVersion={imageVersion}
            />
          </div>
        )}

        {/* Progress lives here rather than on a screen of its own: everything on
            it is about THIS deck, and making the admin pick a project and then a
            deck to reach what this screen already knows was one navigation too
            many. The project-wide half -- the rollup and the export -- stayed on
            the decks list, which is where a project-wide thing belongs.

            Rendered in BOTH modes. It used to be edit-only, which made the deck's
            view five lines of text and meant pressing "Sửa" to look at the
            drawing. Looking is not editing; only the writes are behind the
            button. */}
        {deck && (
          <DeckProgressPanel key={`progress-${panelsVersion}`} deckId={deck.id} editable={editing} onProgress={setProgress} />
        )}

        {/* Man-hours per update (Feedback Rv2, item 11), with the admin's
            backfill for rows written before hours existed. Under the progress
            panel because it is the same history seen by the hour, not the coat.

            The events are read ONCE here and handed to both panels: the deck's
            history is over a thousand rows on Main Deck, and reading it twice
            on one screen is a second of the admin's time for nothing. */}
        {deck && (
          <EffortHistoryPanel
            deckId={deck.id}
            editable={editing}
            events={events}
            error={eventsError}
            onRetry={reloadEvents}
            onSaved={reloadEvents}
          />
        )}

        {/* What is left, and whether the deadline holds (Feedback Rv2, item 13). */}
        {deck && <DeckForecastPanel key={`forecast-${panelsVersion}`} deckId={deck.id} editable={editing} events={events} />}
      </PageBody>

      <ConsequenceModal
        open={leaving !== null}
        tone="warn"
        title="Bỏ thay đổi chưa lưu?"
        consequences={[
          ...(leaving?.cells ? [`Các ô vừa sửa của bản vẽ «${editorLayout?.name ?? ''}» chưa được lưu`] : []),
          ...(leaving?.stages === 'layout' ? [`Các bước vừa sửa của bản vẽ «${stageLayout?.name ?? ''}» chưa được lưu`] : []),
          ...(leaving?.stages === 'work'
            ? [`Các bước vừa sửa của công việc «${works?.find((w) => w.work.id === activeStageWork)?.work.name ?? ''}» chưa được lưu`]
            : []),
        ]}
        okText="Bỏ thay đổi"
        onOk={dropAndGo}
        onCancel={() => setLeaving(null)}
      />
    </>
  )
}
