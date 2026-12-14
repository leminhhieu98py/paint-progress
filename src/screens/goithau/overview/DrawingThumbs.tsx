import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { DrawingCanvas } from '../../../canvas/DrawingCanvas'
import { EmptyState } from '../../../components/EmptyState'
import { SectionCard } from '../../../components/SectionCard'
import { useTypeScale } from '../../../components/typeScale'
import { APP_BASE_PATH } from '../../../config'
import { drawingColors } from '../../../domain/goithau/bands'
import { zoneToMeshCell } from '../../../domain/goithau/mapping'
import type { GtDrawing, GtPackageData } from '../../../domain/goithau/types'
import { palette, space } from '../../../theme'

/** What a tile shows where its drawing cannot be drawn. */
function Missing({ text }: { text: string }) {
  const type = useTypeScale()
  return (
    <div
      style={{
        aspectRatio: '2 / 1', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: space.md,
        textAlign: 'center', color: palette.textTertiary, ...type.caption,
      }}
    >
      {text}
    </div>
  )
}

/** One drawing, painted as Tiến độ paints it (GT-VIEW-2/3), without zoom or taps of its own. */
function Thumb({ drawing, data, url }: { drawing: GtDrawing; data: GtPackageData; url: string | undefined }) {
  const type = useTypeScale()
  const zones = useMemo(() => data.zones.filter((z) => z.drawingId === drawing.id), [data.zones, drawing.id])
  const cells = useMemo(() => zones.map(zoneToMeshCell), [zones])
  const paint = useMemo(
    () => drawingColors(zones, data.states, data.items, data.steps, data.pcts),
    [zones, data.states, data.items, data.steps, data.pcts],
  )
  const { imageW, imageH } = drawing
  let body
  if (drawing.imagePath === null || imageW === null || imageH === null) body = <Missing text="Bản vẽ chưa có ảnh" />
  else if (url === undefined) body = <Missing text="Không tải được bản vẽ" />
  else {
    body = (
      <DrawingCanvas
        imageUrl={url}
        imageW={imageW}
        imageH={imageH}
        cells={cells}
        selectedCodes={[]}
        cellColors={paint.cellColors}
        cellBands={paint.cellBands}
        hatchedCodes={paint.hatchedCodes}
        showZoomControls={false}
      />
    )
  }
  return (
    <Link
      to={`${APP_BASE_PATH}/goi-thau/${drawing.packageId}/tien-do?ban-ve=${drawing.id}`}
      aria-label={drawing.name}
      style={{ display: 'flex', flexDirection: 'column', gap: space.sm, minWidth: 0, color: palette.text }}
    >
      {/*
        The canvas takes no pointer events: the tap belongs to the link. Konva
        cancels a touch on its shapes, which would leave a phone's tap on the
        drawing going nowhere.
      */}
      <div
        style={{
          pointerEvents: 'none', border: `1px solid ${palette.borderCard}`, borderRadius: 10, overflow: 'hidden',
          background: palette.bgSubtleAlt,
        }}
      >
        {body}
      </div>
      <span style={{ ...type.body, overflowWrap: 'anywhere' }}>{drawing.name}</span>
    </Link>
  )
}

/**
 * «Bản vẽ» of Tổng quan (GT-VIEW-1, contract §6.9): every drawing of the
 * package small, coloured as on Tiến độ, its name under it; a click opens it
 * there.
 */
export function DrawingThumbs({ data, urls }: { data: GtPackageData; urls: Record<string, string> }) {
  const drawings = useMemo(
    () => [...data.drawings].sort((a, b) => a.seq - b.seq || (a.id < b.id ? -1 : 1)),
    [data.drawings],
  )
  return (
    <div data-testid="gt-drawing-thumbs">
      <SectionCard title="Bản vẽ">
        {drawings.length === 0 ? <EmptyState title="Gói chưa có bản vẽ" /> : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: space.lg }}>
            {drawings.map((d) => <Thumb key={d.id} drawing={d} data={data} url={urls[d.id]} />)}
          </div>
        )}
      </SectionCard>
    </div>
  )
}
