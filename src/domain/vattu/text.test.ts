import { describe, expect, it } from 'vitest'
import { codeKey, isSimilarProjectCode, requestNumberKey, requestPrefix, similarProjects, unitKey } from './text'
import type { VtProject } from './types'

describe('codeKey / unitKey (lower(btrim()))', () => {
  it('codeKey trailing space', () => {
    expect(codeKey('VT-0012 ')).toBe('vt-0012')
    expect(codeKey('  Ab1')).toBe('ab1')
  })

  it('composes decomposed Vietnamese before folding case', () => {
    expect(codeKey('Ðê')).toBe(codeKey('Ðê'))
    expect(unitKey(' Cái ')).toBe('cái')
    expect(unitKey('Bộ')).toBe(unitKey('bộ'))
  })
})

describe('requestNumberKey (number_key)', () => {
  it('trims, collapses whitespace and folds case', () => {
    expect(requestNumberKey('  2675-2026-YCDX-BB1   (CPP-TS  DVTH) ')).toBe('2675-2026-ycdx-bb1 (cpp-ts dvth)')
    expect(requestNumberKey('A\tB')).toBe('a b')
  })
})

describe('requestPrefix (B15)', () => {
  it('reads the NNNN-YYYY-YCDX prefix', () => {
    expect(requestPrefix('2675-2026-YCDX-BB1 (CPP-TS DVTH)')).toBe('2675-2026-YCDX')
    expect(requestPrefix(' 12-2025-ycdx')).toBe('12-2025-YCDX')
    expect(requestPrefix('YCDX-2675')).toBeNull()
    expect(requestPrefix('2675-26-YCDX')).toBeNull()
  })
})

describe('isSimilarProjectCode (C17)', () => {
  it('isSimilarProjectCode FEM1~FM1, FORMOSA4~F4, BB~BB1_CPPTS, LDV≁LQJK', () => {
    expect(isSimilarProjectCode('FEM1', 'FM1')).toBe(true)
    expect(isSimilarProjectCode('FM1', 'FEM1')).toBe(true)
    expect(isSimilarProjectCode('FORMOSA4', 'F4')).toBe(true)
    expect(isSimilarProjectCode('BB', 'BB1_CPPTS')).toBe(true)
    expect(isSimilarProjectCode('LDV', 'LQJK')).toBe(false)
  })

  it('is never similar to itself, case and punctuation aside', () => {
    expect(isSimilarProjectCode('bb1_cppts', 'BB1-CPPTS')).toBe(false)
    expect(isSimilarProjectCode('', 'BB')).toBe(false)
  })

  it('needs the same first letter and the same trailing digits', () => {
    expect(isSimilarProjectCode('FEM1', 'FM2')).toBe(false)
    expect(isSimilarProjectCode('FEM1', 'EM1')).toBe(false)
  })
})

describe('similarProjects', () => {
  it('keeps the projects whose code is similar', () => {
    const p = (code: string): VtProject => ({
      id: code, code, name: code, manager: null, startDate: null, endDate: null, active: true, phase: null,
    })
    expect(similarProjects('FEM1', [p('FM1'), p('FEM1'), p('LDV'), p('FEM')]).map((x) => x.code)).toEqual(['FM1', 'FEM'])
  })
})
