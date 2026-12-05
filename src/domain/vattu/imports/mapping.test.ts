import { describe, expect, it } from 'vitest'
import { project } from '../__fixtures__/context'
import { buildProjectMap, defaultMapping } from './mapping'

const PROJECTS = [project('FM1'), project('F4'), project('BB1_CPPTS')]

describe('defaultMapping', () => {
  it('creates every unknown code as an old project by default (C17), once per code', () => {
    expect(defaultMapping(['FEM1', 'FORMOSA4', 'fem1', 'BB', 'fm1'], PROJECTS)).toEqual({
      fem1: { create: true },
      formosa4: { create: true },
      bb: { create: true },
    })
  })
})

describe('buildProjectMap', () => {
  it('sends every unknown code with its chosen project, or null for "Tạo dự án cũ (Ngưng)"', () => {
    const map = buildProjectMap(['FEM1', 'FORMOSA4', 'BB', 'FM1', 'fem1'], {
      fem1: { projectId: 'p:FM1' },
      formosa4: { create: true },
    }, PROJECTS)
    expect(map).toEqual([
      { code: 'FEM1', projectId: 'p:FM1' },
      { code: 'FORMOSA4', projectId: null },
      { code: 'BB', projectId: null },
    ])
  })

  it('refuses a chosen project that no longer exists instead of creating one', () => {
    expect(() => buildProjectMap(['FEM1'], { fem1: { projectId: 'p:gone' } }, PROJECTS))
      .toThrow('Dự án đã chọn cho mã FEM1 không còn, hãy chọn lại')
  })
})
