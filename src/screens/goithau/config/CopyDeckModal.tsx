import { Alert, App, Button, Form, Input, Modal, Select } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps } from '../../../components/searchSelect'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtPackage } from '../../../domain/goithau/types'
import { listDecks, type DeckRow } from '../../../lib/decksApi'
import { copyDeckDrawing } from '../../../lib/goithauApi/drawings'
import { listProjectNames } from '../../../lib/projectsApi'
import { space } from '../../../theme'

const DECK_REQUIRED = 'Chọn sàn'

/**
 * «Sao chép bản vẽ từ màn Sàn» (GT-DRW-7, R-BUCKET): a deck of a project --
 * the package's own first -- whose drawing becomes a new drawing of the
 * package, every bay an unassigned zone. A deck without a drawing is listed
 * but cannot be chosen. The new drawing is named after the deck until the
 * admin types a name.
 */
export function CopyDeckModal({ open, pkg, onClose, onSaved }: {
  open: boolean
  pkg: GtPackage
  onClose: () => void
  onSaved: (drawingId: string) => void
}) {
  const { message } = App.useApp()
  const [projects, setProjects] = useState<Array<{ id: string; name: string; code: string }>>([])
  const [projectId, setProjectId] = useState(pkg.projectId)
  const [decks, setDecks] = useState<{ projectId: string; rows: DeckRow[] } | null>(null)
  const [deckId, setDeckId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  useEffect(() => {
    let live = true
    listProjectNames().then(
      (rows) => { if (live) setProjects(rows) },
      (e: unknown) => { if (live) setError((e as Error).message) },
    )
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    let live = true
    listDecks(projectId).then(
      (rows) => { if (live) setDecks({ projectId, rows }) },
      (e: unknown) => { if (live) setError((e as Error).message) },
    )
    return () => {
      live = false
    }
  }, [projectId])

  // The decks of the project on screen only: none while another project's are on their way.
  const deckRows = decks?.projectId === projectId ? decks.rows : []
  const deck = deckRows.find((d) => d.id === deckId) ?? null
  const nameError = name.trim() === '' ? GT_MSG.drawingNameRequired : null
  const shown = (p: string | null) => (p !== null && tried ? { validateStatus: 'error' as const, help: p } : {})

  // The package's project reads by its name while the list is on its way.
  const projectOptions = projects.map((p) => ({ value: p.id, label: `${p.name} (${p.code})` }))
  if (!projectOptions.some((o) => o.value === pkg.projectId)) {
    projectOptions.unshift({ value: pkg.projectId, label: `${pkg.projectName} (${pkg.projectCode})` })
  }
  const deckOptions = deckRows.map((d) => ({
    value: d.id,
    label: d.imagePath === null ? `${d.name} (${d.code}) · Sàn chưa có bản vẽ` : `${d.name} (${d.code})`,
    disabled: d.imagePath === null,
  }))

  const chooseDeck = (id: string) => {
    const previous = deck?.name ?? ''
    const next = deckRows.find((d) => d.id === id)
    setDeckId(id)
    // The deck's name follows the choice until the admin has typed their own.
    if (next && (name.trim() === '' || name === previous)) setName(next.name)
  }

  const save = async () => {
    setTried(true)
    if (deck === null || deck.imagePath === null || nameError !== null || busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      const { drawingId, zones } = await copyDeckDrawing(pkg.id, name.trim(), { id: deck.id, imagePath: deck.imagePath })
      message.success(`Đã sao chép bản vẽ và ${zones} zone`)
      onSaved(drawingId)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      title="Sao chép bản vẽ từ màn Sàn"
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} onClick={() => void save()}>Sao chép</Button>,
      ]}
    >
      <Form layout="vertical" component="div">
        {error !== null && <Alert type="error" showIcon message={error} style={{ marginBottom: space.md }} />}
        <Form.Item label="Dự án">
          <Select<string>
            aria-label="Dự án"
            {...searchSelectProps}
            value={projectId}
            onChange={(v) => {
              setProjectId(v)
              setDeckId(null)
            }}
            options={projectOptions}
          />
        </Form.Item>
        <Form.Item label="Sàn" required {...shown(deck === null ? DECK_REQUIRED : null)}>
          <Select<string>
            aria-label="Sàn"
            {...searchSelectProps}
            placeholder="Chọn sàn"
            value={deckId ?? undefined}
            onChange={chooseDeck}
            options={deckOptions}
          />
        </Form.Item>
        <Form.Item label="Tên bản vẽ" required {...shown(nameError)}>
          <Input aria-label="Tên bản vẽ" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </Form.Item>
      </Form>
    </Modal>
  )
}
