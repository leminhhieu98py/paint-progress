/**
 * The layout last chosen on each deck, for this browser tab (R8-SAN-9, like
 * `lastDeck`). sessionStorage: a new tab opens a deck on its first layout.
 * Every read and write is wrapped, because a browser that refuses storage
 * must still open a drawing.
 */

/** The picker's value for every layout of the deck at once («Tất cả»). */
export const ALL_LAYOUTS = '__all__'

export const lastLayoutKey = (deckId: string) => `pp:lastLayout:${deckId}`

/** Remembers `pick` (a layout id or `ALL_LAYOUTS`) as the last one on `deckId`; a refusal is ignored. */
export function rememberLayout(deckId: string, pick: string): void {
  try {
    sessionStorage.setItem(lastLayoutKey(deckId), pick)
  } catch {
    // Nothing to remember with; the next visit opens the first layout.
  }
}

/**
 * What to open `deckId` on: the remembered pick while it is still one of
 * `layouts` (or «Tất cả»), else the first layout, else none.
 */
export function openingLayout(deckId: string, layouts: readonly { id: string }[]): string | null {
  if (layouts.length === 0) return null
  let remembered: string | null = null
  try {
    remembered = sessionStorage.getItem(lastLayoutKey(deckId))
  } catch {
    remembered = null
  }
  if (remembered === ALL_LAYOUTS) return ALL_LAYOUTS
  return layouts.find((l) => l.id === remembered)?.id ?? layouts[0].id
}
