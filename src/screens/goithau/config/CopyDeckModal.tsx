import { Alert, App, Button, Form, Input, Modal, Select } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps } from '../../../components/searchSelect'
import { GT_MSG } from '../../../domain/goithau/messages'
import type { GtPackage } from '../../../domain/goithau/types'
import { LAYOUT_MSG } from '../../../domain/layouts'
import type { DeckLayout } from '../../../domain/types'
import { listDecks, type DeckRow } from '../../../lib/decksApi'
import { copyDeckDrawing } from '../../../lib/goithauApi/drawings'
import { listProjectNames } from '../../../lib/projectsApi'
import { space } from '../../../theme'

const DECK_REQUIRED = 'Chọn sàn'

/** A deck's drawings that can be copied: those with an image, in seq order (5.0.0). */
const imageLayoutsOf = (deck: DeckRow | null): DeckLayout[] =>
  [...(deck?.layouts ?? [])].filter((l) => l.imagePath !== null).sort((a, b) => a.seq - b.seq)

/** Whether the deck has a drawing to copy: any layout's image, or the 4.1.0 row's own. */
const hasDrawing = (deck: DeckRow): boolean =>
  (deck.layouts ? imageLayoutsOf(deck).length > 0 : deck.imagePath !== null)

/** The name the new drawing takes until the admin types one: the deck's, and the layout's on a deck of several. */
const suggestedName = (deck: DeckRow | null, layout: DeckLayout | null): string => {
  if (deck === null) return ''
  return layout !== null && imageLayoutsOf(deck).length > 1 ? `${deck.name} · ${layout.name}` : deck.name
}

/**
 * «Sao chép bản vẽ từ màn Sàn» (GT-DRW-7, R-BUCKET): a deck of a project --
 * the package's own first -- whose drawing becomes a new drawing of the
 * package, every bay an unassigned zone. A deck without a drawing is listed
 * but cannot be chosen. The new drawing is named after the deck until the
 * admin types a name.
 *
 * 5.0.0 (R8-SAN-12, CR5-16): a deck holds several drawings, so after «Sàn»
 * comes «Bản vẽ của sàn» -- its layouts with an image, the only one
 * preselected -- and only that layout's image and bays are copied. A deck row
 * read without layouts is the 4.1.0 call.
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
  const [layoutId, setLayoutId] = useState<string | null>(null)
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
  const layouts = imageLayoutsOf(deck)
  const layout = layouts.find((l) => l.id === layoutId) ?? null
  /** The layout pick applies to a deck read with its layouts; the server's words when it is missing. */
  const layoutError = deck !== null && deck.layouts && layout === null ? LAYOUT_MSG.gtCopyPickLayout : null
  const nameError = name.trim() === '' ? GT_MSG.drawingNameRequired : null
  const shown = (p: string | null) => (p !== null && tried ? { validateStatus: 'error' as const, help: p } : {})

  // The package's project reads by its name while the list is on its way.
  const projectOptions = projects.map((p) => ({ value: p.id, label: `${p.name} (${p.code})` }))
  if (!projectOptions.some((o) => o.value === pkg.projectId)) {
    projectOptions.unshift({ value: pkg.projectId, label: `${pkg.projectName} (${pkg.projectCode})` })
  }
  const deckOptions = deckRows.map((d) => ({
    value: d.id,
    label: hasDrawing(d) ? `${d.name} (${d.code})` : `${d.name} (${d.code}) · Sàn chưa có bản vẽ`,
    disabled: !hasDrawing(d),
  }))

  /** The suggested name follows the deck and layout until the admin has typed their own. */
  const follow = (nextDeck: DeckRow | null, nextLayout: DeckLayout | null) => {
    if (name.trim() === '' || name === suggestedName(deck, layout)) setName(suggestedName(nextDeck, nextLayout))
  }

  const chooseDeck = (id: string) => {
    const next = deckRows.find((d) => d.id === id) ?? null
    const own = imageLayoutsOf(next)
    // The only layout with an image is the choice already.
    const nextLayout = own.length === 1 ? own[0] : null
    setDeckId(id)
    setLayoutId(nextLayout?.id ?? null)
    follow(next, nextLayout)
  }

  const chooseLayout = (id: string) => {
    setLayoutId(id)
    follow(deck, layouts.find((l) => l.id === id) ?? null)
  }

  const save = async () => {
    setTried(true)
    if (deck === null || !hasDrawing(deck) || layoutError !== null || nameError !== null || busy.current) return
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      const { drawingId, zones } = layout !== null && layout.imagePath !== null
        ? await copyDeckDrawing(
          pkg.id, name.trim(),
          { id: deck.id, imagePath: layout.imagePath },
          { id: layout.id, imagePath: layout.imagePath },
        )
        : await copyDeckDrawing(pkg.id, name.trim(), { id: deck.id, imagePath: deck.imagePath as string })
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
              setLayoutId(null)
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
        {deck?.layouts && (
          <Form.Item label="Bản vẽ của sàn" required {...shown(layoutError)}>
            <Select<string>
              aria-label="Bản vẽ của sàn"
              {...searchSelectProps}
              placeholder="Chọn bản vẽ của sàn"
              value={layoutId ?? undefined}
              onChange={chooseLayout}
              options={layouts.map((l) => ({ value: l.id, label: l.name }))}
            />
          </Form.Item>
        )}
        <Form.Item label="Tên bản vẽ" required {...shown(nameError)}>
          <Input aria-label="Tên bản vẽ" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </Form.Item>
      </Form>
    </Modal>
  )
}
