import { useEffect } from 'react'

/**
 * What each key of a mesh editor does. `onUndo`/`onRedo` say whether they
 * stepped; the selection is cleared (`onClear`) only when one did, because it
 * named bays that may not exist in the set being restored.
 */
export interface MeshShortcutHandlers {
  onSave: () => void
  onClear: () => void
  onSelectAll: () => void
  onUndo: () => boolean
  onRedo: () => boolean
  onMerge: () => void
  onToggleDraw: () => void
  /** «Vẽ tự do»; its own keys while a shape is being drawn are the canvas's (`usePointTool`). */
  onToggleFreeDraw: () => void
  onDelete: () => void
  /**
   * A save or merge round trip is in flight. M is ignored meanwhile: merging
   * awaits two round trips before it can open its dialog, and a second M in that
   * gap starts a second pass over the same selection -- whichever proposal is
   * written second is the one the admin confirmed, and it need not be the one
   * they read.
   */
  busy?: boolean
}

/**
 * The window's keys, while the editor has been handed them (`enabled`).
 *
 * Moved out of DeckEditor so the Gói thầu zone editor answers the same keys
 * the same way. Re-bound on every render rather than held in refs: the
 * handlers read the cell set and the selection, and a listener registered once
 * would act on whichever ones its closure captured. Binding is cheap; acting on
 * a stale selection is a wrong delete.
 */
export function useMeshShortcuts(enabled: boolean, h: MeshShortcutHandlers): void {
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      const key = e.key.toLowerCase()

      // Save is this screen's wherever the keyboard is. The admin had the
      // deck-area field focused -- the one field on this screen -- and the
      // browser's own save dialog opened over the deck, because the field guard
      // below was handing Cmd+S back. Nobody editing a deck wants the HTML of
      // it saved.
      if (mod && key === 's') {
        h.onSave()
        e.preventDefault()
        return
      }

      // Everything else yields to a field that has the keyboard: Cmd+A in the
      // deck-area box means "select this number", and that number is the
      // denominator of every percentage the project reports.
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return
      }
      if (key === 'escape') {
        h.onClear()
      } else if (mod && key === 'a') {
        h.onSelectAll()
      } else if (mod && key === 'z') {
        if (e.shiftKey ? h.onRedo() : h.onUndo()) h.onClear()
      } else if (!mod && key === 'm') {
        if (h.busy) return
        // The one edit that has to go through the review gate before it can be
        // undone locally: a merge can be refused (a selection that is not a
        // rectangle), and the refusal has to reach the admin as words.
        h.onMerge()
      } else if (!mod && key === 'i') {
        // The mode the admin spends longest in, and the one they leave and
        // come back to most: draw a missing bay, look, draw another.
        h.onToggleDraw()
      } else if (!mod && key === 'p') {
        h.onToggleFreeDraw()
      } else if (key === 'delete' || key === 'backspace') {
        h.onDelete()
      } else {
        return
      }
      // Only for the keys actually taken: Cmd+S would open the browser's save
      // dialog over the deck, and Backspace outside a field is Back.
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
}
