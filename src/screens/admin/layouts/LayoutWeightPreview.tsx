import { Alert } from 'antd'
import { palette, type } from '../../../theme'
import { WEIGHTS_CHANGE_TITLE } from './layoutCopy'
import { weightPct as pct, type WorkWeightPreview } from './weightPreview'

/**
 * Each work's layout weights before and after an add (R8-RUL-4), shown in
 * the dialog before the call. Nothing when the deck is in no work.
 */
export function LayoutWeightPreview({ preview }: { preview: WorkWeightPreview[] }) {
  if (preview.length === 0) return null
  return (
    <Alert
      type="warning"
      showIcon
      message={WEIGHTS_CHANGE_TITLE}
      description={(
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {preview.map((work) => (
            <div key={work.workId}>
              <div style={{ ...type.label, color: palette.textSecondary }}>{work.workName}</div>
              {work.rows.map((row) => (
                <div key={row.layoutId ?? 'new'} style={type.body}>
                  {`${row.name}: ${pct(row.from)} → ${pct(row.to)}`}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    />
  )
}
