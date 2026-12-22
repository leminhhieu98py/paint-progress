import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MeshShortcutsLegend } from './MeshShortcutsLegend'

/** Label and text of every row, in order, as the bordered Descriptions lays them out. */
const rows = () => {
  const labels = [...document.querySelectorAll('.ant-descriptions-item-label')].map((n) => n.textContent)
  const texts = [...document.querySelectorAll('.ant-descriptions-item-content')].map((n) => n.textContent)
  return labels.map((label, i) => [label, texts[i]])
}

describe('MeshShortcutsLegend', () => {
  it('lists the deck editor\'s keys in its words when told nothing', () => {
    render(<MeshShortcutsLegend />)
    expect(screen.getByText('Phím tắt')).toBeInTheDocument()
    expect(rows()).toEqual([
      ['Esc', 'Bỏ chọn'],
      ['Ctrl/Cmd + bấm ô', 'Chọn thêm từng ô'],
      ['Shift + kéo chuột', 'Quét chọn cả mảng ô'],
      ['Ctrl/Cmd + A', 'Chọn tất cả'],
      ['I', 'Bật/tắt vẽ ô chữ nhật (con trỏ đổi thành dấu +)'],
      ['P', 'Bật/tắt vẽ tự do từng điểm'],
      ['Enter', 'Khép hình đang vẽ tự do'],
      ['Backspace / Esc khi đang vẽ tự do', 'Bỏ điểm cuối / bỏ cả hình'],
      ['Giữ Alt khi vẽ', 'Đảo «Hút cạnh»'],
      ['M', 'Gộp các ô đang chọn'],
      ['Delete / Backspace', 'Xoá ô đang chọn (chưa lưu)'],
      ['Ctrl/Cmd + Z', 'Hoàn tác'],
      ['Ctrl/Cmd + Shift + Z', 'Làm lại'],
      ['Ctrl/Cmd + S', 'Lưu bản vẽ'],
    ])
  })

  it('names what is being edited and what the save does, where the caller says', () => {
    render(<MeshShortcutsLegend noun="vùng" saveLabel="Lưu vùng" />)
    expect(rows()).toEqual([
      ['Esc', 'Bỏ chọn'],
      ['Ctrl/Cmd + bấm vùng', 'Chọn thêm từng vùng'],
      ['Shift + kéo chuột', 'Quét chọn cả mảng vùng'],
      ['Ctrl/Cmd + A', 'Chọn tất cả'],
      ['I', 'Bật/tắt vẽ vùng chữ nhật (con trỏ đổi thành dấu +)'],
      ['P', 'Bật/tắt vẽ tự do từng điểm'],
      ['Enter', 'Khép hình đang vẽ tự do'],
      ['Backspace / Esc khi đang vẽ tự do', 'Bỏ điểm cuối / bỏ cả hình'],
      ['Giữ Alt khi vẽ', 'Đảo «Hút cạnh»'],
      ['M', 'Gộp các vùng đang chọn'],
      ['Delete / Backspace', 'Xoá vùng đang chọn (chưa lưu)'],
      ['Ctrl/Cmd + Z', 'Hoàn tác'],
      ['Ctrl/Cmd + Shift + Z', 'Làm lại'],
      ['Ctrl/Cmd + S', 'Lưu vùng'],
    ])
  })
})
