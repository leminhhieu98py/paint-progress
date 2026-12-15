import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { loadingEmpty } from './tableEmpty'

describe('loadingEmpty', () => {
  it('says nothing while the table loads: the spinner is the state, not "nothing here"', () => {
    expect(loadingEmpty(true, 'Chưa có dữ liệu')).toBe(' ')
  })

  it('is the table\'s own empty state once loaded', () => {
    const empty = createElement('span', null, 'Chưa có dữ liệu')
    expect(loadingEmpty(false, empty)).toBe(empty)
  })
})
