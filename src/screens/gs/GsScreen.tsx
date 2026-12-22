import {
  Alert, App, Button, Dropdown, Grid, Layout, Modal, Select, Spin,
} from 'antd'
import dayjs from 'dayjs'
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useParams } from 'react-router-dom'
import { useAuth } from '../../auth/AuthProvider'

import { DrawingCanvas } from '../../canvas/DrawingCanvas'
import { deckEffortTotals, effortDayKey, recordsWorkOnACoat } from '../../domain/effort'
import { todayAreaByStage } from '../../domain/today'
import { describeZone, formatPlanRange, zoneLabelBoxes } from '../../domain/plan'
import {
  paintLensColors, zoneColorMap, zoneLensColors, zoneLensLayers, zoneLensLayersByLayout, zonesOnLayout,
} from '../../domain/lens'
import { everyStep, stagesOfLayout, stepOnLayout } from '../../domain/layoutStages'
import { cellsOfLayout, layoutCodeLabel, layoutDenominator, layoutWeightMap } from '../../domain/layouts'
import { deckProgressOf, layoutStats, summariseDeck } from '../../domain/progress'
import { planImagePairs } from '../../domain/report'
import {
  EMPTY_EFFORT, type Cell, type DeckEvent, type DeckLayout, type Effort, type WorkDeckEntry,
  type WorkLayout, type WorkModel, type Zone,
} from '../../domain/types'
// One signed-URL helper for both roles: the bucket name and the 3600-second
// expiry belong in one place, and decksApi is a lib module rather than an admin
// one. Screens still never touch `supabase` directly.
import { getDrawingUrl, type DeckRow } from '../../lib/decksApi'
import { DEFAULT_QUANTITY_LABEL, DEFAULT_UNIT } from '../../domain/unit'
import { MISSING, formatAreaM2, formatPercent } from '../../lib/format'
import {
  listCoworkerNames, listDeckCells, listDeckStates, listDeckWorks, listProjectIndex,
  loadGsProject, loadGsProjectIdentity, setCellState, subscribeDeckStates,
  type CellStateView, type DeckWork, type GsDeck, type GsRealtimeStatus, type GsWork,
} from '../../lib/gsApi'
import { listDeckZones } from '../../lib/zonesApi'
import { listEmployees } from '../../lib/employeesApi'
import { listDeckEvents, loadDeckWorks, loadProjectModel } from '../../lib/progressApi'
import { layoutsTotal } from '../../lib/workModel'
import { buildReportWorkbook, reportFileName, type DeckImages } from '../../lib/reportXlsx'
import { buildProjectReport, deckReportImages, downloadWorkbook, planReportImages } from '../../lib/projectReport'
import { CellStageModal } from './CellStageModal'
import { applyCellChanges, createCellBuffer, type CellChanges } from './cellBuffer'
import { fieldError, fieldType, palette, shadowCard, space } from '../../theme'
import { CalendarOutlined, EllipsisOutlined, FileExcelOutlined, FolderOpenOutlined, LoadingOutlined } from '@ant-design/icons'
import { EmptyState } from '../../components/EmptyState'
import { ConsequenceModal } from '../../components/ConsequenceModal'
import { IconAction } from '../../components/IconAction'
import { DeckProgressCard, StageRollupCard, type DeckFigureStatus } from './DeckStatsCards'
import { DeckTodayCard } from './DeckTodayCard'
import { FieldLayout } from './FieldLayout'
import { FieldProjectSelect } from './FieldProjectSelect'
import { FIELD_TAB_BAR_SPACE, useFieldDrawWidth, useFieldPhone } from './fieldSections'
import { FilterBar } from '../../components/FilterBar'
import { FilterSheet } from '../../components/FilterSheet'
import { rememberProjectName } from './fieldProjects'
import { NO_WORK, decksOfWork, defaultWorkId, openWork, openingOf, rememberOpen, settleOpen, type OpenDeck } from './lastWork'
import { ALL_LAYOUTS, openingLayout, rememberLayout } from './lastLayout'
import { LayoutPicker } from './LayoutPicker'
import { LayoutStats } from './LayoutStats'
import { SectionCard } from '../../components/SectionCard'
import { WORK_SELECT_WIDTH, searchSelectProps, useFullOptionsProps } from '../../components/searchSelect'

/**
 * How long to wait for the realtime channel to reach SUBSCRIBED before telling
 * the foreman the screen may be stale. Ten seconds: long enough that a slow
 * site tether does not flash a warning on every deck change, short enough that
 * nobody works a whole bay off numbers that stopped moving.
 */
const REALTIME_CONNECT_TIMEOUT_MS = 10_000

/**
 * How long after SUBSCRIBED to re-read the deck.
 *
 * SUBSCRIBED does not mean the server has registered the subscription. Probed
 * against the live project: two clients signed in as the same GS, the watcher
 * subscribed, and a write issued immediately after SUBSCRIBED was NOT
 * delivered -- the same write four seconds later was. So there is a window
 * between the load effect's fetch and the subscription actually being live in
 * which another foreman's tap is lost entirely, and nothing on screen would
 * ever say so: the next refetch only happens on a reconnect.
 *
 * One re-read shortly after SUBSCRIBED closes it. Six seconds, not two: the
 * probe saw a write at four seconds delivered and one issued immediately not,
 * so a two-second grace could still fire inside the window it exists to close.
 * Cheap either way -- one small query per deck open.
 */
const REALTIME_REGISTRATION_GRACE_MS = 6_000

/** One in-flight `setCellState` for one (work, bay). See `pendingWrites`. */
interface PendingWrite {
  /**
   * Bumped by every later tap on the same cell. A rollback whose generation is
   * no longer the current one has been superseded and is dropped. Server truth
   * arriving for the cell over realtime removes the entry outright, which has
   * the same effect.
   */
  generation: number
  /**
   * The stage this cell is believed to hold on the SERVER -- deliberately NOT
   * the value on screen. A second tap while the first write is in flight
   * inherits the first tap's baseline, so if both writes fail the cell lands back
   * on the last confirmed value instead of on the first tap's optimistic one,
   * which was never persisted anywhere.
   */
  baselineStageId: string | null
}

/**
 * T52's cell editor, for a GS drawing bays on a `gs_edit` layout (R8-SAN-5).
 * Lazy: only a GS at a desk ever opens it, and a phone never downloads it.
 */
const DeckEditor = lazy(() => import('../admin/DeckEditor').then((m) => ({ default: m.DeckEditor })))

/**
 * One drawing card of the deck: a layout and its bays, or on a deck read
 * without layouts the deck's own legacy drawing (`layout` null).
 */
interface LayoutView {
  key: string
  layout: DeckLayout | null
  cells: Cell[]
  imagePath: string | null
  imageW: number | null
  imageH: number | null
}

const NO_STEPS: Pick<WorkDeckEntry, 'stages' | 'layoutStages'> = { stages: [], layoutStages: undefined }
const EMPTY_WORKS: DeckWork[] = []
const NOTHING_OPEN: OpenDeck = { workId: null, deckId: null }
/** The choice after the works, for the decks in none of them (R9B-WORK). */
const NO_WORK_LABEL = 'Chưa thuộc công việc'
const EMPTY_EVENTS: DeckEvent[] = []

/** The mesh with one work's states laid over it: what every lens reads. */
function projectCells(geometry: Cell[], byCell: Record<string, CellStateView> | undefined): Cell[] {
  return geometry.map((c) => ({
    ...c,
    stageId: byCell?.[c.id]?.stageId ?? null,
    note: byCell?.[c.id]?.note ?? '',
  }))
}

/**
 * One work's view of a deck as the domain reads it: the bays with that work's
 * states, the layouts and that work's layout weights, so every % is
 * `deckProgressOf` (R8-SAN-6). Without layouts it is the 4.1.0 deck.
 */
function workDeckEntry(
  deck: GsDeck, layouts: DeckLayout[], total: number, weightRows: WorkLayout[],
  steps: Pick<WorkDeckEntry, 'stages' | 'layoutStages'>, weight: number, workId: string | null, cells: Cell[],
): WorkDeckEntry {
  const weights = workId ? layoutWeightMap(weightRows, workId, deck.id) : undefined
  return {
    deck: {
      id: deck.id, code: deck.code, name: deck.name, totalAreaM2: total, cells,
      ...(layouts.length > 0 ? { layouts } : {}),
    },
    stages: steps.stages,
    layoutStages: steps.layoutStages,
    weight,
    ...(weights ? { layoutWeights: weights } : {}),
  }
}

/** pendingWrites key: one write is about one bay in one work. Ids are uuids, never slashed. */
const stateKey = (workId: string, cellId: string) => `${workId}/${cellId}`

/** A deck model re-read waiting for the one under way; `done` answers everybody who asked for it. */
interface ModelAsk {
  start: () => Promise<boolean>
  deckId: string | null
  withCells: boolean
  done: Promise<boolean>
}

export function GsScreen() {
  const { projectId } = useParams()
  const { profile } = useAuth()
  /** A viewer (0028) reads this screen and writes nothing; the database
   *  enforces it, the screen says so and offers no write control. */
  const readOnly = profile?.role === 'viewer'
  /** The signed-in role, for the GS-only cell drawing (R8-SAN-5). */
  const authRole = profile?.role

  /**
   * The bays works the open deck is in, each with its coats here (0024). Null
   * while the read is in flight, so "no work" is never shown for "not yet".
   */
  const [deckWorks, setDeckWorks] = useState<{ deckId: string; rows: DeckWork[] } | null>(null)
  /** Every work of the project in seq order, manual and uncounted ones too, with its decks (R9B-WORK). */
  const [projectWorks, setProjectWorks] = useState<GsWork[]>([])
  /**
   * The work chosen and the deck open in it: one state, so no render sees a
   * deck under a work it is not in. The drawing, the cards and the bay modal
   * are scoped to the work; every per-deck read follows the deck.
   */
  const [open, setOpen] = useState<OpenDeck>(NOTHING_OPEN)
  const activeDeckId = open.deckId
  /** Only the open deck's: the last one's rows say nothing of it, not even for the render between the two. */
  const works = deckWorks?.deckId === activeDeckId ? deckWorks.rows : null
  /** The bar's and the plan's selects read their options in full (FLT-04, M3). */
  const fullOptions = useFullOptionsProps()
  const [decks, setDecks] = useState<GsDeck[]>([])
  /** Every (work, deck)'s layout weights this session may read (0063); `layoutWeightMap` picks one. */
  const [layoutWeightRows, setLayoutWeightRows] = useState<WorkLayout[]>([])
  /** The deck's mesh, geometry only. Where each bay stands is in `states`. */
  const [geometry, setGeometry] = useState<Cell[]>([])
  /** states[workId][cellId]; a bay with no entry for a work is not started there. */
  const [states, setStates] = useState<Record<string, Record<string, CellStateView>>>({})
  /**
   * The signed drawings, by path, with the set of paths they were signed for.
   * Read through `imageUrlOf` below, which names them only while that set is
   * the open deck's: a deck change must never leave the previous deck's
   * drawing under the new title while the next URL is on the way (I1).
   */
  const [drawings, setDrawings] = useState<{ key: string; urls: Record<string, string> } | null>(null)
  /** Who may be named beside a note, by user id. See listCoworkerNames. */
  const [authorNames, setAuthorNames] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [projectError, setProjectError] = useState(false)
  const [drawingError, setDrawingError] = useState(false)
  /**
   * A failed stage read, kept apart from a deck that genuinely has none.
   *
   * Both leave `stages` empty, and an empty stage list makes every percentage
   * read 0% without raising anything -- the same "a refusal must never render as
   * missing data" rule `notMember` exists for.
   */
  const [stagesError, setStagesError] = useState(false)
  /**
   * The route gates on role, not on membership, so a GS can reach
   * `/gs/:projectId` for a project they are not in. RLS then answers every query
   * with zero rows and no error, which is byte-for-byte what a project whose
   * drawings nobody has uploaded yet looks like. Tracked separately so the
   * refusal can say so, rather than rendering as missing data (see GsProject).
   */
  const [notMember, setNotMember] = useState(false)
  /** The project whose answer is still wanted, for a re-read with no deck open. */
  const wantedProjectId = useRef<string | null>(null)
  /** A viewer reads every work (0034), which tells a deck in no work from one hidden from this account. */
  const seesEveryWork = authRole !== undefined && authRole !== 'gs'

  useEffect(() => {
    wantedProjectId.current = projectId ?? null
    if (!projectId) return
    let cancelled = false
    setLoading(true)
    setProjectError(false)
    setNotMember(false)
    // Names for the note thread, once per project rather than per bay. Its
    // failure is not the project's: the deck, the drawing and the write carry
    // on, and the thread signs its notes "Không rõ người ghi".
    listCoworkerNames()
      .then((names) => {
        if (!cancelled) setAuthorNames(names)
      })
      .catch(() => {})
    loadGsProject(projectId, seesEveryWork)
      .then((project) => {
        if (cancelled) return
        setNotMember(!project.isMember)
        // The name the Dự án switch shows while its list is on the way (M-1).
        if (project.name) rememberProjectName(projectId, project.name)
        setDecks(project.decks)
        setLayoutWeightRows(project.layoutWeights ?? [])
        setProjectWorks(project.works)
        // The work and the deck last chosen here (GS-02, R9B-WORK), else the first work that counts.
        setOpen(openingOf(projectId, project.works, project.decks))
      })
      .catch(() => {
        if (cancelled) return
        setProjectError(true)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [projectId, seesEveryWork])

  /** The deck whose answer is still wanted. See refetchDeck. */
  const wantedDeckId = useRef<string | null>(null)

  /**
   * The step lists read, for `wantedDeckId`. Numbered, so a slow answer
   * never puts an older list back over a newer one. Judged against the last
   * read that LANDED: a newer one that failed must not cost the older answer.
   */
  const worksRead = useRef(0)
  const worksLanded = useRef(0)
  const takeWorks = useCallback((deckId: string, read: number, rows: DeckWork[]) => {
    if (wantedDeckId.current !== deckId || read < worksLanded.current) return
    worksLanded.current = read
    setDeckWorks({ deckId, rows })
    setStagesError(false)
  }, [])

  /**
   * The open deck's works, each with its own coats here.
   *
   * Loaded per deck, not once per project: a main deck, a cellar deck and a
   * helideck carry different coat systems, so the legend, the ring and the
   * percentage all belong to the deck on screen. Cleared while the next deck's
   * load is in flight, so the legend can never show one deck's colours over
   * another's bays.
   */
  useEffect(() => {
    if (!activeDeckId) {
      setDeckWorks(null)
      return
    }
    let cancelled = false
    setDeckWorks(null)
    setStagesError(false)
    const read = ++worksRead.current
    listDeckWorks(activeDeckId)
      .then((rows) => { if (!cancelled) takeWorks(activeDeckId, read, rows) })
      // Not over the steps a later read has brought meanwhile.
      .catch(() => { if (!cancelled && worksLanded.current < read) setStagesError(true) })
    return () => { cancelled = true }
  }, [activeDeckId, takeWorks])

  const deck = decks.find((d) => d.id === activeDeckId) ?? null
  const workList = works ?? EMPTY_WORKS
  /**
   * The chosen work as the open deck has it. The deck's own rows are the newer
   * read: when they lack the chosen work, the deck is shown under one it is in
   * until the project is read again (below).
   */
  const activeWork = useMemo(() => {
    const fallback = defaultWorkId(workList.map((w) => w.work))
    return workList.find((w) => w.work.id === open.workId) ?? workList.find((w) => w.work.id === fallback) ?? null
  }, [workList, open.workId])
  /** What the «Công việc» select shows, and whose decks «Sàn» lists. */
  const shownWorkId = activeWork && projectWorks.some((w) => w.id === activeWork.work.id) ? activeWork.work.id : open.workId
  /** The active work's steps: the deck's rows, and each drawing's own list (0065). */
  const steps = activeWork ?? NO_STEPS
  const stages = steps.stages
  /** The active work's quantity and unit label everything below (RV6-35). */
  const quantityLabel = activeWork?.work.quantityLabel ?? DEFAULT_QUANTITY_LABEL
  const unit = activeWork?.work.unit ?? DEFAULT_UNIT
  /**
   * The deck as seen through the active work: the mesh with each bay's stage
   * and note for that work. Everything below -- colours, progress, the modal --
   * reads this, so a work change is one projection and nothing else moves.
   */
  const cells = useMemo(
    () => projectCells(geometry, activeWork ? states[activeWork.work.id] : undefined),
    [geometry, states, activeWork],
  )

  /**
   * The deck's drawings in seq order (R8-SAN-1). Empty on a deck read
   * without them, which is the 4.1.0 single drawing on `deck.imagePath`.
   */
  const layouts = useMemo(() => [...(deck?.layouts ?? [])].sort((a, b) => a.seq - b.seq), [deck])
  /** Several drawings: the picker, the per-layout figures and the layout-labelled codes (R8-SAN-7, -9). */
  const multi = layouts.length > 1
  /**
   * The picker's choice, kept with the deck it was made on. Until the foreman
   * picks, the layout remembered for the deck (`lastLayout`), else the first.
   */
  const [layoutPick, setLayoutPick] = useState<{ deckId: string; pick: string } | null>(null)
  const chosen = deck && layoutPick?.deckId === deck.id ? layoutPick.pick : null
  /** A choice still on the deck, else the opening one: a layout deleted under the screen leaves no empty picker. */
  const pick = deck && multi
    ? (chosen !== null && (chosen === ALL_LAYOUTS || layouts.some((l) => l.id === chosen))
      ? chosen
      : openingLayout(deck.id, layouts) ?? ALL_LAYOUTS)
    : null
  const chooseLayout = (next: string) => {
    if (!deck) return
    setLayoutPick({ deckId: deck.id, pick: next })
    rememberLayout(deck.id, next)
  }
  /** The one layout picked, or null under «Tất cả» and on a deck with one drawing. */
  const pickedLayout = multi && pick !== ALL_LAYOUTS ? layouts.find((l) => l.id === pick) ?? null : null
  /**
   * The drawing cards on screen: the picked layout, every layout under
   * «Tất cả», the one layout of a single-drawing deck (all of its bays,
   * `cellsOfLayout`), or the legacy deck drawing. Each card carries only its
   * own bays, because codes repeat across layouts and every canvas map is
   * keyed by code.
   */
  const views = useMemo<LayoutView[]>(() => {
    if (!deck) return []
    if (layouts.length === 0) {
      return [{ key: deck.id, layout: null, cells, imagePath: deck.imagePath, imageW: deck.imageW, imageH: deck.imageH }]
    }
    const shown = pickedLayout ? [pickedLayout] : layouts
    return shown.map((l) => ({
      key: multi ? `${deck.id}:${l.id}` : deck.id,
      layout: l,
      cells: cellsOfLayout({ cells, layouts }, l.id),
      imagePath: l.imagePath,
      imageW: l.imageW,
      imageH: l.imageH,
    }))
  }, [deck, layouts, multi, pickedLayout, cells])

  /**
   * The one per-deck cell fetch, shared by the load effect below and by the
   * realtime reconnect handler (spec §11 row 2), so the two cannot drift into
   * disagreeing about what "the deck's cells" means.
   *
   * Both callers can have a read in flight while the foreman changes tab, so the
   * answer is dropped unless its deck is still the one on screen -- the guard
   * the load effect used to carry as a per-effect `cancelled` flag. Without it a
   * slow reply for the previous deck lands on the new deck's drawing, colouring
   * bays that are not there and dividing by the wrong deck's area.
   */
  /**
   * A cell's write in flight, and what to put back on screen if it fails.
   *
   * Two jobs, in one map because both are keyed on the same thing -- one cell
   * and one write attempt.
   *
   * 1. A re-read must not overwrite a cell with a write in flight with the
   *    server's pre-write value: the PATCH and the GET race, and the GET can
   *    answer first. Without this, a tap made shortly before a re-read is undone
   *    on screen with no error -- the write did not fail, so nothing reports it.
   *
   * 2. The rollback must not restore a value that has since been superseded.
   *    `commitStage` used to close over the stage read from render-scope `cells`
   *    at tap time, which goes stale in two reproduced ways. Two foremen, one
   *    bay: A taps Tháo giáo, B commits Coat 3 and it arrives over realtime, A's
   *    write then fails and the rollback puts A's remembered "not started" back
   *    over B's Coat 3 -- the screen now contradicts the database with no further
   *    event coming to correct it. One foreman, double tap: Coat 2 then Coat 3 on
   *    the same bay, the first write fails and its rollback wipes the second
   *    write's optimistic value. `generation` is what discards a stale rollback.
   */
  const pendingWrites = useRef<Map<string, PendingWrite>>(new Map())
  /**
   * What this screen learnt about a (work, bay) and about a bay, and when, on
   * one counter. A read answers with the deck as it was when it started, so
   * anything learnt after that -- a save that landed, another foreman's event --
   * is newer than the answer and stays.
   */
  const clock = useRef(0)
  const stateAt = useRef<Map<string, number>>(new Map())
  const cellAt = useRef<Map<string, { at: number; cell: Cell | null }>>(new Map())
  const learnState = useCallback((key: string) => { stateAt.current.set(key, ++clock.current) }, [])

  /**
   * The deck whose cells and states have been read, and whether that read
   * succeeded. Until it names the deck on screen the stats cards are loading:
   * `geometry` is empty on a first load and the previous deck's on a deck
   * change, and either would be printed as this deck's figure. A failed
   * re-read after a good one keeps `ok`, as refetchDeck keeps the cells.
   */
  const [deckRead, setDeckRead] = useState<{ deckId: string; ok: boolean } | null>(null)

  /** When the newest read on screen began, on `clock`: one that began earlier has nothing to add. */
  const readLanded = useRef(0)
  /** Resolves to whether the screen now holds this read's answer or a newer one. */
  const refetchDeck = useCallback(async (deckId: string): Promise<boolean> => {
    const since = ++clock.current
    try {
      const [nextCells, nextStates] = await Promise.all([
        listDeckCells(deckId), listDeckStates(deckId),
      ])
      if (wantedDeckId.current !== deckId) return false
      if (since < readLanded.current) return true
      readLanded.current = since
      const late = [...cellAt.current].filter(([, { at }]) => at > since)
      setGeometry(late.length === 0 ? nextCells
        : applyCellChanges(nextCells, new Map(late.map(([id, { cell }]) => [id, cell]))))
      setDeckRead({ deckId, ok: true })
      const kept = new Set([
        ...pendingWrites.current.keys(),
        ...[...stateAt.current].filter(([, at]) => at > since).map(([key]) => key),
      ])
      setStates((prev) => {
        if (kept.size === 0) return nextStates
        // Keep the state of any (work, bay) still being written, or learnt
        // since this read began. Everything else comes from the server as normal.
        const merged: Record<string, Record<string, CellStateView>> = {}
        for (const [workId, byCell] of Object.entries(nextStates)) merged[workId] = { ...byCell }
        for (const key of kept) {
          const [workId, cellId] = key.split('/')
          const local = prev[workId]?.[cellId]
          if (local) (merged[workId] ??= {})[cellId] = local
        }
        return merged
      })
      return true
    } catch {
      // Deliberately does NOT clear the cells. A re-read failing on a site
      // tether is the common case, and blanking the deck would take the drawing
      // and every number away from a foreman whose data is still valid. The
      // load effect owns the empty state; this only ever refreshes.
      if (wantedDeckId.current !== deckId) return false
      setDeckRead((prev) => (prev?.deckId === deckId && prev.ok ? prev : { deckId, ok: false }))
      return false
    }
  }, [])

  useEffect(() => {
    wantedDeckId.current = activeDeckId
    // The previous deck's bays and states go with it: left in place until the
    // next read lands, a tap opened the old deck's bay under the new deck's
    // title and wrote (old bay, new deck) (I1).
    setGeometry([])
    setStates({})
    stateAt.current.clear()
    cellAt.current.clear()
    // And the read that named them: A -> B -> A must not print A's emptied
    // bays as 0,00% before A's re-read lands (R1). Loading, and taps gated.
    setDeckRead(null)
    if (!activeDeckId) return
    void refetchDeck(activeDeckId)
    return () => {
      wantedDeckId.current = null
    }
  }, [activeDeckId, refetchDeck])

  /**
   * The layouts the open deck is known to have. A bay arriving over realtime
   * on any other layout means the admin added one while this screen was open:
   * folded into the known ones it would count toward layout 1 (single-layout
   * rule), so the deck model -- layouts, weights, bays -- is read again.
   */
  const knownLayoutIds = useRef<Set<string>>(new Set())
  useEffect(() => {
    knownLayoutIds.current = new Set((decks.find((d) => d.id === activeDeckId)?.layouts ?? []).map((l) => l.id))
  }, [decks, activeDeckId])
  /*
    Also on a realtime reconnect and when the tab is shown again: the layouts
    and their weights are not published on realtime (0063), nor are the steps
    of each layout (0065), so a screen left open would otherwise keep lists the
    admin has since changed. The steps land with the layouts: a layout whose
    steps are not here yet would offer its bays another layout's.
    `withCells` re-reads the bays too, after the model, so both match.
    With no deck open, a manual work's %, or a work's first deck, is what is new.
    Only what changed is replaced: an unchanged list keeps its identity, and
    nothing downstream re-reads for it.
    Resolves to whether the project was read and taken.
  */
  const readModel = useCallback((deckId: string | null, withCells: boolean): Promise<boolean> => {
    if (!projectId) return Promise.resolve(false)
    const read = ++worksRead.current
    // A failed step read costs only the steps, which stay as they are.
    return Promise.all([loadGsProject(projectId, seesEveryWork), deckId === null ? null : listDeckWorks(deckId).catch(() => null)])
      .then(([project, rows]) => {
        if (wantedProjectId.current !== projectId || wantedDeckId.current !== deckId) return false
        // Unless a drawing came or went: with the old steps its bays would be
        // offered another drawing's. Kept as it was; the next trigger asks again.
        const layoutIds = project.decks.find((d) => d.id === deckId)?.layouts?.map((l) => l.id) ?? []
        const sameLayouts = layoutIds.length === knownLayoutIds.current.size
          && layoutIds.every((id) => knownLayoutIds.current.has(id))
        if (deckId !== null && !rows && !sameLayouts) return false
        if (deckId !== null && rows) takeWorks(deckId, read, rows)
        // Taken away while it was open: a refusal, never an empty project.
        setNotMember(!project.isMember)
        setDecks((prev) => (JSON.stringify(prev) === JSON.stringify(project.decks) ? prev : project.decks))
        const weights = project.layoutWeights ?? []
        setLayoutWeightRows((prev) => (JSON.stringify(prev) === JSON.stringify(weights) ? prev : weights))
        setProjectWorks((prev) => (JSON.stringify(prev) === JSON.stringify(project.works) ? prev : project.works))
        // The deck stays open while it can be, under a work it is in now.
        setOpen((prev) => settleOpen(prev, projectId, project.works, project.decks))
        return withCells && deckId !== null && project.decks.some((d) => d.id === deckId)
          ? refetchDeck(deckId).then(() => true) : true
      })
      // A failed re-read keeps the screen as it is; the next trigger asks again.
      .catch(() => false)
  }, [projectId, seesEveryWork, refetchDeck, takeWorks])

  /**
   * One model re-read at a time, and at most one waiting behind it: the answer
   * under way may be older than what the new ask is about, and a burst of new
   * bays still asks only once more. The one waiting takes the latest ask.
   */
  const modelRead = useRef<Promise<boolean> | null>(null)
  const nextModelRead = useRef<ModelAsk | null>(null)
  const rereadModel = useCallback((deckId: string | null, withCells = true): Promise<boolean> => {
    const next = nextModelRead.current
    const cellsToo = withCells || (next !== null && next.deckId === deckId && next.withCells)
    const start = () => {
      const read = readModel(deckId, cellsToo).finally(() => { modelRead.current = null })
      modelRead.current = read
      return read
    }
    if (next) {
      Object.assign(next, { start, deckId, withCells: cellsToo })
      return next.done
    }
    if (!modelRead.current) return start()
    const waiting: ModelAsk = {
      start, deckId, withCells: cellsToo,
      done: modelRead.current.then(() => {
        nextModelRead.current = null
        return waiting.start()
      }),
    }
    nextModelRead.current = waiting
    return waiting.done
  }, [readModel])

  /**
   * The two reads disagree about the open deck's works: the admin moved it
   * since the project was read, and «Công việc» and «Sàn» would offer the old
   * places. Read again, once per answer: a disagreement that stays must not
   * ask for ever. A read that failed does not count as asked.
   */
  const askedPlaces = useRef<string | null>(null)
  // Leaving the deck forgets its ask: another deck may have taken its turn.
  useEffect(() => () => { askedPlaces.current = null }, [activeDeckId])
  useEffect(() => {
    if (!activeDeckId || works === null) return
    const now = works.map((w) => w.work.id).sort().join()
    const known = projectWorks.filter((w) => w.deckIds.includes(activeDeckId)).map((w) => w.id).sort().join()
    const answer = `${activeDeckId}:${now}`
    if (now === known || askedPlaces.current === answer) return
    askedPlaces.current = answer
    void rereadModel(activeDeckId, false).then((read) => {
      if (!read && askedPlaces.current === answer) askedPlaces.current = null
    })
  }, [activeDeckId, works, projectWorks, rereadModel])

  /**
   * A bay at a step this screen has not read: the admin added it while the
   * deck was open. Drawn as is, the bay would look not started, so the steps
   * are read again -- once per unknown step, because one that is still unknown
   * afterwards was removed meanwhile, and asking again would never end. A
   * failed read does not count as having asked.
   */
  const askedSteps = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (!activeDeckId || works === null) return
    const unknown = works.flatMap((w) => {
      const known = new Set(everyStep(w).map((s) => s.id))
      return Object.values(states[w.work.id] ?? {})
        .flatMap(({ stageId }) => (stageId !== null && !known.has(stageId) ? [stageId] : []))
    }).filter((id) => !askedSteps.current.has(id))
    if (unknown.length === 0) return
    for (const id of unknown) askedSteps.current.add(id)
    const read = ++worksRead.current
    listDeckWorks(activeDeckId)
      .then((rows) => takeWorks(activeDeckId, read, rows))
      .catch(() => { for (const id of unknown) askedSteps.current.delete(id) })
  }, [activeDeckId, works, states, takeWorks])

  /** The tab shown again (a tablet woken, another app left): the model and the bays, once. */
  useEffect(() => {
    if (open.workId === null) return
    const onVisible = () => {
      if (document.visibilityState === 'visible') void rereadModel(activeDeckId)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [open.workId, activeDeckId, rereadModel])

  const [realtimeStatus, setRealtimeStatus] = useState<GsRealtimeStatus>('subscribed')
  /**
   * Whether this subscription has been down since it was opened. A ref, not
   * state: it is read inside the status callback and must not re-run the effect
   * (which would tear the channel down and rebuild it on every disconnect).
   */
  const wasDisconnected = useRef(false)
  /**
   * Watchdog for a channel that never connects at all.
   *
   * realtimeStatus starts optimistically at 'subscribed', so if the socket
   * never reaches SUBSCRIBED and never errors -- a captive portal on the site
   * wifi answers every request, a proxy that holds the websocket open -- no
   * status callback ever fires and the foreman sees no banner. They would go on
   * reading numbers that stopped updating, while deciding what to paint next.
   * Nothing else on this screen would say so, because their own writes still
   * succeed over plain HTTP.
   */
  const connectWatchdog = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Pending post-SUBSCRIBED re-read; see REALTIME_REGISTRATION_GRACE_MS. */
  const registrationRefetch = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!activeDeckId) return
    /**
     * Whether this effect's channel has already been torn down.
     *
     * `RealtimeChannel.unsubscribe` does not remove the `_onClose` hook that
     * `subscribe` registered (RealtimeChannel.js:159), so leaving a channel calls
     * this effect's own status callback with CLOSED -- AFTER the cleanup below has
     * run. Measured at the tip before this flag: one deck tab change produced
     * `listDeckCells` calls ['d1','d2','d2','d2'], three full-deck reads for one
     * deck on the exact tether the design worries about, plus a "Mất kết nối"
     * banner when nothing was wrong. A banner that appears routinely is one a
     * foreman learns to ignore, which is how a real outage gets missed.
     *
     * It gates onCellChange and onCellDelete too: a payload for the deck the
     * foreman has just left must not be folded into the deck they are now
     * looking at, which is the same defect wantedDeckId guards on the read path.
     */
    let disposed = false
    connectWatchdog.current = setTimeout(() => {
      setRealtimeStatus('disconnected')
      // Treated as a real disconnect so that if it does connect later, the
      // reconnect branch below re-reads the deck rather than trusting a socket
      // that has already missed an unknown number of writes.
      wasDisconnected.current = true
    }, REALTIME_CONNECT_TIMEOUT_MS)
    const applyCells = (changes: CellChanges) => {
      const at = ++clock.current
      for (const [id, cell] of changes) cellAt.current.set(id, { at, cell })
      setGeometry((prev) => applyCellChanges(prev, changes))
      const gone = [...changes].flatMap(([id, cell]) => (cell === null ? [id] : []))
      if (gone.length === 0) return
      setStates((prev) => {
        const next: Record<string, Record<string, CellStateView>> = {}
        for (const [workId, byCell] of Object.entries(prev)) {
          const rest = { ...byCell }
          for (const id of gone) delete rest[id]
          next[workId] = rest
        }
        return next
      })
    }
    /** Bays, not states: one save on a drawing shared by area sends hundreds (0066). */
    const cellBuffer = createCellBuffer({ apply: applyCells, reread: () => refetchDeck(activeDeckId) })
    const unsubscribe = subscribeDeckStates(activeDeckId, {
      onStateChange: (change) => {
        if (disposed) return
        // Last write wins on stage_id (spec §11 row 3): whatever arrives is the
        // newer truth for that (work, bay). Kept for every work, not only the
        // one on screen, so switching work shows what the other foreman did.
        //
        // Server truth for this (work, bay) also retires any pending rollback
        // for it: what arrived is newer than the value this tablet remembered
        // before its own write went out, so restoring that value would
        // contradict the database with no further event coming to correct it.
        pendingWrites.current.delete(stateKey(change.workId, change.cellId))
        learnState(stateKey(change.workId, change.cellId))
        setStates((prev) => ({
          ...prev,
          [change.workId]: {
            ...(prev[change.workId] ?? {}),
            [change.cellId]: { stageId: change.stageId, note: change.note },
          },
        }))
      },
      onCellChange: (next) => {
        if (disposed) return
        if (next.layoutId && knownLayoutIds.current.size > 0 && !knownLayoutIds.current.has(next.layoutId)) {
          void rereadModel(activeDeckId)
        }
        // The mesh moved under the states: a bay reshaped by a merge, or one the
        // admin has just added to a deck a foreman is already looking at. Merged
        // by id, appended when unknown; its states, if any, are keyed by the
        // same id and simply apply.
        cellBuffer.push(next.id, next)
      },
      onCellDelete: (cellId) => {
        if (disposed) return
        // A merge in the admin's deck editor is one UPDATE of the survivor to the
        // union area plus a DELETE of each absorbed cell (mergeCells keeps
        // topLeft.code). Without this branch the survivor grows here while the
        // absorbed cells stay, so their area is counted twice in every A_i and
        // in the percentage the customer makes schedule decisions from -- and it
        // can push Σ cell area past total_area_m2, which is the over-coverage
        // the pie has to disclose. Unknown ids fall out as a no-op: filter finds
        // nothing, which is what a delete on another client's stale row means.
        for (const key of [...pendingWrites.current.keys()]) {
          if (key.endsWith(`/${cellId}`)) pendingWrites.current.delete(key)
        }
        cellBuffer.push(cellId, null)
      },
      onStatus: (status) => {
        if (disposed) return
        if (status === 'subscribed' && connectWatchdog.current) {
          clearTimeout(connectWatchdog.current)
          connectWatchdog.current = null
        }
        setRealtimeStatus(status)
        if (status === 'disconnected') {
          wasDisconnected.current = true
          return
        }
        // Reconnected: the socket may have missed any number of writes while it
        // was down, so nothing short of a full re-read of the deck's cells is
        // safe (spec §11 row 2). Immediate, because the foreman is looking at a
        // screen we have already told them is stale.
        if (wasDisconnected.current) {
          wasDisconnected.current = false
          void refetchDeck(activeDeckId)
          // The layouts and weights too (not on realtime); the bays are read just above.
          void rereadModel(activeDeckId, false)
        }
        // And once more shortly after every SUBSCRIBED, reconnect or not: the
        // server registers the subscription some time AFTER reporting
        // SUBSCRIBED, so a write in that window reaches nobody.
        if (registrationRefetch.current) clearTimeout(registrationRefetch.current)
        registrationRefetch.current = setTimeout(() => {
          registrationRefetch.current = null
          void refetchDeck(activeDeckId)
        }, REALTIME_REGISTRATION_GRACE_MS)
      },
    })
    return () => {
      // Set BEFORE unsubscribe(), which is what fires the CLOSED this guards.
      disposed = true
      // Bays still waiting are the deck's just left: the next one reads its own.
      cellBuffer.dispose()
      if (connectWatchdog.current) {
        clearTimeout(connectWatchdog.current)
        connectWatchdog.current = null
      }
      if (registrationRefetch.current) {
        clearTimeout(registrationRefetch.current)
        registrationRefetch.current = null
      }
      // The latch resets because the NEXT channel opens alongside a fresh
      // listDeckCells from the deck effect, so it has nothing to catch up on.
      wasDisconnected.current = false
      // realtimeStatus deliberately does NOT reset. It used to be set back to
      // 'subscribed' here, which meant that during a genuine outage a deck tab
      // change cleared the staleness banner and nothing restored it for ten
      // seconds -- the connect watchdog's whole timeout. Reproduced: banner
      // shown, tab changed, absent at +9 s, back at +10,5 s. For those ten
      // seconds the screen looked healthy while showing whatever the last
      // successful read had left. The socket is shared across decks and its
      // health does not change because the foreman looked at another drawing, so
      // the last known state is carried across instead.
      unsubscribe()
    }
  }, [activeDeckId, refetchDeck, rereadModel, learnState])

  /**
   * Re-signed on every deck change rather than cached per deck: the URL is good
   * for an hour, and a tablet left open on one deck all shift would otherwise
   * lose its drawing with no way to get it back short of a reload.
   */
  /*
    Every drawing of the deck is signed at once (each layout's, or the legacy
    one), so the picker switches between them without a round trip. One that
    fails costs only its own card, with the warning above the drawings.
  */
  const drawingPaths = deck
    ? (layouts.length > 0 ? layouts.map((l) => l.imagePath) : [deck.imagePath]).filter((p): p is string => !!p)
    : []
  const drawingKey = drawingPaths.join('\n')
  useEffect(() => {
    const paths = drawingKey === '' ? [] : drawingKey.split('\n')
    if (paths.length === 0) {
      setDrawings(null)
      setDrawingError(false)
      return
    }
    let cancelled = false
    setDrawingError(false)
    void Promise.allSettled(paths.map((path) => getDrawingUrl(path))).then((results) => {
      if (cancelled) return
      const urls: Record<string, string> = {}
      results.forEach((r, i) => {
        if (r.status === 'fulfilled') urls[paths[i]] = r.value
      })
      setDrawings({ key: drawingKey, urls })
      setDrawingError(results.some((r) => r.status === 'rejected'))
    })
    return () => {
      cancelled = true
    }
  }, [drawingKey])
  /** A drawing's signed URL, only while it was signed for the deck on screen (I1). */
  const imageUrlOf = (path: string | null) =>
    (path !== null && drawings !== null && drawings.key === drawingKey ? drawings.urls[path] ?? null : null)

  /** Σ D_L of the bays on screen (R8-SAN-3), so a GS-drawn layout's total follows its bays live. */
  const deckTotal = deck
    ? (layouts.length > 0 && deckRead?.deckId === deck.id ? layoutsTotal(layouts, geometry) : deck.totalAreaM2)
    : 0
  /**
   * prog(D) and each coat's cumulative share, for this deck, in the active
   * work's coats and layout weights (R8-SAN-6). The denominator is each
   * layout's D_L (Σ for the deck), never the bays' own sum (spec §3.2).
   */
  const activeEntry = useMemo(() => (deck
    ? workDeckEntry(deck, layouts, deckTotal, layoutWeightRows, steps, activeWork?.weight ?? 0, activeWork?.work.id ?? null, cells)
    : null), [deck, layouts, deckTotal, layoutWeightRows, steps, activeWork, cells])
  const deckProgress = useMemo(() => (activeEntry ? deckProgressOf(activeEntry) : null), [activeEntry])
  /** «Bản vẽ» and «Cả sàn» for the active work (CR5-22), on a deck with several drawings. */
  const stats = useMemo(
    () => (activeEntry && activeWork && multi ? layoutStats(activeEntry) : null),
    [activeEntry, activeWork, multi],
  )

  /**
   * The coat rollups: on a deck with several drawings one per drawing on
   * screen, each its layout's own steps, bays and D_L -- a ring over drawings
   * with different steps would add areas of different things (0065). One for
   * the deck on a deck with one drawing.
   */
  const rollups = useMemo(() => {
    if (!multi) {
      return [{ key: 'deck', title: undefined, stages, stageProgress: deckProgress?.stages ?? [], cells, total: deckTotal }]
    }
    return views.flatMap((v) => {
      const row = v.layout ? deckProgress?.layouts?.find((l) => l.layoutId === v.layout!.id) : undefined
      return row && v.layout ? [{
        key: v.key,
        // Named under «Tất cả», where there are several; a picked drawing's is the card it was.
        title: pickedLayout ? undefined : `Tiến độ theo công đoạn · ${v.layout.name}`,
        stages: stagesOfLayout(steps, v.layout.id),
        stageProgress: row.stages,
        cells: v.cells,
        total: row.denominator,
      }] : []
    })
  }, [multi, views, pickedLayout, steps, stages, deckProgress, cells, deckTotal])

  /**
   * The deck's % in each of its works (GSW-R3), for the card's rows under the
   * chosen work's. Built locally from the same mesh and states the drawing
   * uses, so they move with a tap as fast as the colours do.
   */
  const deckModels = useMemo<WorkModel[]>(() => (deck
    ? workList.map((w) => ({
      work: w.work,
      decks: [workDeckEntry(
        deck, layouts, deckTotal, layoutWeightRows, w, w.weight, w.work.id, projectCells(geometry, states[w.work.id]),
      )],
    }))
    : []), [deck, layouts, deckTotal, layoutWeightRows, workList, geometry, states])
  const deckSummary = useMemo(
    () => (deck ? summariseDeck(deck.id, deckModels) : null),
    [deck, deckModels],
  )

  /**
   * The deck's stage changes, for Thông tin nhanh — Hôm nay (Feedback Rv5,
   * item 7).
   *
   * A read of its own, and it has to be one. `cell_states` -- everything the
   * drawing, the rollup and the deck percentage are built from -- records only
   * where each bay stands NOW: no timestamp, no man-hours (see CellStateView).
   * So "what did this deck produce today" and "what did it cost" cannot be
   * derived from anything already on this screen. `listDeckEvents` is the same
   * call the deck export makes, and it already pages past PostgREST's 1000-row
   * cap (progressApi's EVENT_PAGE).
   *
   * Keyed on the DECK, not on the work: the block covers every work the deck
   * belongs to (RV5-18), so changing the work picker must neither refetch nor
   * change what it shows.
   *
   * Deliberately NOT folded into refetchDeck, which also runs on every realtime
   * reconnect and shortly after every SUBSCRIBED. This is one read per deck
   * opened plus one per recorded bay, which is what a site tether can afford;
   * the day's figures do not need re-reading on a socket hiccup. It shares
   * `wantedDeckId` so a slow answer for the deck the foreman has just left is
   * dropped rather than shown against the deck they are now looking at.
   *
   * A failure keeps the previous answer, like refetchDeck's: the drawing and
   * every percentage on screen are still valid, and blanking the block would be
   * the only thing here claiming otherwise.
   *
   * Stored WITH the deck it was read for, and read back only when that matches,
   * rather than cleared on a deck change. A bare array would leave the previous
   * deck's man-hours on the rail for as long as the new deck's read is in
   * flight -- a figure quietly describing another deck -- and clearing it from
   * the effect is the setState React would rather be derived at render.
   */
  /** `rows` is null when the deck's first read failed: its figures are unknown, not 0. */
  const [deckEvents, setDeckEvents] = useState<{ deckId: string; rows: DeckEvent[] | null } | null>(null)
  const refreshDeckEvents = useCallback((deckId: string) => {
    listDeckEvents(deckId)
      .then((rows) => {
        if (wantedDeckId.current === deckId) setDeckEvents({ deckId, rows })
      })
      .catch(() => {
        // See above: the block keeps the figures it already has.
        if (wantedDeckId.current !== deckId) return
        setDeckEvents((prev) => (prev?.deckId === deckId && prev.rows ? prev : { deckId, rows: null }))
      })
  }, [])

  useEffect(() => {
    if (activeDeckId) refreshDeckEvents(activeDeckId)
  }, [activeDeckId, refreshDeckEvents])

  const todayEvents = (deckEvents?.deckId === activeDeckId ? deckEvents.rows : null) ?? EMPTY_EVENTS

  /*
    What the stats cards may print (see DeckFigureStatus). No deck, nothing
    to wait for. A failed stage read is not a load, and not a figure either:
    both cards print the missing mark under its warning, never a 0,00% that
    reads as nothing painted (I2).
  */
  const worksLoading = activeDeckId !== null && works === null && !stagesError
  const cellsStatus: DeckFigureStatus = activeDeckId === null ? 'ready'
    : deckRead?.deckId !== activeDeckId ? 'loading'
      : deckRead.ok ? 'ready' : 'unknown'
  const eventsStatus: DeckFigureStatus = activeDeckId === null ? 'ready'
    : deckEvents?.deckId !== activeDeckId ? 'loading'
      : deckEvents.rows === null ? 'unknown' : 'ready'
  const progressStatus: DeckFigureStatus = stagesError ? 'unknown' : worksLoading ? 'loading' : cellsStatus
  const todayStatus: DeckFigureStatus = stagesError ? 'unknown' : worksLoading ? 'loading' : eventsStatus
  /** The man-hour totals come from the events alone: a failed stage read leaves them readable (R2). */
  const todayTotalsStatus: DeckFigureStatus = worksLoading ? 'loading' : eventsStatus

  /**
   * The Vietnam calendar day, settled once per mount -- the same way
   * ProductivityDashboard and DeckForecastPanel settle theirs, so the three
   * agree about where a day starts (RV5-20). A tablet left open across midnight
   * keeps yesterday's key until it is reloaded, which is why the card prints the
   * date it is reporting rather than only the word "Hôm nay".
   */
  const todayKey = useMemo(() => effortDayKey(new Date().toISOString()), [])
  /**
   * Every coat the admin configured on this deck: the works in the order the
   * picker lists them, each work's coats in seq order as listDeckWorks sorts
   * them. The order is settled HERE and todayAreaByStage keeps it (RV5-17).
   */
  const todayStages = useMemo(
    () => {
      // Each row in its own work's unit (RV6-35): the block lists every work
      // of the deck, not only the active one. Attached here, after the domain
      // function, so `todayAreaByStage` stays as it is.
      const unitByWork = new Map(workList.map((w) => [w.work.name, w.work.unit]))
      return todayAreaByStage(
        todayEvents,
        workList.flatMap((w) => w.stages.map((s) => ({ workName: w.work.name, stageName: s.name }))),
        todayKey,
      ).map((row) => ({ ...row, unit: unitByWork.get(row.workName) ?? DEFAULT_UNIT }))
    },
    [todayEvents, workList, todayKey],
  )
  /**
   * Hours booked against no coat are left out (RV5-35). This card reported
   * `Tổng Mhr đã thực hiện đến hôm nay = 4,0` on a dev deck whose five coats
   * all read 0,0, because the m² rows above it are per coat and these four
   * figures were over every event. Linh's rule is that hours exist only where
   * a coat does (Q10), so the removal's hours belong in neither.
   *
   * Filtered here rather than in `deckEffortTotals`: the module is shared with
   * the report, whose history sheets list every event that happened.
   */
  const todayTotals = useMemo(
    () => deckEffortTotals(todayEvents.filter(recordsWorkOnACoat), todayKey),
    [todayEvents, todayKey],
  )

  /** Stage colour per cell CODE, which is what DrawingCanvas keys on. Shared
   *  with the admin's progress screen so the two cannot drift into colouring
   *  one deck two different ways. */
  const cellColors = useMemo(
    () => Object.fromEntries(views.map((v) => [v.key, paintLensColors(v.cells, stagesOfLayout(steps, v.layout?.id))])),
    [views, steps],
  )

  const [showPlan, setShowPlan] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [zones, setZones] = useState<Zone[]>([])
  /**
   * Each deck's % in each of its works, for the deck picker, with the project
   * it was read for.
   *
   * Empty until the batched read lands. Meanwhile the option is the deck's
   * name alone, the picker spinning, and after a failed read the missing mark
   * -- never a 0,00% it does not know: a wrong figure on the control the foreman
   * is choosing by is worse than no figure, and "-" while it loads reads as
   * "no figure" when there simply is not one yet.
   */
  const [deckPercents, setDeckPercents] = useState<{ projectId: string; decks: Record<string, Record<string, number>> } | null>(null)
  /** The project whose read failed, so the next project's load is not taken for a failure. */
  const [deckPercentsFailedFor, setDeckPercentsFailedFor] = useState<string | null>(null)
  const deckPercentsFailed = projectId !== undefined && deckPercentsFailedFor === projectId

  useEffect(() => {
    const ids = decks.map((d) => d.id)
    if (!projectId || ids.length === 0) return
    let cancelled = false
    listProjectIndex(projectId, ids)
      .then((index) => {
        if (cancelled) return
        // Each deck's own works and coats, never the open deck's: the option
        // carries the deck's % in the chosen work (R9B-WORK), and one batch
        // holds every work's, so choosing another reads nothing.
        setDeckPercents({
          projectId,
          decks: Object.fromEntries(decks.map((d) => [
            d.id, Object.fromEntries(summariseDeck(d.id, index[d.id] ?? []).perWork.map((row) => [row.work.id, row.progress])),
          ])),
        })
        setDeckPercentsFailedFor(null)
      })
      .catch(() => {
        // The options fall back to an em dash. Nothing else on the screen
        // depends on this, and an error banner for a figure on an option would
        // push the drawing down the page on a tablet.
        if (!cancelled) setDeckPercentsFailedFor(projectId)
      })
    return () => { cancelled = true }
  }, [projectId, decks, states])

  /**
   * Read once per deck, toggle or not (Feedback Rv2, item 7). It used to be
   * fetched only while "Hiện kế hoạch" was on, but the bay dialog now names the
   * bay's zones whether the overlay is drawn or not, so the plan is part of
   * opening a deck. One read per tab; the toggle only decides what is drawn.
   *
   * The stage filter is keyed to the deck it was chosen on, so it reads as
   * "Tất cả" the moment another deck opens: a stage id belongs to one (work,
   * deck), and carrying it across would filter the next deck's plan to
   * nothing while looking like a choice the foreman made. Derived, not reset
   * in the effect, so no render is spent on the reset.
   */
  const [planStage, setPlanStage] = useState<{ deckId: string | null; stageId: string | null }>(
    { deckId: null, stageId: null },
  )
  /**
   * The coat whose plan is on screen. Never "all" since Feedback Rv4: Linh
   * asked for the option to go ("Bỏ tùy chọn Tất cả trong bộ lọc vì không cần
   * thiết"), and it was already the awkward case -- with every zone of every
   * coat drawn at once, "done" and "not done" have no meaning and four zones
   * over one block stack four labels on one spot.
   *
   * Falls back to the deck's first coat, which is also what a foreman opening
   * the plan wants to see first.
   *
   * The picked drawing's own steps, or the grouped names under «Tất cả»; a
   * coat chosen on one is kept by name on the other (0065).
   */
  const pickedLayoutId = pickedLayout?.id
  const planOptions = useMemo(() => stagesOfLayout(steps, pickedLayoutId), [steps, pickedLayoutId])
  const planPicked = planStage.deckId === activeDeckId ? planStage.stageId : null
  const planStageObj = useMemo(
    () => (planPicked === null ? null : stepOnLayout(steps, planPicked, pickedLayoutId)) ?? planOptions[0] ?? null,
    [steps, planPicked, pickedLayoutId, planOptions],
  )
  const planStageId = planStageObj?.id ?? null
  useEffect(() => {
    if (!activeDeckId) {
      setZones([])
      return
    }
    let cancelled = false
    void listDeckZones(activeDeckId)
      .then((next) => {
        if (!cancelled) setZones(next)
      })
      .catch(() => {
        if (!cancelled) setZones([])
      })
    return () => {
      cancelled = true
    }
  }, [activeDeckId])

  /**
   * With the plan on, bays wear their ZONE's colour and the zones are named
   * once, in a panel over the corner of the drawing.
   *
   * It used to write each zone's date range onto every bay of it. On a
   * 184-bay deck that is 184 copies of three answers, at a size nobody reads
   * through a glove -- and it buried the drawing the foreman is matching
   * against the paper one in his hand.
   */
  const planZones = useMemo(
    () => zones.filter((z) => z.startDate || z.finishDate),
    [zones],
  )
  /**
   * Item 8: one coat's plan at a time when the foreman asks for it. Only the
   * ACTIVE work's stages are offered, because the zones' stage ids belong to
   * that work's stage rows; a zone of another work on this deck is filtered
   * out with the rest once a stage is chosen, and drawn with everything else
   * under "Tất cả". A zone names its own drawing's step, so the coat is
   * looked up on each zone's drawing.
   */
  const visibleZones = useMemo(
    () => (planStageId
      ? planZones.filter((z) => z.stageId === stepOnLayout(steps, planStageId, z.layoutId)?.id)
      : planZones),
    [planZones, planStageId, steps],
  )
  /** Same colours as A3.4 and the report: chosen colour, else the first
   *  palette entry no coat of this work wears on any drawing (item 6). Over ALL the deck's
   *  dated zones, not the filtered ones, so a zone keeps its colour when the
   *  filter changes. */
  const planColors = useMemo(
    () => zoneColorMap(planZones, everyStep(steps).map((st) => st.color)),
    [planZones, steps],
  )
  /**
   * A drawing card's zones: on a deck with several drawings only the zones
   * drawn on its layout (R8-SAN-8), since every map below is keyed by bay
   * code and codes repeat across layouts.
   */
  const zonesOfView = useCallback(
    (view: LayoutView) => zonesOnLayout(visibleZones, multi && view.layout ? view.layout.id : null),
    [visibleZones, multi],
  )
  /**
   * The plan as the admin's A3.4 draws it (Feedback Rv3, item 2).
   *
   * A flat zone colour on every bay was the same picture whether the coat had
   * been done or not, so the foreman could see WHERE the plan was and not
   * whether he had got through it. With a coat chosen, `zoneLensLayers` gives
   * the same three states the admin sees: reached is solid, planned-but-not-
   * reached is faint under a dashed frame in the zone's colour, and the rest
   * shows the drawing through.
   *
   * Under "Tất cả" there is no coat to measure "reached" against -- a bay is
   * done for one coat and not for the next -- so those zones stay flat, and
   * the caption under the drawing says which of the two views is on.
   *
   * Per drawing card, by its key.
   */
  const planLayers = useMemo(() => {
    if (!showPlan || !planStageObj) return null
    const byLayout = layouts.length > 0
      ? zoneLensLayersByLayout(layouts, cells, steps, planStageObj, visibleZones, planColors)
      : null
    return Object.fromEntries(views.map((v) => [
      v.key,
      byLayout && v.layout
        ? byLayout[v.layout.id]
        : zoneLensLayers(v.cells, stages, planStageObj, zonesOfView(v), planColors),
    ]))
  }, [showPlan, planStageObj, layouts, cells, steps, stages, visibleZones, planColors, views, zonesOfView])
  const planCellColors = useMemo(
    () => (showPlan
      ? Object.fromEntries(views.map((v) => [v.key, zoneLensColors(zonesOfView(v), v.cells, planColors)]))
      : undefined),
    [showPlan, views, zonesOfView, planColors],
  )
  /**
   * The zones named on the drawing itself (Feedback Rv3, item 4): "tên Zone và
   * ngày bắt đầu, ngày kết thúc tương ứng kế hoạch của CÔNG ĐOẠN ĐANG XEM".
   *
   * One coat at a time, deliberately. A zone is usually planned for every coat
   * -- the dev project has Zone 1 through Zone 3 each carrying four -- and
   * those four zones cover exactly the same bays, so under "Tất cả" their four
   * boxes coincide and the four labels stack into an unreadable pile. The
   * legend beside the drawing still names all of them.
   */
  const planZoneLabels = useMemo(
    () => Object.fromEntries(views.map((v) => [
      v.key, showPlan && planStageId ? zoneLabelBoxes(zonesOfView(v), v.cells) : [],
    ])),
    [showPlan, planStageId, views, zonesOfView],
  )
  /** The zones the plan's key lists: those of the drawings on screen. */
  const legendZones = useMemo(
    () => (multi ? visibleZones.filter((z) => views.some((v) => v.layout?.id === z.layoutId)) : visibleZones),
    [multi, visibleZones, views],
  )
  /**
   * Item 7, laptop side: the zone under the pointer, named once in a corner
   * card. Mouse only -- DrawingCanvas fires no hover for a touch -- so the
   * tablet gets the same lines in the bay dialog instead.
   */
  const [hover, setHover] = useState<{ view: string; code: string } | null>(null)
  const stageNameOf = (id: string) => everyStep(steps).find((st) => st.id === id)?.name ?? ''
  const hoverZones = useMemo(() => {
    if (!showPlan || !hover) return []
    const view = views.find((v) => v.key === hover.view)
    const cellId = view?.cells.find((c) => c.code === hover.code)?.id
    return cellId ? visibleZones.filter((z) => z.cellIds.includes(cellId)) : []
  }, [showPlan, hover, views, visibleZones])
  const zonesOfCell = (cell: Cell | null) =>
    (cell ? zones.filter((z) => z.cellIds.includes(cell.id)) : []).map((z) => ({
      name: z.name,
      stageName: stageNameOf(z.stageId),
      range: formatPlanRange(z.startDate, z.finishDate),
    }))

  /**
   * The bay tapped, with the deck and the work it was tapped in: a re-read may
   * change either under the open dialog, whose steps and bay then mean nothing.
   */
  const [tapped, setTapped] = useState<{ cell: Cell; deckId: string; workId: string } | null>(null)
  const selectedCell = tapped && tapped.deckId === activeDeckId && tapped.workId === activeWork?.work.id ? tapped.cell : null
  /** The tapped bay as the dialog names it: «<layout> · <code>» on a deck with several drawings (R8-SAN-7). */
  const selectedCodeText = selectedCell && multi
    ? layoutCodeLabel(layouts.find((l) => l.id === selectedCell.layoutId)?.name ?? '', selectedCell.code, true)
    : undefined
  /**
   * GS cell drawing (R8-SAN-5): the layout open in T52's editor, whether it
   * holds bays not saved yet, and the confirm before dropping them. Held by
   * id and read from `layouts`: the admin may change its total or its split,
   * or delete it, while the dialog is open.
   */
  const [drawing, setDrawing] = useState<{ projectId: string | undefined; layoutId: string; name: string } | null>(null)
  const drawLayout = drawing?.projectId === projectId ? layouts.find((l) => l.id === drawing?.layoutId) ?? null : null
  const [drawDirty, setDrawDirty] = useState(false)
  const [leavingDraw, setLeavingDraw] = useState(false)
  const drawWide = useFieldDrawWidth()
  const closeDraw = () => {
    setDrawing(null)
    setDrawDirty(false)
    setLeavingDraw(false)
  }
  /** The drawing that was gone at a re-read while its dialog was open: closed below, and said once. */
  const [lostDrawing, setLostDrawing] = useState<{ name: string } | null>(null)
  if (drawing !== null && drawLayout === null) {
    closeDraw()
    // Leaving for another project closes it too, but nothing was deleted there.
    if (drawing.projectId === projectId) setLostDrawing({ name: drawing.name })
  }
  /**
   * The crew named on the last update this session (Feedback Rv2, item 11),
   * seeded into the next bay's dialog. In memory only: a reload starts blank,
   * which is right for a tablet that changes hands between shifts.
   */
  const [lastNames, setLastNames] = useState({ leadName: '', painterName: '' })
  /**
   * The shared roster (Feedback Rv4). Read once when the screen opens: it is a
   * short list that changes when an admin edits it, not while a shift is on,
   * and the bay dialog cannot let anybody record without it.
   *
   * A failed read leaves it empty, and the dialog says so rather than
   * pretending the roster is empty on purpose.
   */
  const [employees, setEmployees] = useState<string[]>([])
  useEffect(() => {
    let cancelled = false
    listEmployees()
      .then((rows) => {
        if (!cancelled) setEmployees(rows.map((e) => e.fullName))
      })
      .catch(() => {
        if (!cancelled) setEmployees([])
      })
    return () => {
      cancelled = true
    }
  }, [])
  const { message } = App.useApp()
  useEffect(() => {
    if (lostDrawing) message.warning(`Không còn mở được bản vẽ «${lostDrawing.name}», đã đóng «Vẽ ô»`)
  }, [lostDrawing, message])
  /**
   * Which of the three shapes this screen is in.
   *
   * `lg` is where a drawing and a 372px rail both fit without the drawing
   * losing the width its tap targets need; below 768 is a phone, the one
   * breakpoint of every field screen (useFieldPhone, GS-06). antd's own
   * breakpoints, so this agrees with every Grid on the admin side rather than
   * inventing a second set.
   */
  const screens = Grid.useBreakpoint()
  const wide = Boolean(screens.lg)
  const phone = useFieldPhone()
  /** A fixed panel's bottom offset, lifted over the phone's bottom tab bar (GS-06). */
  const overBottomBar = (px: number) => (phone ? `calc(${px}px + ${FIELD_TAB_BAR_SPACE})` : px)

  /**
   * The XLSX for THIS deck (Feedback Rv1, item 6), through the same loaders
   * and renderers as the admin's project export, so the two files cannot
   * describe one deck differently. Scoped to the deck -- no Overview sheet --
   * and named with the deck code, so two tabs exported on one day do not
   * overwrite each other in a downloads folder. No confirm step: one deck, one
   * download, nothing on the server changes.
   */
  /**
   * The whole project in one workbook, from the foreman's screen (Feedback
   * Rv4). Same builder as the admin's decks list, so the two files cannot
   * describe one project differently.
   */
  const [exportingProject, setExportingProject] = useState(false)
  /** The phone's ⋯ export menu, open or not, for its aria-expanded (M-3). */
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const exportProject = async () => {
    if (!projectId) return
    setExportingProject(true)
    try {
      const [project, model, userNames] = await Promise.all([
        loadGsProjectIdentity(projectId),
        loadProjectModel(projectId),
        // Attribution only; a failed names read must not fail the file.
        listCoworkerNames().catch(() => ({})),
      ])
      if (model.decks.length === 0) {
        throw new Error('Chưa có sàn nào bạn được phân quyền trong dự án này.')
      }
      const blob = await buildProjectReport({
        projectName: project.name,
        projectCode: project.code,
        model,
        userNames,
      })
      downloadWorkbook(blob, reportFileName(project.code, dayjs().format('YYYY-MM-DD')))
      message.success('Đã xuất báo cáo cả dự án')
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setExportingProject(false)
    }
  }

  const exportDeck = async () => {
    if (!projectId || !deck) return
    setExporting(true)
    try {
      const [project, dw, events, zones, userNames] = await Promise.all([
        loadGsProjectIdentity(projectId),
        loadDeckWorks(deck.id),
        listDeckEvents(deck.id),
        listDeckZones(deck.id),
        // Attribution only; a failed names read must not fail the file.
        listCoworkerNames().catch(() => ({})),
      ])
      if (!dw) throw new Error('Sàn này không còn tồn tại.')
      // The pictures are coloured by the deck's first work; the sheet's
      // figures come from every work through the model below.
      const first = dw.works[0] ?? null
      const cells = first?.cells ?? dw.deck.cells
      // One drawing and pie per layout on a deck of several (R8-SAN-13), the
      // same pictures as the admin's export.
      const images: Record<string, DeckImages> = {
        [dw.deck.id]: await deckReportImages(dw, dw.deck.totalAreaM2, cells, first ?? NO_STEPS),
      }
      // Each work with this one deck inside it: what the Overview would see,
      // and what the deck sheet's per-work blocks read -- in the work's layout
      // weights, so the deck % is the weighted one (R8-SAN-6).
      const works = dw.works.map((v) => ({
        work: v.work,
        decks: [{
          deck: { ...dw.deck, cells: v.cells }, stages: v.stages, layoutStages: v.layoutStages, weight: v.weight,
          ...(v.layoutWeights ? { layoutWeights: v.layoutWeights } : {}),
        }],
      }))
      const reportDecks = [{
        deck: { ...dw.deck, cells },
        areaSource: dw.areaSource,
        userNames,
        zones,
        events,
      }]
      // The Plan sheet's layouts (Feedback Rv2, item 10), same renderer as
      // the admin's export; a failed picture costs only itself.
      const planImages = await planReportImages(planImagePairs(reportDecks, works), () => dw)
      const blob = await buildReportWorkbook({
        projectName: project.name,
        projectCode: project.code,
        works,
        decks: reportDecks,
        images,
        planImages,
        scope: 'deck',
      })
      const href = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = href
      a.download = reportFileName(
        `${project.code}-${dw.deck.code}`, dayjs().format('YYYY-MM-DD'),
      )
      a.click()
      // Revoked on the next tick: Safari has not started the download when
      // click() returns, and a revoked URL gives a silent zero-byte file.
      setTimeout(() => URL.revokeObjectURL(href), 0)
      message.success('Đã xuất báo cáo')
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setExporting(false)
    }
  }

  /**
   * Spec §11 row 1: optimistic local update so the chart moves with no
   * perceptible delay; on failure roll back and raise message.error.
   *
   * The rollback restores ONE cell, found by id, rather than a snapshot of the
   * whole array. A snapshot would also discard anything that arrived for another
   * cell while this write was in flight -- another foreman's tick, delivered over
   * realtime -- and it would look correct in any test that only touches one cell.
   *
   * And it is gated on this cell's write generation, so a rollback that has been
   * overtaken is dropped rather than applied over the newer truth. See
   * PendingWrite for the two reproduced scenarios that needs.
   */
  const commitStage = (cellId: string, stageId: string | null, note = '', effort: Effort = EMPTY_EFFORT) => {
    if (!activeWork || !activeDeckId) return
    if (effort.leadName.trim() !== '' || effort.painterName.trim() !== '') {
      setLastNames({ leadName: effort.leadName, painterName: effort.painterName })
    }
    const workId = activeWork.work.id
    const key = stateKey(workId, cellId)
    const superseded = pendingWrites.current.get(key)
    const generation = (superseded?.generation ?? 0) + 1
    const baselineStageId = superseded
      ? superseded.baselineStageId
      : states[workId]?.[cellId]?.stageId ?? null
    pendingWrites.current.set(key, { generation, baselineStageId })
    // The optimistic update carries the note as well as the stage, so
    // reopening the bay before the write settles shows what was just typed
    // rather than the note it is replacing.
    const put = (state: CellStateView) => (prev: typeof states) => ({
      ...prev,
      [workId]: { ...(prev[workId] ?? {}), [cellId]: state },
    })
    setStates(put({ stageId, note }))
    void setCellState(cellId, workId, activeDeckId, stageId, note, effort)
      .then(() => {
        learnState(key)
        // Thông tin nhanh — Hôm nay reads cell_events, which the optimistic
        // update above does not touch. Without this the block sits still while
        // the foreman records the very work it is reporting on.
        refreshDeckEvents(activeDeckId)
      })
      .catch(() => {
        // Only the newest attempt for this (work, bay) may roll it back. An
        // older one finishing late would otherwise undo a later tap, or
        // overwrite a value another foreman's write has since delivered.
        if (pendingWrites.current.get(key)?.generation === generation) {
          setStates((prev) => put({
            stageId: baselineStageId, note: prev[workId]?.[cellId]?.note ?? '',
          })(prev))
        }
        // Raised either way. This tablet's write did not land, and that is true
        // whether or not the bay on screen still shows what was tapped.
        message.error('Không lưu được tiến độ. Kiểm tra kết nối rồi thử lại.')
      })
      .finally(() => {
        // Guarded, so an earlier attempt settling late does not strip the
        // re-read protection from a write that is still in flight.
        if (pendingWrites.current.get(key)?.generation === generation) {
          pendingWrites.current.delete(key)
        }
      })
  }

  /*
    GS-06: the one field header -- Sàn · Năng suất · KPI and the account
    menu -- in EVERY state of this screen (M-4), from the same FieldLayout,
    so React keeps the one instance: a project switch spins the body under a
    header that stays put, and a refusal or a failed load still offers the
    tabs and logout.
  */
  // The copyright line lines up with this page's side padding (RV7-2).
  const inShell = (body: ReactNode) => (
    <FieldLayout projectId={projectId} copyrightInset={phone ? space.md : space.lg}>{body}</FieldLayout>
  )
  /*
    GS-07: the project switch, first in the page's bar, also while a project
    loads, fails or refuses: it is the way to another project from all three.
    Its value is the route's id, so the previous project's name can never sit
    over the next one's load or failure (M-4b).
  */
  const projectBar = (body: ReactNode) => (
    <>
      {projectId && (
        // Longhands: a shorthand beside paddingBottom loses the 0 when the
        // breakpoint re-renders (M-1). The loaded page's bar sits at this inset too.
        <div style={{ paddingTop: phone ? space.md : space.lg, paddingInline: phone ? space.md : space.lg }}>
          <FilterBar><FieldProjectSelect projectId={projectId} /></FilterBar>
        </div>
      )}
      {body}
    </>
  )

  if (loading) {
    return inShell(projectBar(<Spin style={{ display: 'block', margin: '25vh auto' }} />))
  }

  if (projectError) {
    return inShell(projectBar(
      <div style={{ maxWidth: 360, margin: '25vh auto' }}>
        <Alert
          type="error"
          message="Không tải được dữ liệu dự án"
          description="Kiểm tra kết nối mạng rồi thử lại."
          action={
            <Button onClick={() => window.location.reload()}>
              Thử lại
            </Button>
          }
        />
      </div>,
    ))
  }

  // A refusal, rendered as a refusal. Before this the screen showed the same
  // "Sàn này chưa có bản vẽ" over "Tổng diện tích sàn: 0,00 m²" that a project
  // awaiting its drawings shows, so a GS who mistyped a project id -- or followed
  // a link to a platform they are not assigned to -- had no way to tell "not
  // yours" from "not uploaded yet", and would wait for an upload that was never
  // coming. Same wording as the index route's, in the singular: whatever the
  // cause, the action is to talk to the administrator.
  if (notMember) {
    return inShell(projectBar(
      <div style={{ maxWidth: 360, margin: '25vh auto' }}>
        <Alert
          type="info"
          message="Không xem được dự án này"
          description="Tài khoản hợp lệ, nhưng chưa được gán vào dự án này. Liên hệ quản trị viên để được thêm vào dự án."
        />
      </div>,
    ))
  }

  const noWorks = works !== null && workList.length === 0 && !stagesError

  /**
   * What the foreman chose. Remembered on the choice, never on the load: a
   * project's first render must not write the previous project's deck under its
   * key.
   */
  const choose = (next: OpenDeck) => {
    setOpen(next)
    // A dialog a re-read closed must not come back with its deck or work.
    setTapped(null)
    closeDraw()
    if (projectId) rememberOpen(projectId, next)
  }
  /** Opens a deck of the work on screen: every per-deck read follows `activeDeckId`. */
  const chooseDeck = (id: string) => choose({ workId: shownWorkId, deckId: id })
  /** Another work keeps the open deck when it has it, else opens the last or the first of its own (R9B-WORK). */
  const chooseWork = (id: string) => {
    if (projectId) choose(openWork(projectId, id, projectWorks, decks, activeDeckId))
  }
  /** The decks «Sàn» lists: the shown work's, and the open one whatever the last read said. */
  const shownDecks = decksOfWork(shownWorkId, projectWorks, decks)
  const listedDecks = deck && !shownDecks.includes(deck) ? [deck, ...shownDecks] : shownDecks
  /**
   * A deck's % in the shown work: null when it cannot be known, undefined while
   * it is on the way. The open deck's is the figure «Tiến độ sàn» prints, from
   * the same bays, so the two never differ (R9B-WORK).
   */
  const deckPercentOf = (id: string): number | null | undefined => {
    if (id === activeDeckId && progressStatus !== 'loading') {
      return progressStatus === 'ready' ? deckProgress?.progress ?? 0 : null
    }
    if (deckPercentsFailed) return null
    if (deckPercents === null || deckPercents.projectId !== projectId) return undefined
    // In no work there is nothing to be ahead of: 0, as its card says.
    return shownWorkId === NO_WORK ? 0 : deckPercents.decks[id]?.[shownWorkId ?? ''] ?? null
  }
  /** GS-03's deck picker (see the bar below), full width in the phone's row and sheet (FLT-04). */
  const deckSelect = (block: boolean) => open.workId !== null && (
    <Select
      aria-label="Sàn"
      {...searchSelectProps}
      {...fullOptions}
      value={activeDeckId ?? undefined}
      onChange={chooseDeck}
      // A work without a deck keeps the control in its place, with nothing to choose.
      disabled={listedDecks.length === 0}
      placeholder="Chưa có sàn"
      loading={listedDecks.some((d) => deckPercentOf(d.id) === undefined)}
      style={{ width: block ? '100%' : 320, maxWidth: '100%' }}
      options={listedDecks.map((d) => {
        const percent = deckPercentOf(d.id)
        return {
          value: d.id,
          label: percent === undefined ? d.name : `${d.name} · ${percent === null ? MISSING : formatPercent(percent)}`,
          searchKey: d.name,
        }
      })}
    />
  )
  const unassigned = decksOfWork(NO_WORK, projectWorks, decks).length > 0
  /** Any work but the one a fresh tab opens on counts on the phone's Bộ lọc badge (FLT-04). */
  const workIsDefault = shownWorkId === (defaultWorkId(projectWorks) ?? (unassigned ? NO_WORK : null))
  const workOptions = [
    ...projectWorks.map((w) => ({ label: w.name, value: w.id })),
    ...(unassigned || shownWorkId === NO_WORK ? [{ label: NO_WORK_LABEL, value: NO_WORK }] : []),
  ]
  /*
    GSW-R1, R9B-WORK: the work the drawing is showing, always on screen, with
    every work of the project. Everything below -- the decks, colours, cards,
    plan, the bay modal -- follows it. Named by its aria-label, no label on
    screen (FLT-01); a searchable select, as on every screen (FLT-03).
  */
  const workSelect = (block: boolean) => (
    <Select
      aria-label="Công việc"
      {...searchSelectProps}
      {...fullOptions}
      style={{ width: block ? '100%' : WORK_SELECT_WIDTH, maxWidth: '100%' }}
      value={shownWorkId ?? undefined}
      onChange={chooseWork}
      // A project without works keeps the control in its place, with nothing to choose.
      disabled={workOptions.length === 0}
      placeholder="Chưa có công việc"
      options={workOptions}
    />
  )
  /** The chosen work when it has no deck: manual, or not given any yet. */
  const decklessWork = activeDeckId === null ? projectWorks.find((w) => w.id === open.workId) ?? null : null
  /*
    The inline bar (768 px and wider): Dự án, the work and its decks, each
    applied as it changes (RV7-3). Dự án opens the other project's page.
  */
  const barControls = (
    <>
      {projectId && <FieldProjectSelect projectId={projectId} />}
      {workSelect(false)}
      {deckSelect(false)}
    </>
  )
  /*
    The phone's sheet (FLT-04): Dự án and the work, each applied as it
    changes (RV7-3). Sàn is not repeated here: it stays in the row.
  */
  const sheetControls = (
    <>
      {projectId && <FieldProjectSelect projectId={projectId} width="100%" />}
      {workSelect(true)}
    </>
  )

  /**
   * One drawing card: the deck's drawing, or one layout's (R8-SAN-9). On a
   * deck with several drawings the card is titled with the layout's name and
   * carries the layout's own quantity, bays, plan and taps; the plan controls
   * sit on the first card only, since they apply to every drawing on screen.
   * `view` null is a deck not chosen yet, which keeps the empty card.
   */
  const renderDrawingCard = (view: LayoutView | null, index: number) => {
    const imageUrl = view ? imageUrlOf(view.imagePath) : null
    const viewCells = view?.cells ?? cells
    const layers = view ? planLayers?.[view.key] : undefined
    const drawable = view?.layout && view.layout.gsEdit && authRole === 'gs' && !readOnly && workList.length > 0 && drawWide
      ? view.layout
      : null
    const planControls = index === 0 && (
      <>
        {/* Icon and the word on every width (RV7-8, Linh): an icon
            alone was hard to read for a control used this often, so
            this one is excepted from ACT-01. */}
        <Button
          icon={<CalendarOutlined />}
          aria-label="Hiện kế hoạch"
          type={showPlan ? 'primary' : 'default'}
          aria-pressed={showPlan}
          onClick={() => setShowPlan((on) => !on)}
          style={{ flex: 'none' }}
        >
          Kế hoạch
        </Button>
        {showPlan && planOptions.length > 0 && (
          <Select
            id="gs-plan-stage"
            aria-label="Công đoạn kế hoạch"
            {...searchSelectProps}
            {...fullOptions}
            value={planStageId ?? undefined}
            onChange={(v) => setPlanStage({ deckId: activeDeckId, stageId: v })}
            // A phone's coat names ran to "Blast + C…" at 120: the
            // select takes the row's free width there, 160 at least.
            style={phone ? { flex: '1 1 auto', minWidth: 160 } : { width: 180 }}
            options={planOptions.map((st) => ({ value: st.id, label: st.name }))}
          />
        )}
      </>
    )
    return (
      <SectionCard
        key={view?.key ?? 'none'}
        title={multi && view?.layout ? view.layout.name : deck?.name}
        facts={deck ? [{
          value: formatAreaM2(multi && view?.layout ? layoutDenominator(view.layout, view.cells) : deckTotal),
          label: unit,
        }] : undefined}
        bodyPadding={0}
        // On a phone the coat select grows into the header row's free width.
        extraFill={phone}
        extra={(planControls || drawable) && (
          /*
            A button, not a switch. It is pressed through a glove, so it
            carries the field theme's full 48px height and its own label --
            a 20px switch beside separate text is two targets for one
            decision.
          */
          <div style={{ display: 'flex', alignItems: 'center', gap: space.sm, flex: '1 1 auto', minWidth: 0, justifyContent: 'flex-end' }}>
            {/* R8-SAN-5: a GS draws this layout's bays at a desk or a tablet
                held landscape; a phone only records progress. */}
            {drawable && (
              <IconAction verb="editMode" label="Vẽ ô" onClick={() => setDrawing({ projectId, layoutId: drawable.id, name: drawable.name })} />
            )}
            {planControls}
          </div>
        )}
      >
        {deck && view && view.imagePath && view.imageW && view.imageH && imageUrl ? (
          <div style={{ position: 'relative' }}>
            <DrawingCanvas
              key={view.key}
              imageUrl={imageUrl}
              imageW={view.imageW}
              imageH={view.imageH}
              cells={viewCells}
              selectedCodes={[]}
              cellColors={showPlan ? (layers?.colors ?? planCellColors?.[view.key] ?? {}) : (cellColors[view.key] ?? {})}
              cellOpacities={showPlan ? layers?.opacities : undefined}
              outlineColors={showPlan ? layers?.outlines : undefined}
              zoneLabels={showPlan ? planZoneLabels[view.key] : undefined}
              panZoom
              onCellHover={showPlan ? ((code) => setHover(code === null ? null : { view: view.key, code })) : undefined}
              onCellClick={(code) => {
                // No work, nothing to record against: the drawing is a
                // drawing until the admin assigns the deck.
                if (!activeWork) return
                // Nor before this deck's own read has landed: a bay can
                // arrive ahead of it over realtime, with its states not
                // read yet, and a tap would record over them (I1).
                if (activeDeckId === null || deckRead?.deckId !== activeDeckId) return
                // This card's own bay: codes repeat across layouts (R8-SAN-7).
                const cell = viewCells.find((c) => c.code === code)
                setTapped(cell ? { cell, deckId: activeDeckId, workId: activeWork.work.id } : null)
              }}
            />
            {/*
              The plan's key, once, over the corner of the drawing rather
              than written onto all 184 bays. Three zones and their windows
              is what the foreman actually needs off this: which block he is
              on, and whether it is due.
            */}
            {hover?.view === view.key && hoverZones.length > 0 && (
              <div
                data-testid="gs-zone-hint"
                style={{
                  position: 'fixed',
                  zIndex: 4,
                  right: 24,
                  bottom: overBottomBar(24),
                  pointerEvents: 'none',
                  background: '#FFFFFFF5',
                  border: `1px solid ${palette.borderCard}`,
                  borderRadius: 12,
                  padding: '10px 13px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  boxShadow: shadowCard,
                  maxWidth: 'calc(100vw - 48px)',
                }}
              >
                {hoverZones.map((z) => (
                  <div key={z.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span
                      aria-hidden
                      style={{ width: 12, height: 12, flex: 'none', borderRadius: '50%', background: planColors[z.id] }}
                    />
                    {/* One line, and the coat dropped when the zone's own
                        name already carries it (Feedback Rv3, item 3). */}
                    <span style={fieldType.body}>
                      {describeZone(
                        z.name,
                        stageNameOf(z.stageId),
                        formatPlanRange(z.startDate, z.finishDate),
                      )}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          !drawingError && (
            <EmptyState
              title="Sàn này chưa có bản vẽ"
              description="Quản trị viên cần tải bản vẽ lên trước khi ghi tiến độ."
            />
          )
        )}
      </SectionCard>
    )
  }

  // The drawing is the screen; everything under the header has to earn its
  // height on a tablet held at arm's length.
  return inShell(
    <>

      {/*
        Full-bleed and dark red, not an inset warning box. This banner means
        every number below it is a snapshot, and it has to survive being read
        at arm's length in sun -- which is exactly the condition that produces
        the dropped socket in the first place.
      */}
      {realtimeStatus === 'disconnected' && activeDeckId !== null && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: space.md,
            background: fieldError,
            color: '#fff',
            padding: `${space.lg}px ${space.xl}px`,
          }}
        >
          <span
            style={{ width: 10, height: 10, borderRadius: '50%', background: '#fff', flex: 'none' }}
          />
          <div style={{ minWidth: 0 }}>
            <div style={{ ...fieldType.bodyStrong, lineHeight: 1.3 }}>Mất kết nối, đang kết nối lại…</div>
            <div style={{ ...fieldType.caption, lineHeight: 1.3, opacity: 0.85, marginTop: 2 }}>
              Số liệu trên màn hình có thể chưa cập nhật. Ghi tiến độ vẫn được lưu khi có mạng trở lại.
            </div>
          </div>
        </div>
      )}

      <Layout.Content
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          display: 'grid',
          /*
            Two columns on a laptop, one on anything narrower. The drawing is
            the work; the rail is what the drawing is worth. On a tablet held
            portrait there is no width for both, and squeezing them side by side
            costs the drawing exactly the pixels the foreman taps through a
            glove -- so the rail goes underneath instead.
          */
          gridTemplateColumns: wide ? 'minmax(0,1fr) minmax(320px,372px)' : 'minmax(0,1fr)',
          gap: wide ? space.lg : space.md,
          alignItems: 'start',
          padding: phone ? space.md : space.lg,
        }}
      >
        {/*
          GS-07: the page's one filter bar, first and across both columns:
          Dự án · the work · Sàn, each applied as it changes (RV7-3); on a
          phone the work and Dự án move into a sheet (FLT-04).

          GS-03: the deck, chosen by name. Name AND percentage on every
          option: the foreman picks a deck to work on, and "which one is
          behind" is the question he picks by. The figures come from one batched read of the
          project (listProjectIndex), not from loading each deck in full.
          Search is on the name only. Choosing one is the whole deck change:
          every per-deck read, the realtime channel and the plan's coat follow
          activeDeckId.
        */}
        <div style={{ gridColumn: '1 / -1', minWidth: 0 }}>
          {/*
            On a phone one row (FLT-04): the Sàn picker, Bộ lọc -- the rest of
            the bar, in a sheet -- and the ⋯; wider, the bar wraps its controls
            at their own widths and the actions sit at the right end of the
            row it leaves.
          */}
          <div
            data-testid="gs-bar-row"
            style={{
              display: 'flex',
              flexWrap: phone ? 'nowrap' : 'wrap',
              alignItems: 'center',
              gap: space.md,
              minWidth: 0,
            }}
          >
            <div style={{ flex: '1 1 auto', minWidth: 0 }}>
              {phone ? (
                <FilterSheet
                  inline={deckSelect(true)}
                  count={workIsDefault ? 0 : 1}
                >
                  {sheetControls}
                </FilterSheet>
              ) : (
                <FilterBar>{barControls}</FilterBar>
              )}
            </div>
            {/*
              GS-09: the page's actions, at the right end of the bar and outside
              its search landmark: they act, they do not filter. Two words, not
              icons (RV8-1): "Report" for this deck's file and "Project Report"
              for every deck. On a phone both fold into one ⋯ menu that keeps
              the words.
            */}
            <div style={{ marginInlineStart: 'auto', display: 'flex', gap: space.sm, flex: 'none' }}>
              {phone ? (
                <Dropdown
                  trigger={['click']}
                  placement="bottomRight"
                  open={exportMenuOpen}
                  onOpenChange={setExportMenuOpen}
                  menu={{
                    items: [
                      {
                        key: 'deck',
                        icon: exporting ? <LoadingOutlined aria-hidden /> : <FileExcelOutlined aria-hidden />,
                        label: 'Report',
                        disabled: exporting || !deck,
                        onClick: () => { void exportDeck() },
                      },
                      {
                        key: 'project',
                        icon: exportingProject ? <LoadingOutlined aria-hidden /> : <FolderOpenOutlined aria-hidden />,
                        label: 'Project Report',
                        disabled: exportingProject,
                        onClick: () => { void exportProject() },
                      },
                    ],
                  }}
                >
                  {/*
                    Never a spinner itself (M-3): it stays openable while an
                    export runs, and the menu shows which one is running.
                  */}
                  <Button
                    aria-label="Thêm thao tác"
                    aria-haspopup="menu"
                    aria-expanded={exportMenuOpen}
                    icon={<EllipsisOutlined aria-hidden />}
                  />
                </Dropdown>
              ) : (
                <>
                  {/*
                    The word is the name: no tooltip to sit over the header
                    (C3). The aria-label keeps that name while the spinner,
                    which names itself "loading", shows.
                  */}
                  <Button aria-label="Report" loading={exporting} disabled={!deck} onClick={() => { void exportDeck() }}>
                    Report
                  </Button>
                  {/*
                    Every deck in one file (Feedback Rv4). Linh: the bosses were
                    asking for the admin build purely to download a report over
                    all the decks. RLS decides what lands in it, so a foreman
                    held to one work gets that work's decks and no others.
                  */}
                  <Button aria-label="Project Report" loading={exportingProject} onClick={() => { void exportProject() }}>
                    Project Report
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>

        {/*
          GS-08: notices about the deck are a row of their own across both
          columns, so the drawing card and the stats beside it start on one
          line.
        */}
        {(noWorks || stagesError || drawingError) && (
          <div style={{ gridColumn: '1 / -1', minWidth: 0, display: 'flex', flexDirection: 'column', gap: space.md }}>
            {noWorks && (
              <Alert
                type="info"
                showIcon
                message="Sàn này chưa được gán công việc nào"
                description="Nhờ quản trị viên gán sàn vào một công việc ở mục Công việc; tới lúc đó bản vẽ chỉ để xem."
              />
            )}

            {stagesError && (
              <Alert
                type="warning"
                showIcon
                message="Không tải được các bước của sàn"
                description="Tiến độ bên dưới chưa tính được. Thử lại sau khi có mạng."
              />
            )}

            {drawingError && (
              <Alert
                type="warning"
                showIcon
                message="Không tải được bản vẽ"
                description="Số liệu bên dưới vẫn đúng. Thử lại sau khi có mạng."
              />
            )}
          </div>
        )}

        {/*
          R8-SAN-9: the deck's drawings, picked by name, «Tất cả» stacking
          them. A row of its own across both columns (GS-08), so the drawing
          and the rail still start on one line.
        */}
        {multi && pick !== null && (
          <div style={{ gridColumn: '1 / -1', minWidth: 0 }}>
            <LayoutPicker layouts={layouts} value={pick} onChange={chooseLayout} touch={phone} />
          </div>
        )}

        {/* A manual work, or one no deck was given: what it is and how far, in place of a drawing (R9B-WORK). */}
        {decklessWork ? (
          <div data-testid="gs-work-empty" style={{ gridColumn: '1 / -1', minWidth: 0 }}>
            <SectionCard title={decklessWork.name}>
              {decklessWork.kind === 'manual' ? (
                <EmptyState
                  title={`Công việc «${decklessWork.name}» là loại Nhập tay, không có bản vẽ`}
                  description={`Tiến độ công việc: ${formatPercent(decklessWork.manualProgress)}`}
                />
              ) : (
                <EmptyState
                  title={`Công việc «${decklessWork.name}» chưa có sàn`}
                  description="Nhờ quản trị viên gán sàn vào công việc này ở mục Công việc."
                />
              )}
            </SectionCard>
          </div>
        ) : (
          <>
            <div style={multi ? { minWidth: 0, display: 'flex', flexDirection: 'column', gap: wide ? space.lg : space.md } : { minWidth: 0 }}>
              {(views.length > 0 ? views : [null]).map((view, index) => renderDrawingCard(view, index))}
            </div>

            {/*
              Stacked on a laptop, side by side on a tablet, stacked again on a
              phone -- the rail follows the width it is given rather than the
              breakpoint it was born in.
            */}
            <div
              data-testid="gs-chart-region"
              style={
                wide
                  ? { display: 'flex', flexDirection: 'column', gap: space.lg, minWidth: 0 }
                  : {
                    display: 'grid',
                    gridTemplateColumns: phone ? 'minmax(0,1fr)' : 'repeat(auto-fit,minmax(300px,1fr))',
                    gap: space.md,
                  }
              }
            >
              <DeckProgressCard
                status={progressStatus}
                progress={deckProgress?.progress ?? 0}
                totalAreaM2={deckTotal}
                quantityLabel={quantityLabel}
                unit={unit}
                perWork={deckSummary?.perWork.map((row) => ({
                  id: row.work.id, name: row.work.name, progress: row.progress,
                }))}
                footer={progressStatus === 'ready' && stats ? (
                  // R8-SAN-9: the drawing(s) on screen, then the deck, for the work on screen.
                  <LayoutStats
                    layouts={views.flatMap((v) => {
                      const row = v.layout ? stats.layouts.find((l) => l.layoutId === v.layout!.id) : undefined
                      return row && v.layout ? [{ id: row.layoutId, name: v.layout.name, total: row.total, done: row.done, pct: row.pct }] : []
                    })}
                    deck={stats.deck}
                    unit={unit}
                  />
                ) : undefined}
              />
              {progressStatus === 'ready' && rollups.filter((r) => r.cells.length > 0).map((r) => (
                <StageRollupCard
                  key={r.key}
                  title={r.title}
                  stages={r.stages}
                  stageProgress={r.stageProgress}
                  cells={r.cells}
                  totalAreaM2={r.total}
                  unit={unit}
                />
              ))}
              {/*
                Under the coat rollup, which is where Linh's arrow points (Feedback
                Rv5, item 7). Ungated, unlike the rollup above: RV5-17 wants the
                coats listed at 0,00 m² rather than the block disappearing, and a
                deck whose drawing has not been uploaded yet still has coats.
              */}
              <DeckTodayCard
                status={todayStatus}
                totalsStatus={todayTotalsStatus}
                todayKey={todayKey}
                rows={todayStages}
                totals={todayTotals}
                emptyText={stagesError ? 'Không tải được công đoạn.'
                  : noWorks ? 'Sàn này chưa được gán công việc nào.' : undefined}
              />
              {/*
                The plan's key, in the rail under Thông tin nhanh (RV7-8, Linh):
                fixed over the drawing's corner, it hid the bays beneath it. Beside
                the drawing on a laptop, under it on a narrower screen.
              */}
              {showPlan && legendZones.length > 0 && (
                <SectionCard title={`Kế hoạch · ${planStageObj?.name ?? ''}`}>
                  <div data-testid="gs-zone-legend" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                    {legendZones.map((z) => (
                      <div key={z.id} style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        <span
                          aria-hidden
                          style={{ width: 15, height: 15, flex: 'none', borderRadius: '50%', background: planColors[z.id] }}
                        />
                        <span style={{ ...fieldType.body, minWidth: 0, overflowWrap: 'anywhere' }}>{z.name}</span>
                        <span
                          style={{
                            marginLeft: 'auto',
                            ...fieldType.caption,
                            color: palette.textSecondary,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {formatPlanRange(z.startDate, z.finishDate)}
                        </span>
                      </div>
                    ))}
                  </div>
                </SectionCard>
              )}
            </div>
          </>
        )}
      </Layout.Content>

      <CellStageModal
        cell={selectedCell}
        // The tapped bay's own drawing's steps: another drawing's are refused by the server (0065).
        stages={stagesOfLayout(steps, selectedCell?.layoutId)}
        open={selectedCell !== null}
        onClose={() => setTapped(null)}
        onCommit={commitStage}
        authorNames={authorNames}
        workName={activeWork?.work.name}
        quantityLabel={quantityLabel}
        unit={unit}
        zones={zonesOfCell(selectedCell)}
        codeText={selectedCodeText}
        readOnly={readOnly}
        defaultEffortNames={lastNames}
        employees={employees}
      />

      {/*
        R8-SAN-5: the GS draws the layout's bays in T52's editor, in its GS
        mode (every bay typed by hand, none with progress deleted or
        reshaped). The deck is re-read on save; realtime brings the rest.
      */}
      <Modal
        open={drawLayout !== null}
        title={drawLayout ? `Vẽ ô · ${drawLayout.name}` : ''}
        width="96vw"
        style={{ top: 16 }}
        footer={null}
        destroyOnHidden
        // A stray tap beside the drawing must not even ask while something is unsaved.
        maskClosable={!drawDirty}
        onCancel={() => (drawDirty ? setLeavingDraw(true) : closeDraw())}
      >
        {drawLayout && deck && projectId && (
          <Suspense fallback={<Spin style={{ display: 'block', margin: '8vh auto' }} />}>
            <DeckEditor
              deck={editorDeckOf(deck, projectId, drawLayout, layouts, deckTotal, geometry.length)}
              layout={drawLayout}
              mode="gs"
              quantityLabel={quantityLabel}
              unit={unit}
              onSaved={() => {
                if (!activeDeckId) return
                void refetchDeck(activeDeckId)
                // The drawing's total and split too (not on realtime): the save was shared by the server's.
                rereadModel(activeDeckId, false)
              }}
              // The admin took the drawing back: read again, so the dialog says so.
              onRefused={() => rereadModel(activeDeckId, false)}
              onDirtyChange={setDrawDirty}
            />
          </Suspense>
        )}
      </Modal>
      <ConsequenceModal
        open={leavingDraw && drawLayout !== null}
        tone="warn"
        title="Bỏ thay đổi chưa lưu?"
        consequences={[`Các ô vừa sửa của bản vẽ «${drawLayout?.name ?? ''}» chưa được lưu`]}
        okText="Bỏ thay đổi"
        onOk={closeDraw}
        onCancel={() => setLeavingDraw(false)}
      />
    </>,
  )
}

/**
 * The deck as T52's editor reads it (`DeckRow`), for one layout: the editor
 * reads only `id` and the layout, the rest is the deck as this screen has it.
 */
function editorDeckOf(
  deck: GsDeck, projectId: string, layout: DeckLayout, layouts: DeckLayout[], total: number, cellCount: number,
): DeckRow {
  return {
    id: deck.id,
    projectId,
    seq: deck.seq,
    name: deck.name,
    code: deck.code,
    imagePath: layout.imagePath,
    imageW: layout.imageW,
    imageH: layout.imageH,
    drawingName: layout.drawingName,
    drawingPage: layout.drawingPage,
    totalAreaM2: total,
    areaSource: deck.areaSource,
    cellCount,
    layouts,
  }
}
