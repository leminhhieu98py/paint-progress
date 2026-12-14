import type { StepDraft } from './types'

/** The steps a new leaf starts with: the five coats of a paint package (Σ = 1). */
export const DEFAULT_STEPS: StepDraft[] = [
  { id: null, name: 'Lớp 1', weight: 0.25, color: '#fadb14' },
  { id: null, name: 'Lớp 2', weight: 0.15, color: '#bfbfbf' },
  { id: null, name: 'Lớp 3', weight: 0.35, color: '#52c41a' },
  { id: null, name: 'Lớp 4', weight: 0.15, color: '#1677ff' },
  { id: null, name: 'Final', weight: 0.1, color: '#722ed1' },
]
