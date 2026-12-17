/**
 * «Hạng mục hiển thị» of the manpower entry card (R8-MP-2, contract-rel5
 * §5.2): the leaves a user has hidden in one package, kept in localStorage
 * under `pp:gtMpLeaves:<userId>:<packageId>`. The hidden ones are stored, not
 * the shown ones, so a leaf added later shows by default. Storage that is
 * full, blocked or damaged reads as nothing hidden and never throws.
 */

export const gtMpLeavesKey = (userId: string, packageId: string): string => `pp:gtMpLeaves:${userId}:${packageId}`

export function readHiddenLeaves(userId: string, packageId: string): string[] {
  try {
    const raw = localStorage.getItem(gtMpLeavesKey(userId, packageId))
    if (raw === null) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

export function writeHiddenLeaves(userId: string, packageId: string, hidden: string[]): void {
  try {
    const key = gtMpLeavesKey(userId, packageId)
    if (hidden.length === 0) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(hidden))
  } catch {
    // Not remembered: the choice still holds on screen until the card goes.
  }
}
