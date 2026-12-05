import { supabase } from '../supabase'
import { NO_PERMISSION } from './shared'

/**
 * The private bucket `vattu` (B43, 0045): material images under
 * `materials/`, repair slips under `repairs/`. Everyone who reads Vật tư
 * reads it through signed URLs; the folder decides who writes.
 */

export const VATTU_BUCKET = 'vattu'

/** The one image of a material; the policy and `vt_set_material_images` both expect this path. */
export function materialImagePath(id: string): string {
  return `materials/${id}.jpg`
}

/** The repair file of a return (`vt_set_return_file` checks the prefix). */
export function repairFilePath(returnId: string, ext: 'pdf' | 'jpg' | 'png' | 'webp'): string {
  return `repairs/${returnId}.${ext}`
}

/** Uploads (replacing) a file. A policy refusal reads as the app's no-right message. */
export async function uploadVattuFile(path: string, file: Blob, contentType: string): Promise<void> {
  const { error } = await supabase.storage.from(VATTU_BUCKET).upload(path, file, { upsert: true, contentType })
  if (error) throw new Error(/row-level security/i.test(error.message) ? NO_PERMISSION : error.message)
}

/** Storage signs at most this many paths per request. */
const SIGN_BATCH = 100

/**
 * Signed URLs for a page of images: one request per 100 distinct paths.
 * A path that cannot be signed (no file) is left out of the map; the caller
 * shows no image.
 */
export async function vattuSignedUrls(paths: string[], expiresIn = 3600): Promise<Map<string, string>> {
  const unique = [...new Set(paths)]
  const out = new Map<string, string>()
  for (let i = 0; i < unique.length; i += SIGN_BATCH) {
    const { data, error } = await supabase.storage.from(VATTU_BUCKET).createSignedUrls(unique.slice(i, i + SIGN_BATCH), expiresIn)
    if (error) throw new Error(error.message)
    for (const item of data ?? []) {
      if (item.path && item.signedUrl && !item.error) out.set(item.path, item.signedUrl)
    }
  }
  return out
}
