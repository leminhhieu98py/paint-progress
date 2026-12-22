import { IconAction } from '../../components/IconAction'
import type { DrawTool } from './useDrawTool'

/** The drawing tools of a mesh editor (R9B-SHAPE): rectangle, «Vẽ tự do», and «Hút cạnh» for both. */
export function DrawTools({ draw, noun = 'ô', disabled }: { draw: DrawTool; noun?: string; disabled: boolean }) {
  const { tool, snapEdges } = draw
  return (
    <>
      <IconAction
        verb="drawRect"
        label={`Vẽ ${noun} chữ nhật`}
        type={tool === 'rect' ? 'primary' : 'default'}
        aria-pressed={tool === 'rect'}
        disabled={disabled}
        onClick={() => draw.toggle('rect')}
      />
      <IconAction
        verb="drawShape"
        label="Vẽ tự do"
        type={tool === 'shape' ? 'primary' : 'default'}
        aria-pressed={tool === 'shape'}
        disabled={disabled}
        onClick={() => draw.toggle('shape')}
      />
      <IconAction
        verb="snapEdges"
        label="Hút cạnh"
        tooltip={snapEdges ? 'Hút cạnh: đang bật' : 'Hút cạnh: đang tắt'}
        type={snapEdges ? 'primary' : 'default'}
        aria-pressed={snapEdges}
        disabled={disabled}
        onClick={draw.toggleSnap}
      />
    </>
  )
}
