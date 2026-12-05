import { Button, App, Input, Space, Table } from 'antd'
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { IconAction } from '../../../components/IconAction'
import { StatusPill } from '../../../components/StatusPill'
import { space } from '../../../theme'
import { compareVt } from '../components/vtCompare'
import { moveRow, useRowDrag } from './ordering'

export interface NamedItem {
  id: string
  name: string
  active: boolean
  sort: number
}

/**
 * One ordered list of names the admin keeps -- kho, vị trí of a kho, vị
 * trí sử dụng (VT-CFG): add, rename, stop or resume using one, drag to
 * reorder (saved on drop with the whole list, ORD-01). Nothing is deleted.
 * The server's refusals are shown as they are (B27: a place with stock or
 * assets cannot stop).
 */
export function NamedListSection({ noun, items, save, reorder, onChanged, extra }: {
  /** "kho", "vị trí", "vị trí sử dụng": in labels and messages. */
  noun: string
  items: readonly NamedItem[]
  save: (i: { id?: string; name: string; active: boolean }) => Promise<unknown>
  reorder: (ids: string[]) => Promise<unknown>
  /** Reads the lists again after a write. */
  onChanged: () => Promise<unknown>
  /** At the end of the add row: the list's export. */
  extra?: ReactNode
}) {
  const { message } = App.useApp()
  const sorted = [...items].sort((a, b) => a.sort - b.sort || compareVt(a.name, b.name))
  // A drop shows its order at once; the next lists read replace it.
  const [dropped, setDropped] = useState<{ base: readonly NamedItem[]; rows: NamedItem[] } | null>(null)
  const rows = dropped !== null && dropped.base === items ? dropped.rows : sorted
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const [stopping, setStopping] = useState<NamedItem | null>(null)
  const [stopError, setStopError] = useState<string | null>(null)
  const adding = useRef(false)

  /** One write, then the lists as stored; true when it went through. */
  const run = async (work: () => Promise<unknown>, success?: string, onError?: (m: string) => void): Promise<boolean> => {
    setBusy(true)
    try {
      await work()
      if (success) message.success(success)
      return true
    } catch (e) {
      if (onError) onError((e as Error).message)
      else message.error((e as Error).message)
      return false
    } finally {
      await onChanged().catch(() => {})
      setBusy(false)
    }
  }

  const add = async () => {
    const text = name.trim()
    if (text === '' || adding.current) return
    adding.current = true
    try {
      if (await run(() => save({ name: text, active: true }), `Đã thêm ${noun} ${text}`)) setName('')
    } finally {
      adding.current = false
    }
  }

  const rename = async () => {
    if (editing === null || busy) return
    const item = rows.find((r) => r.id === editing.id)
    const text = editing.text.trim()
    if (item === undefined || text === '' || text === item.name) {
      setEditing(null)
      return
    }
    if (await run(() => save({ id: item.id, name: text, active: item.active }), `Đã đổi tên ${noun} thành ${text}`)) setEditing(null)
  }

  /** Esc leaves the rename only. */
  const cancelOnEscape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return
    e.stopPropagation()
    setEditing(null)
  }

  const drag = useRowDrag((from, to) => {
    const next = moveRow(rows, from, to)
    setDropped({ base: items, rows: next })
    void run(() => reorder(next.map((r) => r.id)))
  }, !busy && editing === null)

  const stop = async () => {
    if (stopping === null) return
    setStopError(null)
    const ok = await run(
      () => save({ id: stopping.id, name: stopping.name, active: false }),
      `Đã ngừng dùng ${noun} ${stopping.name}`,
      setStopError,
    )
    if (ok) setStopping(null)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: space.md }}>
      <div style={{ display: 'flex', gap: space.sm }}>
        <Input
          aria-label={`Tên ${noun} mới`}
          placeholder={`Tên ${noun}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onPressEnter={() => void add()}
          style={{ maxWidth: 320 }}
        />
        <Button type="primary" disabled={name.trim() === '' || busy} onClick={() => void add()}>{`Thêm ${noun}`}</Button>
        {extra !== undefined && <div style={{ marginLeft: 'auto' }}>{extra}</div>}
      </div>
      <Table<NamedItem>
        rowKey="id"
        dataSource={rows}
        pagination={false}
        onRow={drag.onRow}
        locale={{ emptyText: `Chưa có ${noun} nào` }}
        columns={[
          drag.handleColumn,
          {
            title: 'Tên',
            dataIndex: 'name',
            render: (value: string, row) => (editing?.id === row.id
              ? (
                <Input
                  aria-label={`Tên ${noun}`}
                  autoFocus
                  disabled={busy}
                  value={editing.text}
                  onChange={(e) => setEditing({ id: row.id, text: e.target.value })}
                  onPressEnter={() => void rename()}
                  onKeyDown={cancelOnEscape}
                />
              )
              : value),
          },
          {
            title: 'Trạng thái',
            key: 'active',
            align: 'center',
            width: 140,
            render: (_v, row) => (row.active ? <StatusPill tone="ok">Đang dùng</StatusPill> : <StatusPill tone="off">Ngừng dùng</StatusPill>),
          },
          {
            title: 'Thao tác',
            key: 'actions',
            align: 'center',
            width: 120,
            render: (_v, row) => (editing?.id === row.id
              ? (
                <Space size={space.xs}>
                  <IconAction verb="save" label="Lưu tên" type="primary" loading={busy} onClick={() => void rename()} />
                  <IconAction verb="close" label="Huỷ đổi tên" onClick={() => setEditing(null)} />
                </Space>
              )
              : (
                <Space size={space.xs}>
                  <IconAction verb="edit" label={`Đổi tên ${noun}`} disabled={busy} onClick={() => setEditing({ id: row.id, text: row.name })} />
                  {row.active
                    ? (
                      <IconAction
                        verb="hide"
                        label={`Ngừng dùng ${noun}`}
                        disabled={busy}
                        onClick={() => {
                          setStopError(null)
                          setStopping(row)
                        }}
                      />
                    )
                    : (
                      <IconAction
                        verb="unhide"
                        label={`Dùng lại ${noun}`}
                        disabled={busy}
                        onClick={() => void run(() => save({ id: row.id, name: row.name, active: true }), `Đã dùng lại ${noun} ${row.name}`)}
                      />
                    )}
                </Space>
              )),
          },
        ]}
      />
      <ConsequenceModal
        open={stopping !== null}
        tone="warn"
        title={`Ngừng dùng ${noun} ${stopping?.name ?? ''}?`}
        consequences={[`${noun[0].toUpperCase()}${noun.slice(1)} không còn trong các ô chọn`, 'Dùng lại được bất cứ lúc nào']}
        okText="Ngừng dùng"
        confirmLoading={busy}
        error={stopError}
        onCancel={() => !busy && setStopping(null)}
        onOk={() => void stop()}
      />
    </div>
  )
}
