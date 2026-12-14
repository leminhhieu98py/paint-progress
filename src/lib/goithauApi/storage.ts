import { DRAWINGS_BUCKET } from '../decksApi'
import { supabase } from '../supabase'
import { NO_PERMISSION, chunk } from './shared'

/**
 * The private bucket `goithau` (R-BUCKET, CR-5, 0054): one PNG per drawing at
 * `<packageId>/<drawingId>.png`. Read by whoever reads the package (signed
 * URLs), written and removed by the admin.
 */

export const GOITHAU_BUCKET = 'goithau'

/** The one path `gt_set_drawing_image` and the table check accept. */
export function gtDrawingPath(packageId: string, drawingId: string): string {
  return `${packageId}/${drawingId}.png`
}

const storageError = (error: { message: string }): Error =>
  new Error(/row-level security/i.test(error.message) ? NO_PERMISSION : error.message)

/** Uploads (replacing) a drawing image. */
export async function uploadGtImage(path: string, png: Blob): Promise<void> {
  const { error } = await supabase.storage.from(GOITHAU_BUCKET).upload(path, png, { upsert: true, contentType: 'image/png' })
  if (error) throw storageError(error)
}

/**
 * A Sàn drawing copied into the package (GT-DRW-7): a server-side copy across
 * buckets, and -- when Storage refuses it (its permission rules for a cross-
 * bucket copy are inferred, AB risk 7) -- the same bytes through the browser.
 */
export async function copyDeckImage(deckImagePath: string, toPath: string): Promise<void> {
  const { error } = await supabase.storage
    .from(DRAWINGS_BUCKET)
    .copy(deckImagePath, toPath, { destinationBucket: GOITHAU_BUCKET })
  if (!error) return
  const { data, error: downloadError } = await supabase.storage.from(DRAWINGS_BUCKET).download(deckImagePath)
  if (downloadError || !data) throw storageError(downloadError ?? error)
  await uploadGtImage(toPath, data)
}

/** Signed URLs, one request per 100 distinct paths; a path that cannot be signed is left out. */
export async function gtSignedUrls(paths: string[], expiresIn = 3600): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const batch of chunk([...new Set(paths)])) {
    const { data, error } = await supabase.storage.from(GOITHAU_BUCKET).createSignedUrls(batch, expiresIn)
    if (error) throw new Error(error.message)
    for (const item of data ?? []) {
      if (item.path && item.signedUrl && !item.error) out.set(item.path, item.signedUrl)
    }
  }
  return out
}

/** Removes files in one call; false when Storage refused. Nothing to remove is a success. */
export async function removeGtFiles(paths: string[]): Promise<boolean> {
  if (paths.length === 0) return true
  const { error } = await supabase.storage.from(GOITHAU_BUCKET).remove(paths)
  return !error
}
