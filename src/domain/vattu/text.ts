import type { VtProject } from './types'

/**
 * The matching keys of Vật tư text, each the client twin of a database
 * expression so a preview and the server agree on what "the same" means.
 * NFC first: a code typed on one keyboard and pasted from Word on another
 * can spell the same letter in two Unicode forms.
 *
 * The database keys are plain `lower(btrim())`: ASCII spaces trimmed, no
 * NFC. So a client MUST send codes and request numbers to the RPCs already
 * cleaned as `codeKey` cleans them (NFC, trimmed), or a value that matches
 * here could miss there.
 */

/** Material, project and asset codes: `lower(btrim(code))` (B13). */
export function codeKey(s: string): string {
  return s.normalize('NFC').trim().toLowerCase()
}

/** A request number as `vt_requests.number_key`: trimmed, whitespace runs collapsed, case-folded (B15). */
export function requestNumberKey(s: string): string {
  return s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()
}

/** The "NNNN-YYYY-YCDX" head of a request number (B15), upper-cased; null when it has none. */
export function requestPrefix(s: string): string | null {
  const m = /^(\d+-\d{4}-YCDX)/i.exec(s.normalize('NFC').trim())
  return m ? m[1].toUpperCase() : null
}

/** A unit (ĐVT) as the import checks compare it: `lower(btrim(unit))`. */
export function unitKey(s: string): string {
  return s.normalize('NFC').trim().toLowerCase()
}

const compact = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '')

const trailingDigits = (s: string): string => /\d*$/.exec(s)?.[0] ?? ''

function isSubsequence(short: string, long: string): boolean {
  let i = 0
  for (const ch of long) {
    if (i < short.length && ch === short[i]) i += 1
  }
  return i === short.length
}

/**
 * The "Mã dự án lạ" hint (C17): two codes that probably name the same
 * project -- FEM1 ~ FM1, FORMOSA4 ~ F4, BB ~ BB1_CPPTS. Compared on A–Z and
 * 0–9 only, upper-cased; never similar when equal. Similar when one is a
 * prefix of the other, or when they share the first letter and the trailing
 * digits and the shorter is a subsequence of the longer.
 */
export function isSimilarProjectCode(a: string, b: string): boolean {
  const x = compact(a)
  const y = compact(b)
  if (x === '' || y === '' || x === y) return false
  if (x.startsWith(y) || y.startsWith(x)) return true
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  return x[0] === y[0] && trailingDigits(x) === trailingDigits(y) && isSubsequence(short, long)
}

/** The projects whose code is similar to `code`, in the order given. */
export function similarProjects(code: string, projects: VtProject[]): VtProject[] {
  return projects.filter((p) => isSimilarProjectCode(code, p.code))
}
