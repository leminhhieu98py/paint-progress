import { App } from 'antd'
import { useEffect, useSyncExternalStore } from 'react'
import { imageUploadProgress } from '../imports/catalogueImport'

const COUNT = new Intl.NumberFormat('vi-VN')
const PROGRESS_KEY = 'vt-catalogue-images'

export type ModalApi = ReturnType<typeof App.useApp>['modal']

/**
 * While a confirmed catalogue import uploads its images: "Đang tải ảnh N/M",
 * above the import dialog. Used by every screen that offers the catalogue
 * import (Danh mục, Cấu hình > Import lịch sử).
 */
export function useImageUploadProgress(): void {
  const { message } = App.useApp()
  const progress = useSyncExternalStore(imageUploadProgress.subscribe, imageUploadProgress.get, imageUploadProgress.get)
  useEffect(() => {
    if (progress === null) {
      message.destroy(PROGRESS_KEY)
      return
    }
    message.open({
      key: PROGRESS_KEY,
      type: 'loading',
      content: `Đang tải ảnh ${COUNT.format(progress.done)}/${COUNT.format(progress.total)}`,
      duration: 0,
    })
  }, [progress, message])
}

/** The images a catalogue import could not save, one line each; the rows themselves were imported. */
export function showImageFailures(modal: ModalApi, failures: readonly string[]): void {
  if (failures.length === 0) return
  modal.warning({
    title: `${COUNT.format(failures.length)} ảnh chưa lưu được`,
    content: <ul style={{ margin: 0, paddingInlineStart: 20 }}>{failures.map((f) => <li key={f}>{f}</li>)}</ul>,
  })
}
