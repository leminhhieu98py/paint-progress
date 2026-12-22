import { Alert, App, Button, Layout, Spin } from 'antd'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { settleFilters, useAppliedFilters } from '../../components/appliedFilters'
import { FilterBar } from '../../components/FilterBar'
import { FilterSheet } from '../../components/FilterSheet'
import { PageBody, PageHeader } from '../../components/PageHeader'
import { ProjectSelect } from '../../components/ProjectSelect'
import { effortDayKey } from '../../domain/effort'
import {
  actualByDay, layoutPlanScope, remainingAreaOn, type ActualStageDay, type DeckPlanScope,
} from '../../domain/kpi'
import { stagesOfLayout } from '../../domain/layoutStages'
import type { DeckEvent, WorkModel } from '../../domain/types'
import {
  clearStagePlanArea, listStagePlans, saveStagePlan, type StoredStagePlan,
} from '../../lib/kpiApi'
import { setDeckKpiColors } from '../../lib/decksApi'
import { listProjectEvents, loadProjectModel } from '../../lib/progressApi'
import { listProjectNames } from '../../lib/projectsApi'
import { FieldLayout } from '../gs/FieldLayout'
import { useFieldPhone } from '../gs/fieldSections'
import { useFieldProjectCode } from '../gs/useFieldProjectCode'
import { space } from '../../theme'
import { FieldProjectSelect } from '../gs/FieldProjectSelect'
import { carryFilters, clearCarried, peekCarried } from '../gs/fieldCarry'
import { APP_BASE_PATH } from '../../config'
import { DeckKpiColorTable, type DeckKpiColorRow, type DeckKpiColors } from './DeckKpiColorTable'
import { KpiDashboard, type KpiEntry } from './KpiDashboard'
import { KpiFilterControls } from './KpiFilterControls'
import {
  ALL, DEFAULT_KPI_FILTERS, kpiCoatOptions, kpiFilterCount, kpiSummary, resolveCoat, type KpiFilters, type PlannedCoat,
} from './kpiFilters'
import { StagePlanTable, type StagePlanRow, type StagePlanWindow } from './StagePlanTable'

/**
 * The route-level half of KPI Plan vs Actual (Feedback Rv5, item 9, rules
 * RV5-27, RV5-28 and RV5-29).
 *
 * Two variants over one body, exactly as `DashboardScreen` does it: the admin
 * picks a project the way the decks list does (`?project=`, first project when
 * absent) under the admin frame and gets the entry table under the chart; a
 * foreman or viewer arrives from their own project's GS screen with the id in
 * the path, under the field theme, and gets the chart alone. RV5-28 puts the
 * write with the admin; RV5-29 puts the read with all three.
 *
 * The assembly lives here rather than in `KpiDashboard`, which stays
 * presentational: one place turns the work model, the event log and the stored
 * windows into the two shapes its children take.
 */

/** One coat of the project, with the (work, deck) scope its figures come from. */
interface Coat {
  /** `stageId`, or `stageId|layoutId` on a deck of several drawings: one row per (coat, layout). */
  key: string
  stageId: string
  workId: string
  deckId: string
  /**
   * The drawing the plan row is of (R8-SAN-8): the layout on a deck of
   * several, the deck's only one otherwise (null when the deck was read
   * without its layouts; the database fills it in).
   */
  layoutId: string | null
  /** Set on a deck of several drawings only: the row is «sàn · bản vẽ · công đoạn». */
  layoutName: string | null
  workName: string
  deckName: string
  stageName: string
  /** The work's quantity and unit (RV6-35), carried to the table and the chart. */
  quantityLabel: string
  unit: string
  /** The coat's seq, which is what `remainingAreaOn` measures against. */
  seq: number
  scope: DeckPlanScope
  /** This coat's rows out of its scope's `actualByDay`. */
  actual: ActualStageDay[]
}

/**
 * Every coat of every bays work, each with the scope and the actual series it
 * needs. A manual work has no bays and no coats, so it has nothing to plan.
 *
 * `actualByDay` is called ONCE per (work, deck) and its rows handed out to that
 * deck's coats, rather than once per coat: it computes every coat of the scope
 * on each call, and calling it per coat would be quadratic in the coats of a
 * deck for no extra information.
 *
 * Events are matched to a deck by NAME. `DeckEvent` carries `deckName` and not
 * a deck id -- `cell_events` denormalises the name so a deleted deck's history
 * survives -- so a project-wide event list can only be grouped that way. It is
 * the same compromise `ProductivityDashboard` makes with its Sàn filter; deck
 * names are unique within a project in practice, and a renamed deck's older
 * events fall out of its own scope rather than into another's.
 */
function coatsOf(models: WorkModel[], events: DeckEvent[]): Coat[] {
  const coats: Coat[] = []
  for (const model of [...models].sort((a, b) => a.work.seq - b.work.seq)) {
    if (model.work.kind !== 'bays') continue
    for (const entry of model.decks) {
      const deckScope: DeckPlanScope = {
        workName: model.work.name,
        deck: entry.deck,
        stages: entry.stages,
        events: events.filter((ev) => ev.deckName === entry.deck.name),
      }
      // A deck of several drawings is planned per (coat, layout) (R8-SAN-8):
      // each layout its own scope over its own step list (0065), the deck
      // figure the sum of its rows. One
      // drawing: the deck itself, as in 4.1.0.
      const layouts = [...(entry.deck.layouts ?? [])].sort((a, b) => a.seq - b.seq)
      const parts = layouts.length > 1
        ? layouts.map((l) => ({ layoutId: l.id, layoutName: l.name, scope: layoutPlanScope(deckScope, l.id, stagesOfLayout(entry, l.id)) }))
        : [{ layoutId: layouts[0]?.id ?? null, layoutName: null, scope: deckScope }]
      for (const part of parts) {
        const actual = actualByDay(part.scope)
        for (const stage of [...part.scope.stages].sort((a, b) => a.seq - b.seq)) {
          coats.push({
            key: part.layoutName === null ? stage.id : `${stage.id}|${part.layoutId}`,
            stageId: stage.id,
            workId: model.work.id,
            deckId: entry.deck.id,
            layoutId: part.layoutId,
            layoutName: part.layoutName,
            workName: model.work.name,
            deckName: entry.deck.name,
            stageName: stage.name,
            quantityLabel: model.work.quantityLabel,
            unit: model.work.unit,
            seq: stage.seq,
            scope: part.scope,
            actual: actual.filter((r) => r.stageId === stage.id),
          })
        }
      }
    }
  }
  return coats
}

type Loaded =
  | {
      projectId: string
      models: WorkModel[]
      /** Every deck with its KPI colours (RV6-29): the chart's filter and the admin's colour table read the same list. */
      decks: DeckKpiColorRow[]
      events: DeckEvent[]
      plans: StoredStagePlan[]
    }
  | { projectId: string; error: string }

function useKpiData(projectId: string | null) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (projectId === null) return
    let cancelled = false
    Promise.all([loadProjectModel(projectId), listProjectEvents(projectId), listStagePlans(projectId)])
      .then(([model, events, plans]) => {
        if (cancelled) return
        setLoaded({
          projectId,
          models: model.models,
          decks: model.decks.map((d) => ({
            id: d.id, name: d.name, kpiPlanColor: d.kpiPlanColor, kpiActualColor: d.kpiActualColor,
          })),
          events,
          plans,
        })
      })
      .catch((e: Error) => {
        if (!cancelled) setLoaded({ projectId, error: e.message })
      })
    return () => {
      cancelled = true
    }
  }, [projectId, attempt])

  const current = loaded !== null && loaded.projectId === projectId ? loaded : null
  return { current, reload: () => setAttempt((n) => n + 1) }
}

/**
 * What the loaded project assembles into: the coats, their plans, and the
 * planned coats the chart and the filter bar's Công đoạn options read. Held by
 * the page rather than the body, because the bar lives in the page header
 * (FLT-01).
 */
function useKpiEntries(current: Loaded | null) {
  /**
   * Today, in Vietnam, as the one day key the whole app agrees on (RV5-20). It
   * decides which of `remainingAreaOn`'s two sources answers, so it is read
   * once per render of this body rather than per coat: a render that straddled
   * midnight would otherwise measure two coats against two different days.
   */
  const todayKey = effortDayKey(new Date().toISOString())

  const loadedData = current !== null && !('error' in current) ? current : null
  const coats = useMemo(
    () => (loadedData === null ? [] : coatsOf(loadedData.models, loadedData.events)),
    [loadedData],
  )
  /**
   * The stored window of each coat row, by the row's key: per (coat, layout)
   * on a deck of several drawings, per coat otherwise -- a deck of one drawing
   * has one window per coat, whatever layout id it carries.
   */
  const planByStage = useMemo(() => {
    const byKey = new Map<string, StoredStagePlan>()
    for (const p of loadedData?.plans ?? []) {
      byKey.set(`${p.stageId}|${p.layoutId}`, p)
      if (!byKey.has(p.stageId)) byKey.set(p.stageId, p)
    }
    return byKey
  }, [loadedData])
  const coatByStage = useMemo(() => new Map(coats.map((c) => [c.key, c])), [coats])

  /**
   * The chart's scope is the coats that HAVE a window. A coat the admin has not
   * planned has no planned area, so it would add nothing to the denominator
   * RV5-26 divides by while its actual m² inflated the numerator -- the actual
   * curve would then read above a plan that never included it. The entry table
   * is where an unplanned coat is visible.
   */
  const entries: KpiEntry[] = useMemo(
    () =>
      coats.flatMap((c) => {
        const plan = planByStage.get(c.key)
        if (plan === undefined) return []
        return [{
          deckId: c.deckId,
          deckName: c.deckName,
          unit: c.unit,
          plan,
          computedAreaM2: remainingAreaOn(c.scope, c.seq, plan.startDate, todayKey),
          actual: c.actual,
        }]
      }),
    [coats, planByStage, todayKey],
  )

  return { todayKey, coats, planByStage, coatByStage, entries }
}

type KpiData = ReturnType<typeof useKpiData>
type KpiModel = ReturnType<typeof useKpiEntries>

/** What the bar's Sàn and Công đoạn options are built from. */
interface FilterOptions {
  decks: { id: string; name: string }[]
  coats: PlannedCoat[]
}

const NO_OPTIONS: FilterOptions = { decks: [], coats: [] }

/** The bar's options for the loaded project: its decks, and the coats the chart can show. */
/**
 * The bar's options for the loaded project. Null while it loads, or after a
 * failed read: unknown, so nothing applied is reconciled against it.
 */
function filterOptions(current: Loaded | null, entries: KpiEntry[]): FilterOptions | null {
  if (current === null || 'error' in current) return null
  return {
    decks: current.decks,
    coats: entries.map((e) => ({ deckId: e.deckId, workName: e.plan.workName, stageName: e.plan.stageName })),
  }
}

/**
 * What is applied as the options have it: a Sàn the project does not have is
 * Tất cả sàn again, and a Công đoạn the Sàn does not have is Tất cả công đoạn.
 */
function settle(applied: KpiFilters, options: FilterOptions): KpiFilters {
  const deckId = options.decks.some((d) => d.id === applied.deckId) ? applied.deckId : ALL
  return { ...applied, deckId, coat: resolveCoat(applied.coat, kpiCoatOptions(options.coats, deckId)) }
}

function Body({
  projectId,
  variant,
  data: { current, reload },
  model: { todayKey, coats, planByStage, coatByStage, entries },
  filters,
}: {
  projectId: string | null
  variant: 'admin' | 'gs'
  data: KpiData
  model: KpiModel
  filters: KpiFilters
}) {
  const { message } = App.useApp()
  const [saving, setSaving] = useState(false)

  const tableRows: StagePlanRow[] = useMemo(
    () =>
      coats.map((c) => ({
        rowKey: c.key,
        stageId: c.stageId,
        workId: c.workId,
        deckId: c.deckId,
        layoutId: c.layoutId,
        ...(c.layoutName === null ? {} : { layoutName: c.layoutName }),
        workName: c.workName,
        deckName: c.deckName,
        stageName: c.stageName,
        quantityLabel: c.quantityLabel,
        unit: c.unit,
        plan: planByStage.get(c.key) ?? null,
      })),
    [coats, planByStage],
  )

  /**
   * RV5-23's default, recomputed for whichever start date the admin currently
   * has in the picker -- the figure is the deck's state AS OF that day, so it
   * moves with the date rather than being fixed when the row was drawn.
   */
  const computedAreaFor = useCallback(
    (row: StagePlanRow, startDate: string | null) => {
      const coat = coatByStage.get(row.rowKey ?? row.stageId)
      if (coat === undefined || startDate === null) return 0
      return remainingAreaOn(coat.scope, coat.seq, startDate, todayKey)
    },
    [coatByStage, todayKey],
  )

  const onSave = useCallback(
    async (row: StagePlanRow, window: StagePlanWindow) => {
      setSaving(true)
      try {
        await saveStagePlan({
          stageId: row.stageId,
          workId: row.workId,
          deckId: row.deckId,
          layoutId: row.layoutId ?? null,
          startDate: window.startDate,
          endDate: window.endDate,
          plannedAreaM2: window.plannedAreaM2,
        })
        message.success(row.layoutName
          ? `Đã lưu kế hoạch ${row.deckName} · ${row.layoutName} · ${row.stageName}`
          : `Đã lưu kế hoạch ${row.stageName} · ${row.deckName}`)
        reload()
      } catch (e) {
        message.error((e as Error).message)
      } finally {
        setSaving(false)
      }
    },
    [message, reload],
  )

  const onClearArea = useCallback(
    async (stageId: string, row: StagePlanRow) => {
      setSaving(true)
      try {
        await clearStagePlanArea(stageId, row.layoutId ?? null)
        message.success('Đã trả diện tích kế hoạch về số hệ thống tự tính')
        reload()
      } catch (e) {
        message.error((e as Error).message)
      } finally {
        setSaving(false)
      }
    },
    [message, reload],
  )

  /**
   * RV6-28: written on change, no save step, then reloaded so the chart below
   * paints the colour the admin just chose from the row that was actually
   * stored -- the same read-back the plan writes above do.
   */
  const onColors = useCallback(
    async (deckId: string, colors: DeckKpiColors) => {
      setSaving(true)
      try {
        await setDeckKpiColors(deckId, colors)
        reload()
      } catch (e) {
        message.error((e as Error).message)
      } finally {
        setSaving(false)
      }
    },
    [message, reload],
  )

  if (projectId === null) {
    return <Alert type="info" message="Chọn một dự án để xem KPI" />
  }
  if (current === null) {
    return <Spin style={{ display: 'block', margin: '15vh auto' }} />
  }
  if ('error' in current) {
    return (
      <Alert
        type="error"
        showIcon
        message="Không tải được số liệu KPI"
        description={current.error}
        action={<Button onClick={reload}>Thử lại</Button>}
      />
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/*
        The chart first (UX-01): it is the reason for the screen, and the plan
        table under it runs to 20+ rows -- above the chart it pushed the answer
        below the fold on every visit.
      */}
      <KpiDashboard
        entries={entries}
        decks={current.decks}
        todayKey={todayKey}
        filters={filters}
        emptyDescription={variant === 'admin' ? 'Admin nhập kế hoạch ở bảng Kế hoạch KPI theo công đoạn.' : undefined}
      />
      {/* The write is the admin's alone (RV5-28): the field gets the chart. */}
      {variant === 'admin' && (
        <StagePlanTable
          rows={tableRows}
          computedAreaFor={computedAreaFor}
          onSave={onSave}
          onClearArea={onClearArea}
          saving={saving}
          // The rows are the project's, whatever the chart shows: only another
          // project starts its page and its unsaved edits over (M10).
          scopeKey={projectId}
        />
      )}
      {/* RV6-28: the chart's colours per deck, admin-only like the plan table. */}
      {variant === 'admin' && (
        <DeckKpiColorTable decks={current.decks} onChange={onColors} saving={saving} />
      )}
    </div>
  )
}

function AdminKpi() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [projects, setProjects] = useState<Array<{ id: string; name: string; code: string }>>([])
  const [chosen, setChosen] = useState<string | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const scope = useAppliedFilters(DEFAULT_KPI_FILTERS)

  // Ngưng projects are left out but for the linked one (R-INACTIVE), so the
  // first project below is always an active one. Read once, on mount.
  useEffect(() => {
    listProjectNames({ activeOnly: true, includeId: searchParams.get('project') ?? undefined })
      .then(setProjects)
      .catch((e: Error) => setListError(e.message))
    // Re-running when a choice rewrites ?project= would refetch for nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // `?project=` wins when it names a project that exists, as on the decks list
  // and on the Năng suất screen; otherwise the first project. Derived, not
  // copied into state, so a refreshed list cannot clobber a choice.
  const requested = searchParams.get('project')
  const projectId = chosen
    ?? (projects.some((p) => p.id === requested) ? requested : null)
    ?? projects[0]?.id
    ?? null
  const data = useKpiData(projectId)
  const model = useKpiEntries(data.current)

  // Every control applies as it changes (RV7-3). Another project reads its
  // data at once; once its options arrive, what it lacks is settled away.
  const options = filterOptions(data.current, model.entries)
  const filters = settleFilters(scope, options, settle)
  const shown = options ?? NO_OPTIONS

  const chooseProject = (id: string) => {
    setChosen(id)
    setSearchParams({ project: id }, { replace: true })
  }

  return (
    <>
      <PageHeader
        title="KPI"
        filters={(
          // One bar, the project first (FLT-01); each control applies on change (RV7-3).
          <FilterBar>
            <ProjectSelect projects={projects} value={projectId} onChange={chooseProject} />
            <KpiFilterControls
              decks={shown.decks}
              coats={kpiCoatOptions(shown.coats, filters.deckId)}
              value={filters}
              onChange={scope.apply}
            />
          </FilterBar>
        )}
      />
      <PageBody>
        {listError && <Alert type="error" showIcon message="Không tải được danh sách dự án" description={listError} />}
        <Body projectId={projectId} variant="admin" data={data} model={model} filters={filters} />
      </PageBody>
    </>
  )
}

const CARRY_PAGE = 'kpi'

function FieldKpi({ projectId }: { projectId: string | null }) {
  const navigate = useNavigate()
  // Opened by a project switch on another project's page: start on what it applied (I-1).
  const [carried] = useState(() => peekCarried<KpiFilters>(CARRY_PAGE, projectId))
  useEffect(() => clearCarried(CARRY_PAGE, projectId), [projectId])
  const scope = useAppliedFilters(carried ?? DEFAULT_KPI_FILTERS)
  const data = useKpiData(projectId)
  const model = useKpiEntries(data.current)

  // As on the admin page: each control applies on change (RV7-3), settled
  // against the route project's options once they arrive.
  const options = filterOptions(data.current, model.entries)
  const filters = settleFilters(scope, options, settle)
  const shown = options ?? NO_OPTIONS
  const phone = useFieldPhone()
  const projectCode = useFieldProjectCode(projectId)
  const coats = kpiCoatOptions(shown.coats, filters.deckId)

  /** Another project: its page, at once, on what is applied here; it settles them against its own options. */
  const chooseProject = (id: string) => {
    carryFilters(CARRY_PAGE, id, filters)
    navigate(`${APP_BASE_PATH}/gs/${id}/kpi`)
  }

  /** The bar's controls, full width in the phone's sheet (FLT-04). */
  const controls = (block: boolean) => (
    <>
      {projectId && (
        <FieldProjectSelect projectId={projectId} width={block ? '100%' : undefined} onChange={chooseProject} />
      )}
      <KpiFilterControls decks={shown.decks} coats={coats} block={block} value={filters} onChange={scope.apply} />
    </>
  )

  return (
    // GS-06: the field header is the way between the pages; no back button (GS-02).
    <FieldLayout projectId={projectId}>
      <Layout.Content style={{ padding: space.lg, display: 'flex', flexDirection: 'column', gap: space.lg }}>
        {/*
          The field's bar, first under the header, the project first (GS-07),
          each control applied as it changes (RV7-3, I-1). On a phone, one row
          -- what is applied, and Bộ lọc -- and the controls in a sheet (FLT-04).
        */}
        {phone ? (
          <FilterSheet summary={kpiSummary(projectCode, filters, shown.decks, coats)} count={kpiFilterCount(filters, coats)}>
            {controls(true)}
          </FilterSheet>
        ) : (
          <FilterBar>{controls(false)}</FilterBar>
        )}
        <Body projectId={projectId} variant="gs" data={data} model={model} filters={filters} />
      </Layout.Content>
    </FieldLayout>
  )
}

export function KpiScreen({ variant }: { variant: 'admin' | 'gs' }) {
  // Keyed by the path's project, as DashboardScreen is: picking another
  // project changes it on this page, and the fresh mount opens on what that
  // pick carried (I-1), never on the last project's state.
  const { projectId } = useParams()
  return variant === 'admin'
    ? <AdminKpi />
    : <FieldKpi key={projectId} projectId={projectId ?? null} />
}
