import { Descriptions } from 'antd'

/**
 * What every key of a mesh editor does (useMeshShortcuts), so the admin does
 * not have to be told.
 *
 * `noun` names what is being edited -- "ô" on a deck, a zone elsewhere -- and
 * `saveLabel` what Cmd+S writes. The defaults are the deck editor's words.
 */
export function MeshShortcutsLegend({
  noun = 'ô',
  saveLabel = 'Lưu bản vẽ',
}: {
  noun?: string
  saveLabel?: string
}) {
  return (
    <Descriptions
      size="small"
      column={2}
      bordered
      title="Phím tắt"
      items={[
        { key: 'esc', label: 'Esc', children: 'Bỏ chọn' },
        { key: 'click', label: `Ctrl/Cmd + bấm ${noun}`, children: `Chọn thêm từng ${noun}` },
        { key: 'band', label: 'Shift + kéo chuột', children: `Quét chọn cả mảng ${noun}` },
        { key: 'all', label: 'Ctrl/Cmd + A', children: 'Chọn tất cả' },
        { key: 'draw', label: 'I', children: `Bật/tắt vẽ ${noun} chữ nhật (con trỏ đổi thành dấu +)` },
        { key: 'free', label: 'P', children: 'Bật/tắt vẽ tự do từng điểm' },
        { key: 'close', label: 'Enter', children: 'Khép hình đang vẽ tự do' },
        { key: 'point', label: 'Backspace / Esc khi đang vẽ tự do', children: 'Bỏ điểm cuối / bỏ cả hình' },
        { key: 'snap', label: 'Giữ Alt khi vẽ', children: 'Đảo «Hút cạnh»' },
        { key: 'merge', label: 'M', children: `Gộp các ${noun} đang chọn` },
        { key: 'del', label: 'Delete / Backspace', children: `Xoá ${noun} đang chọn (chưa lưu)` },
        { key: 'undo', label: 'Ctrl/Cmd + Z', children: 'Hoàn tác' },
        { key: 'redo', label: 'Ctrl/Cmd + Shift + Z', children: 'Làm lại' },
        { key: 'save', label: 'Ctrl/Cmd + S', children: saveLabel },
      ]}
    />
  )
}
