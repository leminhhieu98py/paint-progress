import { useEffect, useSyncExternalStore } from 'react'
import type {
  Location, Material, Person, Settings, UsageLocation, VtProject, Warehouse,
} from '../../domain/vattu/types'
import {
  getSettings, listLocations, listMaterials, listPeople, listUsageLocations, listVtProjects, listWarehouses,
} from '../../lib/vattuApi'
import { onSessionEnd } from '../../lib/sessionCache'

/**
 * The lists nearly every Vật tư screen picks from -- settings, materials,
 * projects, warehouses and their locations, usage locations, people --
 * read once per session and shared (the pattern of `fieldProjects.ts`). A
 * screen that writes one of them calls `reload()`; nothing else re-reads.
 * Forgotten when the session ends, so one account's lists never reach the next.
 */
export interface VtMasters {
  settings: Settings
  materials: Material[]
  projects: VtProject[]
  warehouses: Warehouse[]
  locations: Location[]
  usageLocations: UsageLocation[]
  people: Person[]
}

interface State {
  data: VtMasters | null
  loading: boolean
  error: Error | null
}

let state: State = { data: null, loading: false, error: null }
let inFlight: Promise<void> | null = null
/** Only the last read lands: a slower earlier one is dropped. */
let latest = 0
/** Bumped at the end of a session, so a read still in flight then is dropped. */
let generation = 0
const listeners = new Set<() => void>()

function set(next: State): void {
  state = next
  for (const listener of listeners) listener()
}

onSessionEnd(() => {
  generation += 1
  inFlight = null
  set({ data: null, loading: false, error: null })
})

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Reads every list afresh; a failure is kept in `error` (the lists read before stay). */
function read(): Promise<void> {
  const mine = ++latest
  const session = generation
  const current = () => mine === latest && session === generation
  set({ ...state, loading: true })
  const request = Promise.all([
    getSettings(), listMaterials(), listVtProjects(), listWarehouses(), listLocations(), listUsageLocations(),
    listPeople(),
  ]).then(
    ([settings, materials, projects, warehouses, locations, usageLocations, people]) => {
      if (current()) {
        set({ data: { settings, materials, projects, warehouses, locations, usageLocations, people }, loading: false, error: null })
      }
    },
    (e: unknown) => {
      if (current()) set({ data: state.data, loading: false, error: e instanceof Error ? e : new Error(String(e)) })
    },
  ).finally(() => {
    if (inFlight === request) inFlight = null
  })
  inFlight = request
  return request
}

export function useVtMasters(): {
  data: VtMasters | null
  loading: boolean
  error: Error | null
  reload: () => Promise<void>
} {
  const current = useSyncExternalStore(subscribe, () => state, () => state)
  useEffect(() => {
    // The first screen of the session reads; a failed read is not kept, the next mount tries again.
    if (state.data === null && inFlight === null) void read()
  }, [])
  return {
    data: current.data,
    // Not read yet counts as loading: the first paint shows a spinner, not "nothing here".
    loading: current.loading || (current.data === null && current.error === null),
    error: current.error,
    reload: read,
  }
}
