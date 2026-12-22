import { useState } from 'react'

/** What a press on the drawing adds: a dragged rectangle, or a shape point by point («Vẽ tự do»). */
export type DrawToolName = 'rect' | 'shape'

export interface DrawTool {
  tool: DrawToolName | null
  /** Takes a tool up, the other one down; the one in hand is put away. */
  toggle: (tool: DrawToolName) => void
  putAway: () => void
  /** «Hút cạnh»: what is drawn snaps to the cells already there. */
  snapEdges: boolean
  toggleSnap: () => void
}

/**
 * «Hút cạnh» as last left in this browser tab, in either editor. On until
 * turned off. Every read and write is wrapped: a browser that refuses storage
 * must still open the editor.
 */
const SNAP_KEY = 'pp:snapEdges'

const rememberedSnap = (): boolean => {
  try {
    return sessionStorage.getItem(SNAP_KEY) !== 'off'
  } catch {
    return true
  }
}

/** The drawing tools of a mesh editor. The tool is a mode, ended by the admin; only «Hút cạnh» is remembered. */
export function useDrawTool(): DrawTool {
  const [tool, setTool] = useState<DrawToolName | null>(null)
  const [snapEdges, setSnapEdges] = useState(rememberedSnap)
  return {
    tool,
    toggle: (next) => setTool((now) => (now === next ? null : next)),
    putAway: () => setTool(null),
    snapEdges,
    toggleSnap: () => {
      setSnapEdges(!snapEdges)
      try {
        sessionStorage.setItem(SNAP_KEY, snapEdges ? 'off' : 'on')
      } catch {
        // Nothing to remember with; the next visit snaps.
      }
    },
  }
}
