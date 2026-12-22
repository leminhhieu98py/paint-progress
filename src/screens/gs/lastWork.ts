import type { Work } from '../../domain/types'
import { rememberDeck, rememberedDeckId } from './lastDeck'

/**
 * Which work and deck the Sàn screen opens on (R9B-WORK), and the work last
 * chosen in each project, for this browser tab. sessionStorage and every
 * access wrapped, as in `lastDeck`.
 */

/** The choice after the works: the decks that are in none («Chưa thuộc công việc»). */
export const NO_WORK = '__none__'

export type PickedWork = Pick<Work, 'id' | 'kind' | 'counts' | 'weight'>
/** A work with the decks it holds, as the choice below needs it. */
export type WorkOfDecks = PickedWork & { deckIds: readonly string[] }

/** What is open. `workId` null: nothing to choose from; `deckId` null: the work has no deck. */
export interface OpenDeck {
  workId: string | null
  deckId: string | null
}

export const lastWorkKey = (projectId: string) => `pp:lastWork:${projectId}`

/** Remembers `workId` (or `NO_WORK`) as the last one chosen in `projectId`; a refusal is ignored. */
export function rememberWork(projectId: string, workId: string): void {
  try {
    sessionStorage.setItem(lastWorkKey(projectId), workId)
  } catch {
    // Nothing to remember with; the next visit opens the default work.
  }
}

/** The last work chosen while it is still offered: one of `works`, or `NO_WORK` while decks are in none. */
function rememberedWorkId<D extends { id: string }>(
  projectId: string, works: readonly WorkOfDecks[], decks: readonly D[],
): string | null {
  let remembered: string | null = null
  try {
    remembered = sessionStorage.getItem(lastWorkKey(projectId))
  } catch {
    remembered = null
  }
  if (remembered === NO_WORK) return decksOfWork(NO_WORK, works, decks).length > 0 ? NO_WORK : null
  return works.find((w) => w.id === remembered)?.id ?? null
}

/** The first bays work that weighs in the project, else the first bays work, else the first. `works` in seq order. */
export function defaultWorkId(works: readonly PickedWork[]): string | null {
  const bays = works.filter((w) => w.kind === 'bays')
  return (bays.find((w) => w.counts && w.weight > 0) ?? bays[0] ?? works[0])?.id ?? null
}

/** The decks of one work, or those in none, in the order of `decks`. */
export function decksOfWork<D extends { id: string }>(
  workId: string | null, works: readonly WorkOfDecks[], decks: readonly D[],
): D[] {
  if (workId === null) return []
  if (workId === NO_WORK) {
    const taken = new Set(works.flatMap((w) => w.deckIds))
    return decks.filter((d) => !taken.has(d.id))
  }
  const own = new Set(works.find((w) => w.id === workId)?.deckIds ?? [])
  return decks.filter((d) => own.has(d.id))
}

/** The work a deck is shown under when it is the deck that was named: the default among its own. */
const workOfDeck = (deckId: string, works: readonly WorkOfDecks[]) =>
  defaultWorkId(works.filter((w) => w.deckIds.includes(deckId))) ?? NO_WORK

/** The two memories a deck leaves: the project's last deck, and the last one of the work it was open in. */
export function rememberOpen(projectId: string, { workId, deckId }: OpenDeck): void {
  if (workId !== null) rememberWork(projectId, workId)
  if (deckId === null) return
  rememberDeck(projectId, deckId)
  if (workId !== null) rememberDeck(`${projectId}:${workId}`, deckId)
}

/** `workId` with a deck of it: `keepDeckId` while it is one, else the last opened there, else the first. */
export function openWork(
  projectId: string, workId: string, works: readonly WorkOfDecks[], decks: readonly { id: string }[],
  keepDeckId: string | null = null,
): OpenDeck {
  const own = decksOfWork(workId, works, decks)
  return {
    workId,
    deckId: own.find((d) => d.id === keepDeckId)?.id
      ?? rememberedDeckId(`${projectId}:${workId}`, own) ?? rememberedDeckId(projectId, own) ?? own[0]?.id ?? null,
  }
}

/**
 * What a visit opens on. The last deck decides where it disagrees with the
 * last work: whatever named that deck wants it on screen, not hidden behind a
 * work it is not in. A last work with no deck of its own disagrees with
 * nothing: choosing it left the last deck as it was.
 */
export function openingOf(
  projectId: string, works: readonly WorkOfDecks[], decks: readonly { id: string }[],
): OpenDeck {
  const deckId = rememberedDeckId(projectId, decks)
  const remembered = rememberedWorkId(projectId, works, decks)
  if (remembered !== null) {
    const own = decksOfWork(remembered, works, decks)
    if (deckId === null || own.length === 0 || own.some((d) => d.id === deckId)) {
      return openWork(projectId, remembered, works, decks, deckId)
    }
  }
  if (deckId !== null) return { workId: workOfDeck(deckId, works), deckId }
  const workId = defaultWorkId(works) ?? (decks.length > 0 ? NO_WORK : null)
  return workId === null ? { workId: null, deckId: null } : openWork(projectId, workId, works, decks)
}

/**
 * What stays open when the project is read again: the deck, under the same
 * work or else one it is in now; without it a deck of the same work; without
 * the work, a fresh opening. The same object when nothing moved.
 */
export function settleOpen(
  open: OpenDeck, projectId: string, works: readonly WorkOfDecks[], decks: readonly { id: string }[],
): OpenDeck {
  const own = decksOfWork(open.workId, works, decks)
  if (open.deckId !== null && decks.some((d) => d.id === open.deckId)) {
    return own.some((d) => d.id === open.deckId) ? open : { workId: workOfDeck(open.deckId, works), deckId: open.deckId }
  }
  const offered = open.workId === NO_WORK ? own.length > 0 : works.some((w) => w.id === open.workId)
  if (!offered || open.workId === null) return openingOf(projectId, works, decks)
  if (open.deckId === null && own.length === 0) return open
  return openWork(projectId, open.workId, works, decks)
}
