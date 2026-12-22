import { flattenTree, itemLabel, type GtItemNode } from '../../../domain/goithau/tree'
import type { GtPlanZone, GtStep, GtZone } from '../../../domain/goithau/types'
import { PlanZoneTable } from '../progress/PlanZoneTable'

/**
 * Beside the drawing in the editor's Kế hoạch mode (GT-PLAN-3): the chosen
 * item's plan zones on this drawing, with the admin's edit, «Cập nhật cả zone
 * kế hoạch lên bước này» and delete.
 */
export function PlanZonePanel({
  planZones, itemId, zones, steps, nodes, onEdit, onSetActual, onDelete,
}: {
  /** The drawing's plan zones; the item's are shown. */
  planZones: GtPlanZone[]
  itemId: string | null
  zones: GtZone[]
  steps: GtStep[]
  nodes: GtItemNode[]
  onEdit: (pz: GtPlanZone) => void
  onSetActual: (pz: GtPlanZone) => void
  onDelete: (pz: GtPlanZone) => void
}) {
  const node = flattenTree(nodes).find((n) => n.item.id === itemId)
  return (
    <PlanZoneTable
      planZones={planZones.filter((pz) => pz.itemId === itemId)}
      zones={zones}
      steps={steps}
      nodes={nodes}
      admin
      title={node === undefined ? 'Zone kế hoạch' : `Zone kế hoạch · ${itemLabel(node)}`}
      onEdit={onEdit}
      onSetActual={onSetActual}
      onDelete={onDelete}
    />
  )
}
