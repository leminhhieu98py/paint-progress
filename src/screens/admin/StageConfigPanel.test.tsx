import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp } from 'antd'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderApp } from '../../test/renderApp'
import { StageConfigPanel } from './StageConfigPanel'
import { expectLeft } from '../../test/alignment'
import { expectOneHeight } from '../../test/controls'
import { consequenceItems, expectHelperText, keyFactTexts, ruleTexts } from '../../test/copy'
import { chooseOption } from '../../test/select'
import { palette } from '../../theme'

const listLayoutStages = vi.hoisted(() => vi.fn())
const saveLayoutStages = vi.hoisted(() => vi.fn())
// stagesRemovedBy and roundStageWeight are pure, and the panel's behaviour IS
// what they compute -- which stages the dialog names, and what value a keystroke
// stores. Stubbing them would leave the dialog and the clamp asserted against a
// fixture instead of against the real diff, so the real implementations are used
// here and only the two I/O functions are mocked.
// decksApi imports the supabase client at module scope, so stub that out to
// let importOriginal run without reaching for real credentials. Nothing in this
// file goes through it -- the two functions that would are mocked below.
vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn() } }))
vi.mock('../../lib/decksApi', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../lib/decksApi')>()
  return {
    listLayoutStages: (w: string, l: string) => listLayoutStages(w, l),
    saveLayoutStages: (w: string, l: string, s: unknown) => saveLayoutStages(w, l, s),
    stagesRemovedBy: real.stagesRemovedBy,
    roundStageWeight: real.roundStageWeight,
    STAGE_WEIGHT_EPSILON: real.STAGE_WEIGHT_EPSILON,
  }
})

/**
 * Presses the panel's save and answers the dialog behind it.
 *
 * Every save asks now: a removal because it destroys recorded progress, an
 * ordinary save because it re-bases every percentage on the deck. The dialog
 * names itself differently for the two, which is the point -- so this reads
 * whichever is on screen rather than assuming.
 */
/**
 * Drags the row at `from` onto the row at `to`.
 *
 * The only way to reorder now: the up/down buttons are gone, because the row
 * has been draggable all along and two ways to do one thing on a five-row table
 * was more chrome than the table it sat in.
 */
const dragRow = (from: number, to: number) => {
  const rows = document.querySelectorAll('.ant-table-tbody .ant-table-row')
  fireEvent.dragStart(rows[from])
  fireEvent.dragOver(rows[to])
  fireEvent.drop(rows[to])
}

/** What deleting a coat does, as both the STG-R4 rule and the delete dialog say it (CPY-05). */
const STAGE_DELETE_EFFECT =
  'Xoá một bước đưa các ô đang ở bước đó về “Chưa bắt đầu” và xoá zone, kế hoạch KPI của bước, còn lịch sử cập nhật giữ nguyên.'

const saveConfig = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Lưu các bước thi công' }))
  const removal = screen.queryByRole('button', { name: 'Vẫn lưu' })
  await userEvent.click(removal ?? (await screen.findByRole('button', { name: 'Lưu' })))
}

beforeEach(() => {
  listLayoutStages.mockReset()
  saveLayoutStages.mockReset()
  listLayoutStages.mockResolvedValue([
    { id: 's1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 0.6 },
    { id: 's2', seq: 2, name: 'Coat 2', color: '#bfbfbf', weight: 0.4 },
  ])
})

describe('StageConfigPanel', () => {
  it('lists the project stages in seq order', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    expect(await screen.findByDisplayValue('Blast + Coat 1')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Coat 2')).toBeInTheDocument()
  })

  it('keeps the name field usable on a narrow screen: the table scrolls inside the card', async () => {
    const { unmount } = renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    for (const field of await screen.findAllByRole('textbox', { name: 'Tên lớp sơn' })) {
      expect(field).toHaveStyle({ minWidth: '160px' })
    }
    const scroller = () => document.querySelector<HTMLElement>('.ant-table-content')
    expect(scroller()).toHaveStyle({ overflowX: 'auto' })
    // Deleting stays in reach while the rest scrolls, as in the drawings table.
    expect(screen.getByRole('columnheader', { name: 'Thao tác' })).toHaveClass('ant-table-cell-fix-right')
    unmount()
    // Xem has no field to squeeze: a long name wraps.
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" editable={false} />)
    await screen.findByTestId('seq-0')
    expect(scroller()?.style.overflowX).toBe('')
  })

  it('shows the running weight total', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    // Wait for the real stages to load first: before they do, `total` is 0 and
    // the balance warning renders too, carrying its own "1,00" -- so a bare
    // `findByText(/1,00/)` can resolve against THAT transient node and then
    // fail `toBeInTheDocument()` a tick later when it unmounts, racing the
    // mocked listLayoutStages promise rather than testing the settled total.
    await screen.findByDisplayValue('Blast + Coat 1')
    // vi-VN formatting: comma decimal separator, matching the paperwork the
    // operators already read from. Once: the fact, which survives the panel
    // being collapsed, is the only sum; the chip beside Lưu is gone (M5).
    await waitFor(() => expect(keyFactTexts()).toEqual(['2 bước', 'tổng 1,00']))
    expect(screen.getAllByText('1,00')).toHaveLength(1)
    expect(screen.queryByText('/ 1')).toBeNull()
    expect(screen.getAllByTestId('key-fact')[1]).not.toHaveStyle({ color: palette.warning })
  })

  it('blocks save when the weights do not sum to 1', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    // vi-VN comma decimal, matching decimalSeparator="," on the field.
    const weight = await screen.findByDisplayValue('0,6')
    await userEvent.clear(weight)
    await userEvent.type(weight, '0,5')

    const save = screen.getByRole('button', { name: 'Lưu các bước thi công' })
    await waitFor(() => expect(save).toBeDisabled())
    expect(saveLayoutStages).not.toHaveBeenCalled()
  })

  it('enables save once the weights sum to 1 again', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    const weight = await screen.findByDisplayValue('0,4')
    await userEvent.clear(weight)
    await userEvent.type(weight, '0,4')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Lưu các bước thi công' })).toBeEnabled(),
    )
  })

  it('saves each stage with the id it was loaded under', async () => {
    saveLayoutStages.mockResolvedValue(undefined)
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Blast + Coat 1')
    // Nothing is being removed here, so Lưu saves directly -- see the
    // no-dialog test below.
    await saveConfig()

    await waitFor(() => expect(saveLayoutStages).toHaveBeenCalledTimes(1))
    const [, , stages] = saveLayoutStages.mock.calls[0]
    // save_layout_stages matches rows by id, so the id is the payload's most
    // important field: it is what makes the write land on the row whose progress
    // the admin was looking at.
    expect(stages).toEqual([
      { id: 's1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 0.6 },
      { id: 's2', seq: 2, name: 'Coat 2', color: '#bfbfbf', weight: 0.4 },
    ])
  })

  it('mints a fallback id via crypto.getRandomValues when randomUUID is unavailable', async () => {
    // crypto.randomUUID requires a secure context. Over plain http on a site
    // office's LAN IP it is simply not a function -- stubbing it away here is
    // what that insecure context looks like. Without the fallback this
    // throws and "Thêm bước" does nothing, with no explanation on screen.
    const originalCrypto = globalThis.crypto
    vi.stubGlobal('crypto', {
      getRandomValues: originalCrypto.getRandomValues.bind(originalCrypto),
      randomUUID: undefined,
    })
    try {
      saveLayoutStages.mockResolvedValue(undefined)
      renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
      await screen.findByDisplayValue('Blast + Coat 1')

      await userEvent.click(screen.getByRole('button', { name: 'Thêm bước' }))
      await saveConfig()

      await waitFor(() => expect(saveLayoutStages).toHaveBeenCalledTimes(1))
      const saved = saveLayoutStages.mock.calls[0][2] as { id: string }[]
      // A real v4 uuid, from the fallback path, not a reused or empty one:
      // deck_stages.id is a uuid primary key.
      expect(saved[2].id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      )
    } finally {
      vi.stubGlobal('crypto', originalCrypto)
    }
  })

  it('mints an id for a stage the admin adds, so the save has one to match on', async () => {
    // The server inserts the rows whose id it does not hold, so the id is
    // generated here, client side, the moment the row appears.
    saveLayoutStages.mockResolvedValue(undefined)
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Blast + Coat 1')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bước' }))
    await saveConfig()

    await waitFor(() => expect(saveLayoutStages).toHaveBeenCalledTimes(1))
    const saved = saveLayoutStages.mock.calls[0][2] as { id: string; seq: number }[]
    expect(saved).toHaveLength(3)
    expect(saved[2].id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    )
    // A real uuid, not a reused or empty one: deck_stages.id is a uuid
    // primary key, and colliding with an existing stage would overwrite that
    // stage instead of inserting a new one.
    expect(saved.map((s) => s.id)).toEqual(['s1', 's2', saved[2].id])
  })

  it('saves a rename without any confirmation, keeping the row it renames', async () => {
    // A rename keeps every stage row, its id, its zones and every cell's
    // recorded progress: the server matches on the id and deletes only the ids
    // that genuinely disappear. There is nothing to disclose, and a dialog on a
    // save that costs nothing is a dialog the admin learns to click through --
    // which is how the one that matters gets skimmed.
    saveLayoutStages.mockResolvedValue(undefined)
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    const name = await screen.findByDisplayValue('Blast + Coat 1')
    await userEvent.clear(name)
    await userEvent.type(name, 'Blast + Coat 1 (renamed)')

    await saveConfig()

    await waitFor(() => expect(saveLayoutStages).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('dialog')).toBeNull()
    const saved = saveLayoutStages.mock.calls[0][2] as Record<string, unknown>[]
    // The new name arrives attached to the id it was typed on, so the write
    // renames that stage rather than relabelling whatever sits at its seq.
    expect(saved[0]).toEqual({
      id: 's1', seq: 1, name: 'Blast + Coat 1 (renamed)', color: '#fadb14', weight: 0.6,
    })
  })

  it('names the stage actually being removed, and what removing it destroys', async () => {
    // The MIDDLE stage, which is the case a seq-keyed diff got wrong: the panel
    // renumbers 1..n, so the seq that disappears is 3 and the old dialog
    // announced the deletion of "Tháo giáo" while the database deleted "Coat 2".
    // The disclosure has to name the stage whose id is going.
    //
    // zones.stage_id references deck_stages ON DELETE CASCADE and
    // cells.stage_id ON DELETE SET NULL, so a removal nulls the cells sitting at
    // that stage and deletes the zones planned against it. Both consequences are
    // named; the wording this replaced mentioned neither zones nor which stage.
    listLayoutStages.mockResolvedValue([
      { id: 's1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 0.5 },
      { id: 's2', seq: 2, name: 'Coat 2', color: '#bfbfbf', weight: 0.3 },
      { id: 's3', seq: 3, name: 'Tháo giáo', color: '#722ed1', weight: 0.2 },
    ])
    saveLayoutStages.mockResolvedValue(undefined)
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Tháo giáo')

    await userEvent.click(screen.getAllByRole('button', { name: 'Xoá' })[1])
    // Put the freed weight back on an existing row so Lưu is enabled again.
    const weight = screen.getByDisplayValue('0,5')
    await userEvent.clear(weight)
    await userEvent.type(weight, '0,8')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu các bước thi công' })).toBeEnabled())

    // Not saveConfig(): this test reads the dialog before answering it.
    await userEvent.click(screen.getByRole('button', { name: 'Lưu các bước thi công' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Xoá bước khỏi cấu hình?')).toBeInTheDocument()
    expect(within(dialog).getByText('Coat 2')).toBeInTheDocument()
    // The survivors are not named, because nothing happens to them: Tháo giáo
    // keeps its row, its id and its cells' recorded progress even though its seq
    // is renumbered from 3 to 2. Naming it here is precisely the old defect.
    expect(within(dialog).queryByText('Tháo giáo')).toBeNull()
    expect(within(dialog).queryByText('Blast + Coat 1')).toBeNull()
    // Every consequence of the delete, named as the database carries it out
    // (CPY-05): the bays at that stage go back to not started (cell_states
    // SET NULL), its zones and KPI plan go (zones, stage_plans CASCADE), and
    // the history stays (cell_events has no FK on the stage and snapshots its
    // name; the deletion trigger adds a back-to-not-started row per bay).
    // Each consequence its own item, in the rule's words (RUL-01, CPY-05).
    expect(consequenceItems(dialog)).toEqual([
      'Các ô đang ở bước đó về “Chưa bắt đầu”',
      'Zone và kế hoạch KPI của bước đó bị xoá',
      'Lịch sử cập nhật giữ nguyên',
    ])
    expect(within(dialog).getByText('Các bước dưới đây bị xoá vĩnh viễn khỏi cấu hình:')).toBeInTheDocument()
    // Not the aside about what renaming keeps (CPY-01).
    expect(within(dialog).queryByText(/Đổi tên, đổi trọng số/)).toBeNull()
    expect(saveLayoutStages).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Vẫn lưu' }))
    await waitFor(() => expect(saveLayoutStages).toHaveBeenCalledTimes(1))
    // s2 is gone; s1 and s3 survive with their own ids, s3 renumbered to seq 2.
    const saved = saveLayoutStages.mock.calls[0][2] as { id: string; seq: number }[]
    expect(saved.map((s) => [s.id, s.seq])).toEqual([
      ['s1', 1],
      ['s3', 2],
    ])
  })

  it('saves a reorder with no dialog, because a reorder moves no recorded progress', async () => {
    // The disclosure this replaced existed because a save keyed on seq rewrote
    // each seq in place: swapping seq 2 and 3 left every cell where it was and
    // renamed the layer over the top of it, so a cell recorded at Coat 2 was
    // thereafter counted as Coat 3 -- a later, heavier stage, and the deck's
    // reported percentage rose with nothing deleted. Keyed on the id, a reorder
    // rewrites display order and nothing else: there is nothing to disclose, and
    // a dialog claiming otherwise would be teaching the admin something false.
    listLayoutStages.mockResolvedValue([
      { id: 's1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 0.5 },
      { id: 's2', seq: 2, name: 'Coat 2', color: '#bfbfbf', weight: 0.3 },
      { id: 's3', seq: 3, name: 'Coat 3', color: '#52c41a', weight: 0.2 },
    ])
    saveLayoutStages.mockResolvedValue(undefined)
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Coat 3')

    // Drag Coat 3 onto Coat 2: it takes seq 2 and Coat 2 takes seq 3.
    dragRow(2, 1)
    await saveConfig()

    await waitFor(() => expect(saveLayoutStages).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('dialog')).toBeNull()
    // Each stage arrives under its own id, with only seq changed -- so every
    // cells.stage_id and zones.stage_id still points at the stage it always did.
    const saved = saveLayoutStages.mock.calls[0][2] as { id: string; name: string; seq: number }[]
    expect(saved.map((s) => [s.id, s.name, s.seq])).toEqual([
      ['s1', 'Blast + Coat 1', 1],
      ['s3', 'Coat 3', 2],
      ['s2', 'Coat 2', 3],
    ])
  })

  it('calls onSaved after a save actually persists, so the parent can refresh its own rollup', async () => {
    saveLayoutStages.mockResolvedValue(undefined)
    const onSaved = vi.fn()
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" onSaved={onSaved} />)
    await screen.findByDisplayValue('Blast + Coat 1')

    await saveConfig()

    await waitFor(() => expect(saveLayoutStages).toHaveBeenCalledTimes(1))
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('does not call onSaved when the save fails', async () => {
    saveLayoutStages.mockRejectedValue(new Error('permission denied'))
    const onSaved = vi.fn()
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" onSaved={onSaved} />)
    await screen.findByDisplayValue('Blast + Coat 1')

    await saveConfig()

    await screen.findByText(/permission denied/)
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('surfaces a save failure and closes the confirmation modal', async () => {
    // Driven through the removal path so there is a modal to close in the first
    // place.
    listLayoutStages.mockResolvedValue([
      { id: 's1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 1 },
      { id: 's2', seq: 2, name: 'Coat 2', color: '#bfbfbf', weight: 0 },
    ])
    saveLayoutStages.mockRejectedValue(new Error('Stage weights must sum to 1, got 0.9000'))
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Coat 2')
    await userEvent.click(screen.getAllByRole('button', { name: 'Xoá' })[1])
    await saveConfig()
    // Translated, not the raw domain wording: an admin cannot act on
    // "Stage weights must sum to 1, got 0.9000" in an otherwise Vietnamese UI.
    expect(await screen.findByText(/Tổng trọng số các bước phải bằng 1/)).toBeInTheDocument()
    expect(screen.queryByText(/must sum to 1/i)).toBeNull()
    // The Alert lives outside the modal: if the dialog were still open, the
    // error would be rendered behind its mask, so the admin would just see
    // the confirm dialog fail to go away with no visible reason why.
    //
    // The modal is conditionally rendered rather than toggled via `open`, so
    // its absence from the accessibility tree is a real signal about our own
    // `confirming` state rather than a claim about antd's leave-animation
    // internals (which never resolve under jsdom, since no real
    // `transitionend` ever fires there).
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('translates a raw Postgres duplicate-key error instead of showing it', async () => {
    // C1's last line of defence. save_layout_stages does the whole diff in one
    // transaction under a deferred unique constraint, so nothing this panel can
    // do should provoke this -- but a raw `duplicate key value violates unique
    // constraint` in an otherwise Vietnamese-only Alert is nothing the admin
    // can act on.
    saveLayoutStages.mockRejectedValue(new Error(
      'duplicate key value violates unique constraint "deck_stages_work_id_layout_id_seq_key"',
    ))
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Coat 2')

    await saveConfig()

    expect(await screen.findByText(/thứ tự bước bị trùng/)).toBeInTheDocument()
    expect(screen.queryByText(/duplicate key/i)).toBeNull()
    expect(screen.queryByText(/unique constraint/i)).toBeNull()
  })

  it('does not touch an infrastructure error the translator does not recognise', async () => {
    // Anything unmatched must fall through unchanged, or a new domain error
    // could be silently swallowed instead of reaching the admin.
    saveLayoutStages.mockRejectedValue(new Error('permission denied for table deck_stages'))
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Coat 2')

    await saveConfig()

    expect(await screen.findByText('permission denied for table deck_stages')).toBeInTheDocument()
  })

  it('keeps an in-progress edit when a stale background refresh resolves late', async () => {
    // Mirrors the post-mount auth-event test in AuthProvider: control the
    // resolution order of two overlapping loads by hand rather than relying
    // on real timing.
    const initialStages = [
      { id: 's1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 0.6 },
      { id: 's2', seq: 2, name: 'Coat 2', color: '#bfbfbf', weight: 0.4 },
    ]
    let resolveStaleLoad: (stages: typeof initialStages) => void = () => {}
    const staleLoad = new Promise<typeof initialStages>((resolve) => {
      resolveStaleLoad = resolve
    })
    // Calls 1 to 3 (mount, then the save's two checks that nobody changed the
    // list) resolve immediately; call 4 (the background refresh a successful
    // save kicks off) returns a promise this test controls and leaves pending.
    listLayoutStages.mockResolvedValueOnce(initialStages).mockResolvedValueOnce(initialStages)
      .mockResolvedValueOnce(initialStages).mockReturnValueOnce(staleLoad)
    saveLayoutStages.mockResolvedValue(undefined)

    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Blast + Coat 1')

    // No removal here, so Lưu saves directly with no dialog in the way.
    await saveConfig()
    await waitFor(() => expect(saveLayoutStages).toHaveBeenCalledTimes(1))

    // The background refresh's `listLayoutStages` call is now pending on
    // `staleLoad`. The row is no longer disabled (the save itself finished;
    // only the reconciliation fetch is still in flight), so the admin
    // resumes editing -- this is the edit the guard must protect.
    const name = screen.getByDisplayValue('Blast + Coat 1')
    await userEvent.clear(name)
    await userEvent.type(name, 'Edited Mid-Flight')

    // Now the stale load resolves, carrying the pre-edit name.
    resolveStaleLoad(initialStages)

    // The edit must survive: a load that started before it, and resolves
    // after it, must not be allowed to overwrite it.
    await waitFor(() =>
      expect(screen.getByDisplayValue('Edited Mid-Flight')).toBeInTheDocument(),
    )
    expect(screen.queryByDisplayValue('Blast + Coat 1')).toBeNull()
  })

  it('adds a stage at the end with the next seq', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Coat 2')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bước' }))
    expect(screen.getAllByLabelText('Tên bước')).toHaveLength(3)
    // Cumulative progress reads stages by seq, so the new row must land at 3,
    // not stay at the placeholder 0 a dropped renumber() would leave it at.
    expect(screen.getByTestId('seq-2')).toHaveTextContent('3')
    // A new row starts at weight 0, which leaves the total unchanged --
    // 0.6 + 0.4 + 0 is exactly 1 in IEEE754, not an approximation -- so Lưu
    // stays enabled. The row still needs a real weight assigned before the
    // project is usable, but that is a separate concern from this gate.
    expect(screen.getByRole('button', { name: 'Lưu các bước thi công' })).toBeEnabled()
  })

  it('clamps a typed weight to the five decimals the column can store', async () => {
    // A8's first half. weight is numeric(6,5), so a sixth decimal is rounded
    // away by Postgres. Clamping as it is typed means the admin sees the value
    // that will actually be stored, instead of discovering on reload that the
    // total no longer sums to 1.
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    const weight = await screen.findByDisplayValue('0,6')
    await userEvent.clear(weight)
    await userEvent.type(weight, '0,333333')
    // Blur: while focused rc-input-number echoes the raw keystrokes back, so
    // the field only shows the stored value once it stops being edited. The
    // running total below reads the state either way, and is what every
    // percentage on the project is computed from.
    await userEvent.tab()

    await waitFor(() => expect(screen.getByDisplayValue('0,33333')).toBeInTheDocument())
    expect(screen.queryByDisplayValue('0,333333')).toBeNull()
    // 0.4 + 0.33333, not 0.4 + 0.333333 -- in the card's facts, the one sum (M5).
    expect(screen.getAllByText('0,73')).toHaveLength(1)
  })

  it('saves the three-way split that used to disable its own Save button', async () => {
    // The whole A8 defect, end to end. 0.333333 / 0.333333 / 0.333334 sums to
    // exactly 1 as typed, so it saved -- and Postgres stored 0.33333 three
    // times, leaving a reloaded total of 0.99999 that failed the old 1e-6 check:
    // the red banner appeared and Save disabled on a configuration that had just
    // saved successfully, with nothing on screen saying five decimals was the
    // limit. Both halves are needed here: the clamp makes the typed values the
    // stored ones, and the widened epsilon accepts the 1e-5 the clamp leaves
    // behind.
    listLayoutStages.mockResolvedValue([
      { id: 's1', seq: 1, name: 'A', color: '#111111', weight: 0.4 },
      { id: 's2', seq: 2, name: 'B', color: '#222222', weight: 0.3 },
      { id: 's3', seq: 3, name: 'C', color: '#333333', weight: 0.3 },
    ])
    saveLayoutStages.mockResolvedValue(undefined)
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('0,4')

    // By row, not by display value: two rows start at 0,3, and after the first
    // edit three rows share a value.
    const typed = ['0,333333', '0,333333', '0,333334']
    for (let row = 0; row < typed.length; row++) {
      const field = screen.getAllByRole('spinbutton')[row]
      await userEvent.clear(field)
      await userEvent.type(field, typed[row])
      await userEvent.tab()
    }

    // Every field holds the value the database will hold.
    await waitFor(() => expect(screen.getAllByDisplayValue('0,33333')).toHaveLength(3))
    // The total is shown to 2 decimals, so the 1e-5 the clamp leaves behind
    // rounds away and it reads 1,00. That is precisely why the epsilon has to
    // forgive it: at 1e-6 the banner appeared next to a total the admin reads as
    // exactly 1,00, saying "Tổng trọng số phải bằng 1 — hiện tại 1,00".
    // In the card's facts, the one sum (M5).
    expect(screen.getAllByText('1,00')).toHaveLength(1)
    expect(screen.queryByText(/Tổng trọng số phải bằng/)).toBeNull()

    expect(screen.getByRole('button', { name: 'Lưu các bước thi công' })).toBeEnabled()
    await saveConfig()

    await waitFor(() => expect(saveLayoutStages).toHaveBeenCalledTimes(1))
    expect((saveLayoutStages.mock.calls[0][2] as { weight: number }[]).map((s) => s.weight)).toEqual([
      0.33333, 0.33333, 0.33333,
    ])
  })

  it('disables save when the weights are a whole storable step away from 1', async () => {
    // 0.6 + 0.39998 is 0.99998: two units at scale 5, comfortably past
    // STAGE_WEIGHT_EPSILON. Widening the epsilon to absorb the clamp's own
    // residual must not have turned the Σ = 1 rule into a suggestion.
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    const weight = await screen.findByDisplayValue('0,4')
    await userEvent.clear(weight)
    await userEvent.type(weight, '0,39998')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Lưu các bước thi công' })).toBeDisabled(),
    )
  })

  it('removes a stage', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Coat 2')
    await userEvent.click(screen.getAllByRole('button', { name: 'Xoá' })[1])
    expect(screen.queryByDisplayValue('Coat 2')).toBeNull()
  })

  it('renumbers seq contiguously after removing a middle stage', async () => {
    // A 2-row fixture can't expose a broken renumber(): its sole survivor is
    // already seq 1 whether or not renumber ran. Only removing the middle of
    // three rows leaves a detectable gap (1, 3) if renumber were dropped.
    listLayoutStages.mockResolvedValue([
      { id: 's1', seq: 1, name: 'First', color: '#111111', weight: 0.5 },
      { id: 's2', seq: 2, name: 'Middle', color: '#222222', weight: 0.3 },
      { id: 's3', seq: 3, name: 'Last', color: '#333333', weight: 0.2 },
    ])
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Middle')

    await userEvent.click(screen.getAllByRole('button', { name: 'Xoá' })[1])

    // 1,2,3 minus the middle must become 1,2 -- not 1,3. Cumulative progress
    // reads stages by seq, so a gap silently corrupts every percentage.
    expect(screen.queryByDisplayValue('Middle')).toBeNull()
    expect(screen.getByTestId('seq-0')).toHaveTextContent('1')
    expect(screen.getByTestId('seq-1')).toHaveTextContent('2')
  })

  it('refuses to remove the last remaining stage', async () => {
    listLayoutStages.mockResolvedValue([
      { id: 's1', seq: 1, name: 'Only', color: '#000000', weight: 1 },
    ])
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Only')
    // A project with no stages has no defined progress at all.
    expect(screen.getByRole('button', { name: 'Xoá' })).toBeDisabled()
  })

  it('renumbers seq contiguously after a drag', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Coat 2')
    dragRow(1, 0)

    const names = screen.getAllByLabelText('Tên bước').map((i) => (i as HTMLInputElement).value)
    expect(names).toEqual(['Coat 2', 'Blast + Coat 1'])
    // Cumulative progress reads stages by seq, so gaps or ties would corrupt it.
    const seqs = screen.getAllByText(/^[12]$/).filter((n) => n.closest('[data-testid="key-facts"]') === null)
    expect(seqs.map((n) => n.textContent)).toEqual(['1', '2'])
  })

  it('refuses to save two stages under one name or one colour', async () => {
    // A name and a colour are how a stage is recognised, and by two different
    // people: the admin reads the name in the report, the GS reads the colour
    // off the drawing and nothing else. Two stages sharing either make a deck
    // that cannot be read back, and no error afterwards would say which of the
    // two a given bay is at.
    listLayoutStages.mockResolvedValue([
      { id: 's1', seq: 1, name: 'Coat 1', color: '#1677ff', weight: 0.5 },
      { id: 's2', seq: 2, name: 'Coat 2', color: '#52c41a', weight: 0.5 },
    ])
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Coat 1')

    const second = screen.getAllByLabelText('Tên bước')[1]
    await userEvent.clear(second)
    await userEvent.type(second, 'coat 1 ')

    expect(await screen.findByText('Hai bước đang trùng nhau')).toBeInTheDocument()
    // The clash itself, not why it matters: STG-R2 states the rule (CPY-01).
    expect(screen.getByText(/^Trùng tên: .+\.$/)).toBeInTheDocument()
    expect(screen.queryByText(/GS nhận ra lớp sơn bằng màu/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Lưu các bước thi công' })).toBeDisabled()
    expect(saveLayoutStages).not.toHaveBeenCalled()
  })

  it('reorders the stages when one is dragged onto another', async () => {
    // Top to bottom is innermost to outermost: the order the GS ticks them in
    // and the order cumulative progress reads them in. Renumbering seq from the
    // list's own order is what makes the drag mean anything.
    listLayoutStages.mockResolvedValue([
      { id: 's1', seq: 1, name: 'Coat 1', color: '#1677ff', weight: 0.5 },
      { id: 's2', seq: 2, name: 'Coat 2', color: '#52c41a', weight: 0.5 },
    ])
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Coat 1')

    const rows = document.querySelectorAll('.ant-table-tbody .ant-table-row')
    fireEvent.dragStart(rows[1])
    fireEvent.dragOver(rows[0])
    fireEvent.drop(rows[0])

    // Coat 2 is now first, and carries seq 1 with it.
    await waitFor(() => expect(screen.getAllByRole('textbox')[0]).toHaveValue('Coat 2'))
    expect(screen.getByTestId('seq-0')).toHaveTextContent('1')
    expect(screen.getByTestId('seq-1')).toHaveTextContent('2')
  })
})

describe('StageConfigPanel with no coats declared yet', () => {
  beforeEach(() => {
    listLayoutStages.mockResolvedValue([])
  })

  it('says the deck has no coats, rather than showing an empty table', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    expect(await screen.findByText('Sàn này chưa có bước nào')).toBeInTheDocument()
  })

  it('holds the save shut, because a deck with no coats reports 0% for ever', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByText('Sàn này chưa có bước nào')
    expect(screen.getByRole('button', { name: 'Lưu các bước thi công' })).toBeDisabled()
    // And it says what to do about it, once: the empty state carries the step,
    // and the caption under the weight bar no longer repeats it (CPY-01).
    expect(screen.getByText('Thêm bước, đặt màu và trọng số.')).toBeInTheDocument()
    expect(screen.queryByText(/Thêm ít nhất một lớp sơn/)).toBeNull()
    expect(screen.queryByText(/Mỗi sàn khai báo lớp sơn/)).toBeNull()
  })

  it('opens the way in, so an empty deck is not a dead end', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByText('Sàn này chưa có bước nào')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bước' }))
    expect(await screen.findByLabelText('Tên bước')).toBeInTheDocument()
  })
})

describe('StageConfigPanel hex field', () => {
  it('saves a colour typed as hex, so the swatch is not the only way in', async () => {
    // The native swatch cannot be driven by keyboard, cannot be read back over
    // the phone, and cannot be pasted out of a paint spec. The hex beside it is
    // the field an admin actually uses when the colour arrives as text.
    saveLayoutStages.mockResolvedValue(undefined)
    const user = userEvent.setup()
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    const hex = await screen.findByLabelText('Mã màu · Blast + Coat 1')
    await user.clear(hex)
    await user.type(hex, '#123ABC')
    await saveConfig()

    await waitFor(() => expect(saveLayoutStages).toHaveBeenCalledTimes(1))
    expect(saveLayoutStages.mock.calls[0][2][0].color).toBe('#123abc')
  })

  it('holds the save shut on a half-typed hex rather than storing the old colour', async () => {
    // Storing the previous colour on an unfinished keystroke is the failure
    // that costs an afternoon: the admin types, saves, sees no error, and the
    // drawing keeps the colour they thought they had just replaced.
    const user = userEvent.setup()
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    const hex = await screen.findByLabelText('Mã màu · Blast + Coat 1')
    await user.clear(hex)
    await user.type(hex, '#12')

    // The keystrokes stay on screen -- a field that erases what you type reads
    // as broken -- but they are marked invalid and the save is locked.
    expect(hex).toHaveValue('#12')
    expect(hex).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: 'Lưu các bước thi công' })).toBeDisabled()
    expect(saveLayoutStages).not.toHaveBeenCalled()
  })

  it('reopens the save once the hex is complete again', async () => {
    const user = userEvent.setup()
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    const hex = await screen.findByLabelText('Mã màu · Blast + Coat 1')
    await user.clear(hex)
    await user.type(hex, '#12')
    expect(screen.getByRole('button', { name: 'Lưu các bước thi công' })).toBeDisabled()
    await user.type(hex, '3abc')
    expect(screen.getByRole('button', { name: 'Lưu các bước thi công' })).toBeEnabled()
  })
})

describe('StageConfigPanel — explanatory copy (CPY-01)', () => {
  it('explains the drag on the Thứ tự header while editing, not in a line beside Thêm bước', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Blast + Coat 1')
    const tip = screen.getByRole('img', { name: 'Kéo hàng để đổi thứ tự' })
    expect(tip.closest('th')).toHaveTextContent(/^Thứ tự$/)
    expect(screen.queryByText(/Kéo hàng để đổi thứ tự ·/)).toBeNull()
  })

  it('has no drag tooltip when the panel is read-only', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" editable={false} />)
    await screen.findByText('Blast + Coat 1')
    expect(screen.queryByRole('img', { name: 'Kéo hàng để đổi thứ tự' })).toBeNull()
  })

  it('asks before an ordinary save with the list alone, no paragraph restating the scope', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Blast + Coat 1')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu các bước thi công' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Cấu hình này chỉ áp cho sàn đang mở:')).toBeInTheDocument()
    expect(within(dialog).queryByText(/Mọi phần trăm tiến độ của sàn này tính lại/)).toBeNull()
  })

  it('states the coat-delete rule in the same words as the delete dialog (CPY-05)', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Blast + Coat 1')
    await userEvent.click(screen.getByRole('button', { name: /Quy tắc áp dụng/ }))
    expect(screen.getByText(STAGE_DELETE_EFFECT)).toBeInTheDocument()
  })

  it('states its rules as helper text, the no-clash rule without the reason after it (RUL-01)', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Blast + Coat 1')
    await userEvent.click(screen.getByRole('button', { name: /Quy tắc áp dụng/ }))
    expect(ruleTexts()).toEqual([
      'Lưu được khi tổng trọng số các bước bằng 1.',
      'Lưu được khi không có hai bước trùng tên hoặc trùng màu.',
      'Cấu hình chỉ áp cho sàn đang mở.',
      'Xoá một bước đưa các ô đang ở bước đó về “Chưa bắt đầu” và xoá zone, kế hoạch KPI của bước, còn lịch sử cập nhật giữ nguyên.',
    ])
    expectHelperText(ruleTexts())
  })
})

describe('StageConfigPanel: the work select in its header (M7)', () => {
  it('puts a work select handed to it in its own header, beside the sum', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" workSelect={<button type="button">chọn công việc</button>} />)
    await screen.findByDisplayValue('Blast + Coat 1')
    const header = screen.getByRole('heading', { name: 'Các bước thi công' }).parentElement as HTMLElement
    expect(within(header).getByRole('button', { name: 'chọn công việc' })).toBeInTheDocument()
  })
})

describe('StageConfigPanel weight bar', () => {
  it('gives each stage a band as wide as its own weight, in its own colour', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Blast + Coat 1')

    expect(screen.getByTestId('weight-bar-s1')).toHaveStyle({
      width: '60.0000%',
      background: '#fadb14',
    })
    expect(screen.getByTestId('weight-bar-s2')).toHaveStyle({ width: '40.0000%' })
  })

  it('leaves the track visibly short when the weights do not reach 1', async () => {
    listLayoutStages.mockResolvedValue([
      { id: 's1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 0.6 },
      { id: 's2', seq: 2, name: 'Coat 2', color: '#bfbfbf', weight: 0.1 },
    ])
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Blast + Coat 1')

    // 70% of a track that is 1 by construction. This is the whole reason the
    // bar replaced a sentence: a gap at the end of the track is seen, where
    // "0,7000" has to be read and compared against a number that is not there.
    expect(screen.getByTestId('weight-bar-s1')).toHaveStyle({ width: '60.0000%' })
    expect(screen.getByTestId('weight-bar-s2')).toHaveStyle({ width: '10.0000%' })
    // The one sum, the fact, amber while it is not 1 (M5, HLT-01).
    expect(screen.getAllByText('0,70')).toHaveLength(1)
    expect(screen.getAllByTestId('key-fact')[1]).toHaveStyle({ color: palette.warning })
    // The validation hint, without the rationale after it (CPY-01).
    expect(screen.getByText('Tổng trọng số các bước phải bằng 1; hiện tại 0,70.')).toBeInTheDocument()
  })

  it('says nothing under a balanced bar: the summary already reads tổng 1,00 (CPY-01)', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Blast + Coat 1')
    expect(screen.queryByText(/Dải lấp đầy khung/)).toBeNull()
    expect(screen.queryByText(/Tổng trọng số các bước phải bằng 1/)).toBeNull()
  })

  it('clamps a band to the track rather than letting it overflow', async () => {
    // A weight above 1 is reachable by typing. An unclamped band pushes the
    // bands beside it out of the track, so the one stage that is wrong makes
    // every other stage look wrong too.
    listLayoutStages.mockResolvedValue([
      { id: 's1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 1 },
      { id: 's2', seq: 2, name: 'Coat 2', color: '#bfbfbf', weight: 0.4 },
    ])
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Blast + Coat 1')

    expect(screen.getByTestId('weight-bar-s1')).toHaveStyle({ width: '100.0000%' })
  })
})

describe('StageConfigPanel — one control height per row (CTL-01)', () => {
  it('stands the name, colour and weight fields and the row actions at the theme height (CTL-02)', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    const hex = await screen.findByLabelText('Mã màu · Blast + Coat 1')
    expectOneHeight(hex.closest('tr') as HTMLElement)
  })
})

describe('StageConfigPanel — the read-only colour (CLR-01)', () => {
  it('shows a coat\'s colour as a plain circle, no frame and no shadow', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" editable={false} />)
    const swatch = await screen.findByLabelText('Màu của Blast + Coat 1')
    expect(swatch).toHaveStyle({ borderRadius: '50%' })
    expect(swatch.style.boxShadow).toBe('')
    expect(swatch.style.width).toBe(swatch.style.height)
  })

  it('lines the circles up down the column: one fixed-width block per row, circle first, hex in monospace (AD7)', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" editable={false} />)
    await screen.findByLabelText('Màu của Blast + Coat 1')
    const blocks = screen.getAllByTestId('swatch-code')
    expect(blocks.length).toBeGreaterThan(1)
    const widths = new Set(blocks.map((b) => b.style.width))
    expect(widths.size).toBe(1)
    expect([...widths][0]).toMatch(/px$/)
    for (const block of blocks) {
      expect(block).toHaveStyle({ display: 'inline-flex', justifyContent: 'flex-start' })
      // Circle first, so its left edge is the block's: one x on every row.
      expect(block.firstElementChild).toHaveAttribute('aria-label', expect.stringMatching(/^Màu của /))
      expect(block.lastElementChild).toHaveStyle({ fontVariantNumeric: 'tabular-nums' })
      expect((block.lastElementChild as HTMLElement).style.fontFamily).toMatch(/monospace/)
    }
  })
})

describe('StageConfigPanel — alignment (UI-03)', () => {
  it('draws no action or handle column in view mode, where both would be empty (R3)', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" editable={false} />)
    await screen.findByText('Blast + Coat 1')
    expect(screen.queryByRole('columnheader', { name: 'Thao tác' })).toBeNull()
    expect(screen.queryByRole('columnheader', { name: 'Kéo để sắp xếp' })).toBeNull()
  })

  it('names its action column Thao tác and its drag handle column for a screen reader (M20)', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Blast + Coat 1')
    expect(screen.getByRole('columnheader', { name: 'Thao tác' })).toBeInTheDocument()
    const handle = screen.getByRole('columnheader', { name: 'Kéo để sắp xếp' })
    expect(within(handle).getByText('Kéo để sắp xếp')).toHaveStyle({ position: 'absolute', width: '1px' })
  })

  it('keeps the coat name left and centres the colour picker itself, not only the cell text', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    const hex = await screen.findByLabelText('Mã màu · Blast + Coat 1')
    expectLeft(screen.getByRole('columnheader', { name: 'Tên bước' }))
    // Thứ tự's name carries its (?) while editing, hence the prefix match.
    for (const label of [/^Thứ tự/, 'Màu', 'Trọng số']) {
      expect(screen.getByRole('columnheader', { name: label })).toHaveStyle({ textAlign: 'center' })
    }
    // The swatch and the hex sit in a flex box, which `text-align` on the
    // cell does not move: it has to centre its own items.
    const colourCell = hex.closest('td') as HTMLElement
    expect(colourCell).toHaveStyle({ textAlign: 'center' })
    expect(colourCell.firstElementChild).toHaveStyle({ justifyContent: 'center' })
  })
})

describe('StageConfigPanel: a draft belongs to the drawing it was loaded for (0065)', () => {
  const L2 = [{ id: 't1', seq: 1, name: 'Phun bi', color: '#722ed1', weight: 1 }]
  const byLayout = (stages: Record<string, unknown[]>) =>
    listLayoutStages.mockImplementation((_w: string, l: string) => Promise.resolve(stages[l]))
  const L1 = [
    { id: 's1', seq: 1, name: 'Blast + Coat 1', color: '#fadb14', weight: 0.6 },
    { id: 's2', seq: 2, name: 'Coat 2', color: '#bfbfbf', weight: 0.4 },
  ]

  it('never saves one drawing\'s draft to another, even without a key', async () => {
    byLayout({ L1, L2 })
    const { rerender } = renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    const name = await screen.findByDisplayValue('Coat 2')
    await userEvent.type(name, ' mới')
    rerender(<AntApp><StageConfigPanel workId="w1" layoutId="L2" /></AntApp>)
    await waitFor(() => expect(listLayoutStages).toHaveBeenLastCalledWith('w1', 'L2'))

    await userEvent.click(screen.getByRole('button', { name: 'Lưu các bước thi công' }))
    expect(await screen.findByText(/thuộc bản vẽ khác/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(saveLayoutStages).not.toHaveBeenCalled()
  })

  it('refuses when only the work changed under the draft', async () => {
    byLayout({ L1 })
    const { rerender } = renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await userEvent.type(await screen.findByDisplayValue('Coat 2'), ' mới')
    rerender(<AntApp><StageConfigPanel workId="w2" layoutId="L1" /></AntApp>)
    await userEvent.click(screen.getByRole('button', { name: 'Lưu các bước thi công' }))
    expect(await screen.findByText(/thuộc bản vẽ khác/)).toBeInTheDocument()
    expect(saveLayoutStages).not.toHaveBeenCalled()
  })

  it('follows the drawing when nothing is unsaved, and saves to it', async () => {
    byLayout({ L1, L2 })
    saveLayoutStages.mockResolvedValue(undefined)
    const { rerender } = renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Coat 2')
    rerender(<AntApp><StageConfigPanel workId="w1" layoutId="L2" /></AntApp>)
    await screen.findByDisplayValue('Phun bi')
    await saveConfig()
    await waitFor(() => expect(saveLayoutStages).toHaveBeenCalledWith('w1', 'L2', L2))
  })

  it('refuses a draft typed before its drawing\'s steps were read', async () => {
    // The read never lands: what is on the server is unknown, so a save could delete it all.
    listLayoutStages.mockReturnValue(new Promise(() => {}))
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await userEvent.click(screen.getByRole('button', { name: 'Thêm bước' }))
    const weight = screen.getByDisplayValue('0')
    await userEvent.clear(weight)
    await userEvent.type(weight, '1')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu các bước thi công' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(saveLayoutStages).not.toHaveBeenCalled()
  })

  it('reports whether it holds unsaved steps, a reorder included', async () => {
    saveLayoutStages.mockResolvedValue(undefined)
    const onDirtyChange = vi.fn()
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" onDirtyChange={onDirtyChange} />)
    await screen.findByDisplayValue('Coat 2')
    expect(onDirtyChange).not.toHaveBeenCalledWith(true)
    dragRow(1, 0)
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true))
    await saveConfig()
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false))
  })
})

describe('StageConfigPanel: one drawing of several (A3.2, 0065)', () => {
  const step = (id: string, seq: number, name: string, color: string, weight: number) => ({ id, seq, name, color, weight })
  const LISTS: Record<string, unknown[]> = {
    L1: [step('a1', 1, 'A', '#fadb14', 0.6), step('b1', 2, 'B', '#bfbfbf', 0.4)],
    L2: [step('a2', 1, 'A', '#1677ff', 0.7), step('c2', 2, 'C', '#722ed1', 0.3)],
    L3: [],
  }
  const drawing = {
    name: 'Mặt trên',
    select: <span>chọn bản vẽ</span>,
    others: [{ id: 'L2', name: 'Mặt dưới' }, { id: 'L3', name: 'Lan can' }],
  }
  const COPY = 'Chép từ bản vẽ khác'
  const copyFrom = async (name: string) => {
    await userEvent.click(screen.getByRole('button', { name: COPY }))
    await chooseOption('Bản vẽ nguồn', name)
    await userEvent.click(screen.getByRole('button', { name: 'Chép' }))
  }

  beforeEach(() => {
    listLayoutStages.mockImplementation((_w: string, l: string) => Promise.resolve(LISTS[l]))
    saveLayoutStages.mockResolvedValue(undefined)
  })

  it('loads the other drawing\'s steps as a draft: a step of the same name keeps its row', async () => {
    const onDirtyChange = vi.fn()
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" drawing={drawing} onDirtyChange={onDirtyChange} />)
    await screen.findByDisplayValue('B')
    await copyFrom('Mặt dưới')

    expect(await screen.findByDisplayValue('C')).toBeInTheDocument()
    expect(screen.queryByDisplayValue('B')).toBeNull()
    expect(listLayoutStages).toHaveBeenCalledWith('w1', 'L2')
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    // A draft: nothing is written before Lưu.
    expect(saveLayoutStages).not.toHaveBeenCalled()

    // The existing removal warning, about this drawing's own step.
    await userEvent.click(screen.getByRole('button', { name: 'Lưu các bước thi công' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Các bước dưới đây bị xoá vĩnh viễn khỏi bản vẽ «Mặt trên»:')).toBeInTheDocument()
    expect(within(dialog).getByText('B')).toBeInTheDocument()
    expect(within(dialog).queryByText('A')).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vẫn lưu' }))
    await waitFor(() => expect(saveLayoutStages).toHaveBeenCalledTimes(1))
    const [work, layout, stages] = saveLayoutStages.mock.calls[0] as [string, string, { id: string; name: string }[]]
    expect([work, layout]).toEqual(['w1', 'L1'])
    expect(stages).toMatchObject([
      { id: 'a1', seq: 1, name: 'A', color: '#1677ff', weight: 0.7 },
      { seq: 2, name: 'C', color: '#722ed1', weight: 0.3 },
    ])
    // A step new to this drawing is a new row, never the other drawing's.
    expect(['a1', 'b1', 'a2', 'c2']).not.toContain(stages[1].id)
  })

  it('keeps the row of a step whose removal is not saved yet', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" drawing={drawing} />)
    await screen.findByDisplayValue('B')
    await userEvent.click(screen.getAllByRole('button', { name: 'Xoá' })[0])
    expect(screen.queryByDisplayValue('A')).toBeNull()
    await copyFrom('Mặt dưới')
    await screen.findByDisplayValue('C')
    await saveConfig()
    await waitFor(() => expect(saveLayoutStages).toHaveBeenCalled())
    expect((saveLayoutStages.mock.calls[0][2] as { id: string }[])[0].id).toBe('a1')
  })

  it('says so when the chosen drawing has no step, or cannot be read, and changes nothing', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" drawing={drawing} />)
    await screen.findByDisplayValue('B')
    await copyFrom('Lan can')
    expect(await screen.findByText('Bản vẽ «Lan can» chưa có bước nào')).toBeInTheDocument()

    listLayoutStages.mockRejectedValue(new Error('mất mạng'))
    await chooseOption('Bản vẽ nguồn', 'Mặt dưới')
    // antd leaves the spinner's name on the button under jsdom.
    await userEvent.click(screen.getByRole('button', { name: /Chép$/ }))
    expect(await screen.findByText('mất mạng')).toBeInTheDocument()
    expect(screen.getByDisplayValue('B')).toBeInTheDocument()
  })

  it('matches against the list just saved while its re-read is still on the way', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" drawing={drawing} />)
    await userEvent.type(await screen.findByDisplayValue('B'), '2')
    await userEvent.clear(screen.getByDisplayValue('B2'))
    await userEvent.type(screen.getByDisplayValue(''), 'C')
    // The first read after the save never lands; the checks before each save do.
    let refreshed = false
    listLayoutStages.mockImplementation((_w: string, l: string) => {
      if (l !== 'L1') return Promise.resolve(LISTS[l])
      const saved = saveLayoutStages.mock.calls[0]?.[2]
      if (saved === undefined) return Promise.resolve(LISTS.L1)
      if (refreshed) return Promise.resolve(saved)
      refreshed = true
      return new Promise(() => {})
    })
    await saveConfig()
    await waitFor(() => expect(saveLayoutStages).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // «B» is «C» in the database now, on the same row: the copy must keep it.
    await copyFrom('Mặt dưới')
    await screen.findByDisplayValue('0,7')
    await saveConfig()
    await waitFor(() => expect(saveLayoutStages).toHaveBeenCalledTimes(2))
    expect((saveLayoutStages.mock.calls[1][2] as { id: string }[]).map((s) => s.id)).toEqual(['a1', 'b1'])
  })

  it('speaks of the drawing, not the deck, and carries its select', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" drawing={drawing} />)
    await screen.findByDisplayValue('B')
    expect(screen.getByText('chọn bản vẽ')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Quy tắc áp dụng/ }))
    expect(ruleTexts()).toContain('Cấu hình chỉ áp cho bản vẽ đang chọn.')
    await userEvent.click(screen.getByRole('button', { name: 'Lưu các bước thi công' }))
    expect(within(await screen.findByRole('dialog')).getByText('Cấu hình này chỉ áp cho bản vẽ «Mặt trên»:')).toBeInTheDocument()
  })

  it('offers no copy in Xem, nor on a deck with one drawing', async () => {
    const { unmount } = renderApp(<StageConfigPanel workId="w1" layoutId="L1" drawing={drawing} editable={false} />)
    await screen.findByText('B')
    expect(screen.queryByRole('button', { name: COPY })).toBeNull()
    unmount()
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('B')
    expect(screen.queryByRole('button', { name: COPY })).toBeNull()
  })
})

describe('StageConfigPanel: the saved list changed while the panel was open (0065)', () => {
  const step = (id: string, seq: number, name: string, color: string, weight: number) => ({ id, seq, name, color, weight })
  const READ = [step('s1', 1, 'Lót', '#fadb14', 0.6), step('s2', 2, 'Phủ', '#bfbfbf', 0.4)]
  /** Another admin's «Coat 3», with progress on it by now. */
  const WITH_THIRD = [step('s1', 1, 'Lót', '#fadb14', 0.5), step('s2', 2, 'Phủ', '#bfbfbf', 0.4), step('s3', 3, 'Coat 3', '#52c41a', 0.1)]
  const CHANGED = 'Danh sách bước đã thay đổi, tải lại rồi thử lại'
  const pressSave = () => userEvent.click(screen.getByRole('button', { name: /Lưu các bước thi công$/ }))

  beforeEach(() => {
    listLayoutStages.mockResolvedValue(READ)
    saveLayoutStages.mockResolvedValue(undefined)
  })

  it.each([
    ['a step was added', WITH_THIRD],
    ['a step was removed', [step('s1', 1, 'Lót', '#fadb14', 1)]],
    ['a step was renamed', [READ[0], { ...READ[1], name: 'Phủ 2' }]],
    ['a weight moved', [{ ...READ[0], weight: 0.5 }, { ...READ[1], weight: 0.5 }]],
    ['the order changed', [{ ...READ[1], seq: 1 }, { ...READ[0], seq: 2 }]],
  ])('refuses the save when %s, and offers the reload', async (_what, now) => {
    const onDirtyChange = vi.fn()
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" onDirtyChange={onDirtyChange} />)
    await userEvent.type(await screen.findByDisplayValue('Lót'), ' 1')
    listLayoutStages.mockResolvedValue(now)
    await pressSave()
    expect(await screen.findByText(CHANGED)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(saveLayoutStages).not.toHaveBeenCalled()
    // The draft stays until the admin reloads.
    expect(screen.getByDisplayValue('Lót 1')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
    await waitFor(() => expect(screen.queryByDisplayValue('Lót 1')).toBeNull())
    expect(screen.getAllByRole('textbox', { name: 'Tên bước' }).map((i) => (i as HTMLInputElement).value))
      .toEqual([...now].sort((a, b) => a.seq - b.seq).map((s) => s.name))
    expect(screen.queryByText(CHANGED)).toBeNull()
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  })

  it('locks the fields while the reload reads, so nothing typed meanwhile is dropped', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await userEvent.type(await screen.findByDisplayValue('Lót'), ' 1')
    listLayoutStages.mockResolvedValue(WITH_THIRD)
    await pressSave()
    await screen.findByText(CHANGED)
    let answer = () => {}
    listLayoutStages.mockReturnValue(new Promise((r) => { answer = () => r(WITH_THIRD) }))
    await userEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
    for (const field of screen.getAllByRole('textbox', { name: 'Tên lớp sơn' })) expect(field).toBeDisabled()
    await act(async () => { answer() })
    expect(await screen.findByDisplayValue('Coat 3')).toBeEnabled()
  })

  it('reloads once however often «Tải lại» is pressed, and unlocks the fields when the read fails', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Lót')
    listLayoutStages.mockResolvedValue(WITH_THIRD)
    await pressSave()
    await screen.findByText(CHANGED)
    const reads = listLayoutStages.mock.calls.length
    const ends: { answer: () => void; fail: () => void }[] = []
    listLayoutStages.mockImplementation(() => new Promise((resolve, reject) => {
      ends.push({ answer: () => resolve(WITH_THIRD), fail: () => reject(new Error('offline')) })
    }))
    // antd leaves the spinner's name on the button under jsdom.
    const button = screen.getByRole('button', { name: /Tải lại$/ })
    await userEvent.dblClick(button)
    await userEvent.click(button)
    expect(listLayoutStages.mock.calls.length).toBe(reads + 1)
    await act(async () => { ends[0].fail() })
    expect(await screen.findByText('offline')).toBeInTheDocument()
    for (const field of screen.getAllByRole('textbox', { name: 'Tên lớp sơn' })) expect(field).toBeEnabled()
  })

  it('refuses a change made while the dialog was open', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Lót')
    await pressSave()
    const ok = await screen.findByRole('button', { name: 'Lưu' })
    listLayoutStages.mockResolvedValue(WITH_THIRD)
    await userEvent.click(ok)
    expect(await screen.findByText(CHANGED)).toBeInTheDocument()
    expect(saveLayoutStages).not.toHaveBeenCalled()
  })

  it('refuses when the list cannot be read again, keeping the draft', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await userEvent.type(await screen.findByDisplayValue('Lót'), ' 1')
    listLayoutStages.mockRejectedValue(new Error('Failed to fetch'))
    await pressSave()
    expect(await screen.findByText('Chưa kiểm tra được danh sách bước đang lưu. Kiểm tra kết nối rồi thử lại.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(saveLayoutStages).not.toHaveBeenCalled()
    expect(screen.getByDisplayValue('Lót 1')).toBeInTheDocument()
  })

  it('takes the names as the server stored them for the same list', async () => {
    renderApp(<StageConfigPanel workId="w1" layoutId="L1" />)
    await screen.findByDisplayValue('Lót')
    listLayoutStages.mockResolvedValue([
      { ...READ[0], name: ' Lót'.normalize('NFD'), color: '#FADB14' }, { ...READ[1], seq: 5 },
    ])
    await pressSave()
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })
})
