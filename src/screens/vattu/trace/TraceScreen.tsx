import { Alert, Input, Skeleton } from 'antd'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { StatusPill } from '../../../components/StatusPill'
import { useDebouncedValue } from '../../../components/useDebouncedValue'
import { vtToday } from '../../../domain/vattu/dates'
import { useFieldPhone } from '../../gs/fieldSections'
import { ExportButton } from '../components/ExportButton'
import { VtPage } from '../components/VtPage'
import { useVtMasters } from '../vtMasters'
import { MaterialTraceView } from './MaterialTraceView'
import { AssetTraceView, BatchTraceView, ProjectTraceView } from './OtherTraceViews'
import { exportTrace } from './traceExport'
import {
  assetTrace, batchTrace, buildTraceIndex, materialTrace, projectTrace, type TraceIndex, type TraceView,
} from './traceModel'
import {
  HIT_KIND_LABEL, hitHref, pickHit, resolveTraceParams, searchTrace, traceTargets, type TraceHit, type TraceTarget,
} from './traceSearch'
import { text } from './traceColumns'
import { TraceLink, TraceTable } from './TraceTable'
import { useTraceData } from './useTraceData'

const COUNT = new Intl.NumberFormat('vi-VN')
const SEARCH_LABEL = 'Tìm truy xuất'

/**
 * Truy xuất (VT-TRC) -- "the most important function": one search box
 * (TRC-5: code, name, batch no, Mã quản lý, project, phiếu and YCXK number)
 * and the trace the address names -- by code (TRC-1, the seven blocks of
 * request §10), project (TRC-2), batch (TRC-3) or asset (TRC-4). The
 * address is the state (`?q=`, `?code=`, `?project=`, `?batch=`, `?asset=`,
 * contract §5.1), so every link elsewhere in the app opens a trace and a
 * trace can be shared. Read-only for every role: nothing here writes.
 */
export function TraceScreen() {
  const phone = useFieldPhone()
  const masters = useVtMasters()
  const { data, error } = useTraceData()
  const today = vtToday()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()

  // The box shows what is typed at once; the address follows it, debounced
  // (FLT-08). An address changed by a link (a trace, a hit) resets the box.
  // `fromTyping`: the query in the address was typed here, not brought by a
  // link -- an exact phiếu or YCXK number then waits for Enter (M-2).
  const urlQ = params.get('q') ?? ''
  const [typed, setTyped] = useState(urlQ)
  const [fromTyping, setFromTyping] = useState(false)
  const settled = useDebouncedValue(typed)
  const [seenQ, setSeenQ] = useState(urlQ)
  if (urlQ !== seenQ) {
    setSeenQ(urlQ)
    if (urlQ !== settled) {
      setTyped(urlQ)
      setFromTyping(false)
    }
  }
  // `setParams` changes with every address: held aside, so only a settled
  // query writes -- never the old one again after a link moved on.
  const setParamsRef = useRef(setParams)
  useEffect(() => {
    setParamsRef.current = setParams
  })
  useEffect(() => {
    setParamsRef.current((prev) => {
      if ((prev.get('q') ?? '') === settled) return prev
      return settled.trim() === '' ? new URLSearchParams() : new URLSearchParams({ q: settled })
    }, { replace: true })
  }, [settled])

  const m = masters.data
  const index = useMemo(() => (m === null || data === null ? null : buildTraceIndex(data, m, today)), [m, data, today])
  const targets = useMemo(() => (index === null ? [] : traceTargets(index.data, index.masters)), [index])
  const resolved = useMemo(() => (index === null ? null : resolveTraceParams(params, targets)), [index, params, targets])
  const targetKind = resolved !== null && 'target' in resolved ? resolved.target.kind : null
  const targetId = resolved !== null && 'target' in resolved ? resolved.target.id : null
  const view = useMemo(
    () => (index === null || targetKind === null || targetId === null ? null : traceView(index, { kind: targetKind, id: targetId })),
    [index, targetKind, targetId],
  )
  const loadError = error ?? masters.error?.message ?? null

  const search = (
    <Input
      aria-label={SEARCH_LABEL}
      placeholder="Mã, tên, lô, Mã quản lý, dự án, số phiếu, YCXK"
      allowClear
      style={{ width: phone ? '100%' : 420 }}
      value={typed}
      onChange={(e) => {
        setTyped(e.target.value)
        setFromTyping(true)
      }}
      onPressEnter={() => {
        const pick = pickHit(searchTrace(targets, typed), typed)
        if (pick !== null) navigate(hitHref(pick))
      }}
    />
  )

  let body
  if (loadError !== null) body = <Alert type="error" showIcon message={loadError} />
  else if (index === null) body = <Skeleton active />
  else if (resolved === null) body = <EmptyState title="Nhập mã vật tư, lô, Mã quản lý, dự án hoặc số phiếu" />
  // A link's exact phiếu or YCXK number opens Đề xuất mua (a new history entry, so Back returns here);
  // typed, its hit is listed first and Enter opens it.
  else if ('redirect' in resolved) body = fromTyping ? <Hits hits={searchTrace(targets, urlQ)} /> : <Navigate to={resolved.redirect} />
  else if ('missing' in resolved) body = <EmptyState title={resolved.missing} />
  else if ('hits' in resolved) body = <Hits hits={resolved.hits} />
  else if (view !== null) body = <TraceOf key={`${view.kind}|${targetId ?? ''}`} view={view} />

  return (
    <VtPage
      title="Truy xuất"
      filters={phone ? undefined : search}
      actions={view === null ? undefined : <ExportButton section="TruyXuat" build={() => exportTrace(view)} />}
    >
      {phone && search}
      {body}
    </VtPage>
  )
}

function traceView(index: TraceIndex, target: TraceTarget): TraceView {
  switch (target.kind) {
    case 'material': return { kind: 'material', t: materialTrace(index, target.id) }
    case 'project': return { kind: 'project', t: projectTrace(index, target.id) }
    case 'batch': return { kind: 'batch', t: batchTrace(index, target.id) }
    default: return { kind: 'asset', t: assetTrace(index, target.id) }
  }
}

/** The trace the address names; keyed by it, so a new trace opens with its blocks unfolded and on page 1. */
function TraceOf({ view }: { view: TraceView }) {
  switch (view.kind) {
    case 'material': return <MaterialTraceView t={view.t} />
    case 'project': return <ProjectTraceView t={view.t} />
    case 'batch': return <BatchTraceView t={view.t} />
    default: return <AssetTraceView t={view.t} />
  }
}

/** What a query found, each a link to its trace (or to Đề xuất mua for a phiếu or YCXK number). */
function Hits({ hits }: { hits: TraceHit[] }) {
  if (hits.length === 0) return <EmptyState title="Không có kết quả" />
  return (
    <SectionCard title="Kết quả" facts={[{ value: COUNT.format(hits.length), label: 'kết quả' }]} bodyPadding={0}>
      <TraceTable
        rows={hits}
        scope={hits.map((h) => h.key).join('|')}
        empty="Không có kết quả"
        columns={[
          { title: 'Mã / Số', key: 'code', render: (_, h) => <TraceLink to={hitHref(h)}>{h.code}</TraceLink> },
          { title: 'Loại', key: 'kind', align: 'center', render: (_, h) => <StatusPill tone="slate">{HIT_KIND_LABEL[h.kind]}</StatusPill> },
          { title: 'Thông tin', key: 'label', render: (_, h) => text(h.label || null) },
        ]}
      />
    </SectionCard>
  )
}
