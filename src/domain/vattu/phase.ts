import type { DayKey, ProjectPhase } from './types'

/**
 * A project's phase from its dates (spec §21 C1), the same rule as
 * `vt_projects()` in 0045: none without a start date; upcoming before it;
 * done after the end day; otherwise (no end, or start ≤ today ≤ end) ongoing.
 */
export function phaseOf(start: DayKey | null, end: DayKey | null, today: DayKey): ProjectPhase | null {
  if (start === null) return null
  if (start > today) return 'upcoming'
  if (end !== null && end < today) return 'done'
  return 'ongoing'
}

export const PHASE_LABEL: Record<ProjectPhase, string> = {
  upcoming: 'Sắp thi công',
  ongoing: 'Đang thi công',
  done: 'Đã thi công',
}

/**
 * The people of a free-text GST field such as "NguyễnĐìnhPhương/HoàngAnhĐức"
 * (B40): split on "/", "," and ";", trimmed, without blanks or repeats.
 */
export function splitManagers(manager: string | null): string[] {
  if (manager === null) return []
  const out: string[] = []
  for (const part of manager.split(/[/,;]/)) {
    const name = part.trim()
    if (name !== '' && !out.includes(name)) out.push(name)
  }
  return out
}
