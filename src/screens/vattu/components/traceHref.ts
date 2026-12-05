import { APP_BASE_PATH } from '../../../config'

/**
 * A link into Truy xuất (TRC-5, contract §5.1) by what a person reads:
 * `?code=` a material code, `?code=&batch=` a batch (its number is unique
 * only per material), `?project=` a project code, `?asset=` a Mã quản lý.
 */
export interface TraceLinkTo { code?: string; project?: string; batch?: string; asset?: string }

export function traceHref(to: TraceLinkTo): string {
  const params = new URLSearchParams()
  for (const k of ['batch', 'asset', 'project', 'code'] as const) {
    const v = to[k]
    if (v !== undefined) params.set(k, v)
  }
  return `${APP_BASE_PATH}/vat-tu/truy-xuat?${params.toString()}`
}
