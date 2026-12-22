import { Alert, App, InputNumber, Space, Table } from 'antd'
import { useMemo, useState, type ReactNode } from 'react'
import { ConsequenceModal } from '../../../components/ConsequenceModal'
import { IconAction } from '../../../components/IconAction'
import { SectionCard } from '../../../components/SectionCard'
import { viNumberInputProps } from '../../../components/viNumberInput'
import { LAYOUT_MSG, weightsSumOk } from '../../../domain/layouts'
import type { DeckLayout, WorkLayout } from '../../../domain/types'
import { saveWorkLayoutWeights } from '../../../lib/decksApi'
import { formatPercent } from '../../../lib/format'
import { type } from '../../../theme'
import { WEIGHTS_CHANGE_TITLE } from './layoutCopy'

interface Row {
  layoutId: string
  name: string
  weight: number
}

/** A weight typed as a percentage with two decimals, stored to 10 (contract §3.5). */
const fromPct = (pct: number): number => Math.round(pct * 1e8) / 1e10

/**
 * «Tỷ trọng bản vẽ» (R8-SAN-2, contract §5.3): one work's weight of each of
 * the deck's layouts, beside its coat weights. Σ must be 100 % (the server's
 * own check and words); saving warns that the deck's and the project's %
 * change, then writes the whole set (`save_work_layout_weights`).
 */
export function WeightsCard({
  workId,
  workName,
  deckId,
  layouts,
  weights,
  editable,
  workSelect,
  onSaved,
}: {
  workId: string
  /** The work the weights are of, named in the title. */
  workName: string
  deckId: string
  layouts: readonly DeckLayout[]
  /** Stored weights; only this (work, deck)'s are read. */
  weights: readonly WorkLayout[]
  editable: boolean
  /** The work chooser, when the deck is in several works. */
  workSelect?: ReactNode
  onSaved: () => void
}) {
  const { message } = App.useApp()
  // `layouts` and `weights` are the screen's loaded state: a new identity
  // means a reload, which replaces the draft with what is stored.
  const stored = useMemo((): Row[] => layouts.map((l) => ({
    layoutId: l.id,
    name: l.name,
    weight: weights.find((w) => w.workId === workId && w.deckId === deckId && w.layoutId === l.id)?.weight ?? 0,
  })), [layouts, weights, workId, deckId])
  const [draft, setDraft] = useState<Row[]>(stored)
  /** Bumped on every reload, so the boxes start again from what is stored. */
  const [storedKey, setStoredKey] = useState(0)
  const [draftOf, setDraftOf] = useState(stored)
  if (draftOf !== stored) {
    setDraftOf(stored)
    setDraft(stored)
    setStoredKey((k) => k + 1)
  }
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const total = draft.reduce((s, r) => s + r.weight, 0)
  const balanced = weightsSumOk(draft)
  const dirty = draft.some((r, i) => r.weight !== stored[i]?.weight)

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await saveWorkLayoutWeights(workId, deckId, draft.map((r) => ({ layoutId: r.layoutId, weight: r.weight })))
      message.success('Đã lưu tỷ trọng bản vẽ')
      setConfirming(false)
      onSaved()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SectionCard
      code="A3.10"
      title={`Tỷ trọng bản vẽ · ${workName}`}
      facts={[{ prefix: 'tổng', value: formatPercent(total), ...(balanced ? {} : { tone: 'warning' as const }) }]}
      collapsible
      bodyPadding={0}
      extra={(
        <Space size={12}>
          {workSelect}
          {editable && (
            <IconAction
              verb="save"
              label="Lưu tỷ trọng bản vẽ"
              tooltip={balanced ? undefined : LAYOUT_MSG.weightSum}
              type="primary"
              disabled={!balanced || !dirty}
              loading={busy}
              onClick={() => {
                setError(null)
                setConfirming(true)
              }}
            />
          )}
        </Space>
      )}
    >
      {!balanced && (
        <div style={{ padding: '16px 20px 0' }}>
          <Alert type="error" showIcon message={LAYOUT_MSG.weightSum} />
        </div>
      )}
      <Table<Row>
        rowKey="layoutId"
        size="small"
        pagination={false}
        dataSource={draft}
        columns={[
          { title: 'Bản vẽ', dataIndex: 'name', key: 'name' },
          {
            title: 'Tỷ trọng (%)',
            key: 'weight',
            align: 'center',
            width: 180,
            // Uncontrolled: a controlled box re-formats "0,00" under the
            // admin's typing once it is cleared. Re-mounted by `stored`.
            render: (_v, row) => (editable ? (
              <InputNumber
                key={`${row.layoutId}:${storedKey}`}
                aria-label={`Tỷ trọng (%) ${row.name}`}
                min={0}
                max={100}
                precision={2}
                {...viNumberInputProps}
                defaultValue={Math.round((stored.find((s) => s.layoutId === row.layoutId)?.weight ?? 0) * 1e12) / 1e10}
                onChange={(v) => setDraft((rows) => rows.map((r) => (
                  r.layoutId === row.layoutId ? { ...r, weight: fromPct(typeof v === 'number' ? v : 0) } : r
                )))}
              />
            ) : formatPercent(row.weight)),
          },
        ]}
        summary={() => (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0}><span style={type.bodyStrong}>Tổng</span></Table.Summary.Cell>
            <Table.Summary.Cell index={1} align="center">
              <span style={type.bodyStrong}>{formatPercent(total)}</span>
            </Table.Summary.Cell>
          </Table.Summary.Row>
        )}
      />
      <ConsequenceModal
        open={confirming}
        tone="warn"
        title={WEIGHTS_CHANGE_TITLE}
        description="Đổi tỷ trọng bản vẽ làm thay đổi % tiến độ của sàn và của dự án."
        okText="Lưu"
        cancelText="Huỷ"
        confirmLoading={busy}
        error={error}
        onCancel={() => setConfirming(false)}
        onOk={() => void save()}
      />
    </SectionCard>
  )
}
