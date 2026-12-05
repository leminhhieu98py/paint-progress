/**
 * The text order of Vật tư lists: Vietnamese collation, numeric ("VT2"
 * before "VT10"), case- and tone-blind. One collator, built once.
 */
const collator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' })

export function compareVt(a: string, b: string): number {
  return collator.compare(a, b)
}
