import { PlusOutlined } from '@ant-design/icons'
import { Alert, Button, Form, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { ReactNode } from 'react'
import { IconAction } from '../../../components/IconAction'
import { palette, space, type } from '../../../theme'
import { useFieldPhone } from '../../gs/fieldSections'

/**
 * A field of a slip line: its header (a column, or a label on a phone), its
 * column's width from 768 px (none = what is left), and its control for
 * line `index`, which fills its cell.
 */
export interface SlipLineField {
  key: string
  title: string
  width?: number
  render: (index: number) => ReactNode
}

interface Row {
  key: number
  index: number
}

/**
 * The lines of a slip (R8-VT-4): a table from 768 px -- one row per line,
 * «Xoá dòng» at its end --, a block per line on a phone («Dòng n» and its
 * fields full width, phone-first). «Thêm dòng» adds one under them; the
 * last line cannot be removed. The slip's refusal, the server's included,
 * is said under the lines.
 */
export function SlipLines({ keys, fields, onAdd, onRemove, error }: {
  /** The lines' React keys, in screen order. */
  keys: number[]
  fields: SlipLineField[]
  onAdd: () => void
  onRemove: (index: number) => void
  error: string | null
}) {
  const phone = useFieldPhone()
  const remove = (index: number) => (
    <IconAction verb="delete" label="Xoá dòng" danger disabled={keys.length <= 1} onClick={() => onRemove(index)} />
  )

  let lines: ReactNode
  if (phone) {
    lines = (
      <div style={{ display: 'flex', flexDirection: 'column', gap: space.md }}>
        {keys.map((key, index) => (
          <div key={key} style={{ border: `1px solid ${palette.borderCard}`, borderRadius: 10, padding: space.md }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: space.sm }}>
              <span style={{ ...type.label }}>{`Dòng ${index + 1}`}</span>
              {remove(index)}
            </div>
            {fields.map((f, i) => (
              <Form.Item key={f.key} label={f.title} required style={i === fields.length - 1 ? { marginBottom: 0 } : undefined}>
                {f.render(index)}
              </Form.Item>
            ))}
          </div>
        ))}
      </div>
    )
  } else {
    const columns: ColumnsType<Row> = [
      ...fields.map((f) => ({ key: f.key, title: f.title, width: f.width, render: (_v: unknown, r: Row) => f.render(r.index) })),
      { key: 'remove', title: '', align: 'center' as const, width: 64, render: (_v: unknown, r: Row) => remove(r.index) },
    ]
    lines = (
      <Table<Row>
        rowKey="key"
        dataSource={keys.map((key, index) => ({ key, index }))}
        columns={columns}
        pagination={false}
        tableLayout="fixed"
      />
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: space.md, marginBottom: space.lg }}>
      {lines}
      <Button icon={<PlusOutlined aria-hidden />} onClick={onAdd} style={phone ? { width: '100%' } : { alignSelf: 'flex-start' }}>
        Thêm dòng
      </Button>
      {error !== null && <Alert type="error" showIcon message={error} />}
    </div>
  )
}
