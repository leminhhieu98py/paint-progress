import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GT_MSG } from '../../domain/goithau/messages'
import { builder } from '../../test/supabaseBuilder'
import { PIPING_PAGE } from '../pipingApi/shared'
import { listZoneNotes, setItemPcts, setZoneSteps, undoPctEvent, undoZoneEvent } from './progress'
import { NO_PERMISSION } from './shared'

const from = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase', () => ({ supabase: { from, rpc } }))

beforeEach(() => {
  from.mockReset()
  rpc.mockReset()
})

describe('setZoneSteps (GT-UPD-2/3)', () => {
  it('sends one call for every zone and reads the counts', async () => {
    rpc.mockResolvedValue({ data: { changed: 2, skipped: 1, batch_id: 'b1' }, error: null })
    expect(await setZoneSteps({ zoneIds: ['z1', 'z2', 'z3'], stepId: 's2', workDate: '2026-12-14', note: 'xong' }))
      .toEqual({ changed: 2, skipped: 1 })
    expect(rpc).toHaveBeenCalledWith('gt_set_zone_steps', {
      p_zones: ['z1', 'z2', 'z3'], p_step: 's2', p_work_date: '2026-12-14', p_note: 'xong', p_waste_hours: 0, p_waste_reason: null,
    })
  })

  it('sends a move back to not started as p_step null', async () => {
    rpc.mockResolvedValue({ data: { changed: 1, skipped: 0, batch_id: 'b1' }, error: null })
    await setZoneSteps({ zoneIds: ['z1'], stepId: null, workDate: '2026-12-14', note: '' })
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_step: null })
  })

  it('passes the work-date and caller refusals through, maps an English one', async () => {
    const input = { zoneIds: ['z1'], stepId: 's1', workDate: '2026-12-01', note: '' }
    for (const message of [
      'Chỉ được nhập trong 3 ngày gần nhất', 'Zone X1 đã có cập nhật ngày 13/12/2026', 'Không có thay đổi nào để lưu',
    ]) {
      rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message } })
      await expect(setZoneSteps(input)).rejects.toThrow(message)
    }
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Bạn không có quyền cập nhật tiến độ gói thầu này' } })
    await expect(setZoneSteps(input)).rejects.toThrow('Bạn không có quyền cập nhật tiến độ gói thầu này')
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for function gt_set_zone_steps' } })
    await expect(setZoneSteps(input)).rejects.toThrow(NO_PERMISSION)
  })
})

describe('setItemPcts (GT-UPD-5)', () => {
  it('sends every step’s % as snake_case', async () => {
    rpc.mockResolvedValue({ data: { changed: 2, batch_id: 'b2' }, error: null })
    expect(await setItemPcts({
      itemId: 'i1', pcts: [{ stepId: 's1', pct: 80 }, { stepId: 's2', pct: 60.5 }], workDate: '2026-12-14', note: '',
    })).toEqual({ changed: 2 })
    expect(rpc).toHaveBeenCalledWith('gt_set_item_pcts', {
      p_item: 'i1', p_pcts: [{ step_id: 's1', pct: 80 }, { step_id: 's2', pct: 60.5 }], p_work_date: '2026-12-14', p_note: '',
      p_waste_hours: 0, p_waste_reason: null,
    })
  })

  it('passes the R-PCT refusal through', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: '% Lớp 2 không được lớn hơn % Lớp 1' } })
    await expect(setItemPcts({ itemId: 'i1', pcts: [], workDate: '2026-12-14', note: '' })).rejects.toThrow('% Lớp 2 không được lớn hơn % Lớp 1')
  })
})

describe('undo (GT-UPD-7)', () => {
  it('sends the event id to the zone or percent undo', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await undoZoneEvent(17)
    await undoPctEvent(4)
    expect(rpc.mock.calls).toEqual([['gt_undo_zone_event', { p_event: 17 }], ['gt_undo_pct_event', { p_event: 4 }]])
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Chỉ hoàn tác được lần cập nhật gần nhất của zone' } })
    await expect(undoZoneEvent(16)).rejects.toThrow('Chỉ hoàn tác được lần cập nhật gần nhất của zone')
  })
})

describe('listZoneNotes', () => {
  const row = {
    id: 5, package_id: 'p', zone_id: 'z1', zone_code: 'Z1', item_id: 'i', batch_id: 'b', from_step_id: 's1', to_step_id: 's2',
    from_step_name: 'Lớp 1', to_step_name: 'Lớp 2', from_seq: 1, to_seq: 2, area_m2: 10, work_date: '2026-12-10',
    note: 'Bong tróc', created_at: '2026-12-10T03:00:00Z', created_by: 'u1', created_by_name: 'Thợ', undone_at: null, undone_by_name: null,
  }

  it('reads the zone’s events with a note, newest first, as CellNotes', async () => {
    const b = builder({ data: [row] })
    from.mockReturnValue(b)
    expect(await listZoneNotes('z1')).toEqual([{
      id: 5, at: '2026-12-10T03:00:00Z', stageName: 'Lớp 2', note: 'Bong tróc', byName: 'Thợ', byUsername: null, workName: null,
      byId: 'u1', reportNote: null, reportHidden: false, reportEditedByName: null, reportEditedAt: null,
    }])
    expect(from).toHaveBeenCalledWith('gt_zone_events')
    expect(b.eq).toHaveBeenCalledWith('zone_id', 'z1')
    expect(b.neq).toHaveBeenCalledWith('note', '')
    expect(b.order).toHaveBeenCalledWith('id', { ascending: false })
    expect(b.range).toHaveBeenCalledWith(0, PIPING_PAGE - 1)
  })
})

describe('waste on progress entry (R8-WASTE, contract-rel5 §3.2)', () => {
  it('sends the waste hours and reason of a zone save', async () => {
    rpc.mockResolvedValue({ data: { changed: 3, skipped: 0, batch_id: 'b1' }, error: null })
    await setZoneSteps({ zoneIds: ['z1', 'z2', 'z3'], stepId: 's1', workDate: '2026-12-14', note: '', wasteHours: 1, wasteReason: 'Mưa' })
    expect(rpc).toHaveBeenCalledWith('gt_set_zone_steps', {
      p_zones: ['z1', 'z2', 'z3'], p_step: 's1', p_work_date: '2026-12-14', p_note: '', p_waste_hours: 1, p_waste_reason: 'Mưa',
    })
  })

  it('sends the waste hours and reason of a percent save', async () => {
    rpc.mockResolvedValue({ data: { changed: 1, batch_id: 'b2' }, error: null })
    await setItemPcts({ itemId: 'i1', pcts: [{ stepId: 's1', pct: 10 }], workDate: '2026-12-14', note: '', wasteHours: 2.5, wasteReason: 'Chờ vật tư' })
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_waste_hours: 2.5, p_waste_reason: 'Chờ vật tư' })
  })

  it('passes the waste refusals through', async () => {
    const input = { zoneIds: ['z1'], stepId: 's1', workDate: '2026-12-14', note: '', wasteHours: 1, wasteReason: null }
    for (const message of [GT_MSG.wasteHoursRange, GT_MSG.wasteReason, GT_MSG.wasteReasonTooLong]) {
      rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message } })
      await expect(setZoneSteps(input)).rejects.toThrow(message)
      await expect(setItemPcts({ itemId: 'i1', pcts: [], workDate: '2026-12-14', note: '', wasteHours: 1, wasteReason: null }))
        .rejects.toThrow(message)
    }
    expect(GT_MSG.wasteReasonTooLong).toBe('Lý do hao phí tối đa 200 ký tự')
  })
})
