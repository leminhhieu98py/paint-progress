import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CategoryBadge } from './CategoryBadge'
import { CATEGORY_TONE, type CategoryValue } from './categoryTone'

const paint = (el: HTMLElement) => `${el.style.background}|${el.style.color}`

describe('CategoryBadge', () => {
  it.each(Object.keys(CATEGORY_TONE) as (keyof typeof CATEGORY_TONE)[])(
    'gives every %s value its own colour',
    (category) => {
      const values = Object.keys(CATEGORY_TONE[category]) as CategoryValue<typeof category>[]
      render(<>{values.map((v) => <CategoryBadge key={v} category={category} value={v} />)}</>)
      const paints = new Set(values.map((v) => paint(screen.getByText(v))))
      expect(paints.size).toBe(values.length)
    },
  )

  it('gives Visitor a tone of its own, not the grey of a hidden, retired or "Không" row (M15)', () => {
    render(<>
      <CategoryBadge category="role" value="Visitor" />
      <CategoryBadge category="accountStatus" value="Đã ẩn" />
      <CategoryBadge category="employeeStatus" value="Đã nghỉ" />
      <CategoryBadge category="counts" value="Không" />
    </>)
    const visitor = paint(screen.getByText('Visitor'))
    for (const off of ['Đã ẩn', 'Đã nghỉ', 'Không']) expect(paint(screen.getByText(off))).not.toBe(visitor)
  })

  it('renders the value as its label', () => {
    render(<CategoryBadge category="role" value="Visitor" />)
    expect(screen.getByText('Visitor')).toBeInTheDocument()
  })

  it('covers the fixed sets the screens show', () => {
    expect(Object.keys(CATEGORY_TONE.role)).toEqual(['Nhân viên', 'GS', 'Visitor', 'Thủ kho', 'Nhà thầu'])
    expect(Object.keys(CATEGORY_TONE.accountStatus)).toEqual(['Đang dùng', 'Đã khoá', 'Đã ẩn'])
    expect(Object.keys(CATEGORY_TONE.employeeStatus)).toEqual(['Đang làm', 'Đã nghỉ'])
    expect(Object.keys(CATEGORY_TONE.workKind)).toEqual(['Theo ô', 'Nhập tay'])
    expect(Object.keys(CATEGORY_TONE.counts)).toEqual(['Có', 'Không'])
    expect(Object.keys(CATEGORY_TONE.drawing)).toEqual(['Đã có', 'Chưa có'])
  })

  it('covers the Gói thầu sets, each tone as the contract gives it (GT-ROLE-7, contract §6.10)', () => {
    expect(CATEGORY_TONE.role['Nhà thầu']).toBe('gold')
    expect(CATEGORY_TONE.gtPackageStatus).toEqual({ 'Đang thi công': 'accent', 'Hoàn thành': 'ok' })
    expect(CATEGORY_TONE.gtItemMode).toEqual({ 'Theo zone': 'accent', 'Theo %': 'info' })
    expect(CATEGORY_TONE.gtContractorStatus).toEqual({ 'Đang hợp tác': 'ok', 'Ngưng hợp tác': 'off' })
    expect(CATEGORY_TONE.gtUndone).toEqual({ 'Đã hoàn tác': 'warn' })
    expect(CATEGORY_TONE.gtAuditOp).toEqual({ Thêm: 'ok', Sửa: 'info', Xoá: 'danger' })
  })
})

describe('CategoryBadge types', () => {
  it('accepts only the labels its category knows, so a renamed label is a type error', () => {
    // @ts-expect-error -- not a role label; a screen label renamed away from
    // the map would otherwise fall back to grey with nothing saying so.
    render(<CategoryBadge category="role" value="Quản trị" />)
    render(<CategoryBadge category="role" value="GS" />)
    expect(screen.getByText('GS')).toBeInTheDocument()
  })
})
