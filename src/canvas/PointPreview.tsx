import { useImperativeHandle, useState, type Ref } from 'react'
import { Line, Rect } from 'react-konva'
import type { Point } from '../domain/types'
import { palette } from '../theme'

const POINT_SIZE = 7
const FIRST_POINT_SIZE = 12

/**
 * The outline so far, and the edge the next click would add. The pointer's
 * place is this component's own state: a move re-renders these few nodes, not
 * the drawing's cells.
 */
export function PointPreview({ ref, points, width, height, zoom }: {
  ref: Ref<{ aim: (p: Point | null) => void }>
  points: Point[]
  width: number
  height: number
  zoom: number
}) {
  const [aimed, setAimed] = useState<Point | null>(null)
  useImperativeHandle(ref, () => ({ aim: setAimed }), [])
  const line = aimed ? [...points, aimed] : points
  return (
    <>
      <Line
        name="draw-line"
        points={line.flatMap(([x, y]) => [x * width, y * height])}
        stroke={palette.accent}
        strokeWidth={2 / zoom}
        dash={[6 / zoom, 4 / zoom]}
        lineJoin="round"
      />
      {points.map(([x, y], i) => {
        // The first is the one to come back to.
        const size = (i === 0 ? FIRST_POINT_SIZE : POINT_SIZE) / zoom
        return (
          <Rect
            key={i}
            name="draw-point"
            x={x * width}
            y={y * height}
            offsetX={size / 2}
            offsetY={size / 2}
            width={size}
            height={size}
            fill="#FFFFFF"
            stroke={palette.accent}
            strokeWidth={2 / zoom}
          />
        )
      })}
    </>
  )
}
