import type { DeckWork, GsWork } from '../lib/gsApi'

interface DeckDouble { id: string }

/**
 * A `loadGsProject` double's answer with the project's works filled in from the
 * `listDeckWorks` double of the same test, so a test about one deck states its
 * works once. An answer that names its works is left alone.
 *
 * `rowsOf` is the double's implementation, not the double, so its calls stay
 * the screen's own. A deck whose rows are pending or refused is in `fallback`:
 * the project read never waits for the deck's.
 */
export async function withWorks<P extends { decks?: DeckDouble[]; works?: GsWork[] }>(
  answer: P, rowsOf: ((deckId: string) => unknown) | undefined, fallback: DeckWork[],
): Promise<P & { works: GsWork[] }> {
  if (answer.works) return answer as P & { works: GsWork[] }
  const works = new Map<string, GsWork>()
  for (const deck of answer.decks ?? []) {
    let rows = fallback
    try {
      rows = await Promise.race([
        Promise.resolve(rowsOf?.(deck.id) as DeckWork[] | undefined).then((r) => r ?? fallback),
        new Promise<DeckWork[]>((resolve) => { queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => resolve(fallback)))) }),
      ])
    } catch {
      rows = fallback
    }
    for (const { work } of rows) {
      const known = works.get(work.id) ?? { ...work, deckIds: [] }
      works.set(work.id, { ...known, deckIds: [...known.deckIds, deck.id] })
    }
  }
  return { ...answer, works: [...works.values()].sort((a, b) => a.seq - b.seq) }
}
