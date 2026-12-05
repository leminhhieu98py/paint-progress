import { PictureOutlined } from '@ant-design/icons'
import { palette } from '../../../theme'
import { useVtSignedUrls } from './useVtSignedUrls'

/** The signed URL with the image's version appended, so a re-uploaded image is not served from the browser's cache. */
function withVersion(url: string, version: string | undefined): string {
  if (version === undefined) return url
  return `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(version)}`
}

/**
 * A material's standard image (Q9), square at `size` px, from the private
 * bucket through a batched signed URL. A material without one -- or one
 * whose URL is still being signed -- shows a placeholder of the same size,
 * named like the image would be. `version` is the material's `updatedAt`.
 * An empty `alt` marks the image as decoration (a thumbnail beside the
 * material's own code and name): hidden from assistive technology.
 */
export function MaterialImage({ path, version, size, alt }: {
  path: string | null
  version?: string
  size: number
  alt: string
}) {
  const urls = useVtSignedUrls([path])
  const url = path === null ? undefined : urls.get(path)
  const radius = size <= 32 ? 4 : 8

  if (url === undefined) {
    return (
      <span
        {...(alt === '' ? { 'aria-hidden': true } : { role: 'img', 'aria-label': alt })}
        style={{
          width: size,
          height: size,
          flex: 'none',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: radius,
          background: palette.bgSubtle,
          border: `1px solid ${palette.borderSplit}`,
          boxSizing: 'border-box',
          color: palette.iconMuted,
          fontSize: Math.max(12, Math.round(size * 0.45)),
        }}
      >
        <PictureOutlined aria-hidden />
      </span>
    )
  }
  return (
    <img
      src={withVersion(url, version)}
      alt={alt}
      width={size}
      height={size}
      loading="lazy"
      style={{ flex: 'none', objectFit: 'cover', borderRadius: radius, background: palette.bgSubtle }}
    />
  )
}
