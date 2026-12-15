import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp } from 'antd'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DAILY_RP, RP_DRAWINGS } from '../../../domain/goithau/__fixtures__/dailyRp'
import { GT_MSG } from '../../../domain/goithau/messages'
import { setViewport } from '../../../test/viewport'
import { PackageDataProvider } from './PackageDataProvider'
import { derivePackage, useGtPackage } from './usePackageData'

vi.mock('../../../auth/AuthProvider', () => ({
  useAuth: () => ({ profile: { id: 'u1', username: 'linh', fullName: 'Linh', role: 'admin', active: true } }),
}))
const loadPackageData = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/goithauApi/packages', () => ({ loadPackageData: (id: string) => loadPackageData(id) }))
const gtSignedUrls = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/goithauApi/storage', () => ({ gtSignedUrls: (paths: string[]) => gtSignedUrls(paths) }))

const ID = '6b1f0c1e-2a4d-4c55-9a51-0e2f2c7d9a10'

/** What a tab reads from the package context. */
function Probe() {
  const ctx = useGtPackage()
  return (
    <div>
      <button type="button" onClick={() => void ctx.reload()}>Tải lại</button>
      <span data-testid="code">{ctx.data.pkg.code}</span>
      <span data-testid="url">{ctx.urls[RP_DRAWINGS[0].id] ?? 'none'}</span>
      <span data-testid="nodes">{ctx.nodes.length}</span>
      <span data-testid="leaves">{ctx.leaves.size}</span>
    </div>
  )
}

function renderAt(id: string) {
  return render(
    <AntApp>
      <MemoryRouter initialEntries={[`/goi-thau/${id}`]}>
        <Routes>
          <Route path="/goi-thau/:packageId" element={<PackageDataProvider />}>
            <Route index element={<Probe />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AntApp>,
  )
}

beforeEach(() => {
  setViewport(1280)
  loadPackageData.mockReset()
  loadPackageData.mockResolvedValue(DAILY_RP)
  gtSignedUrls.mockReset()
  gtSignedUrls.mockImplementation(async (paths: string[]) => new Map(paths.map((p) => [p, `https://signed/${p}`])))
})

describe('derivePackage', () => {
  it('builds the item tree and every leaf\'s progress from the rows', () => {
    const { nodes, leaves } = derivePackage(DAILY_RP)
    expect(nodes.map((n) => n.stt)).toEqual(['1'])
    expect([...leaves.keys()].sort()).toEqual(
      DAILY_RP.items.filter((i) => i.mode !== null).map((i) => i.id).sort(),
    )
  })
})

describe('PackageDataProvider (contract §6.2)', () => {
  it('reads the package and signs every drawing image, then shows its pages', async () => {
    renderAt(ID)
    expect(await screen.findByTestId('code')).toHaveTextContent(DAILY_RP.pkg.code)
    expect(loadPackageData).toHaveBeenCalledWith(ID)
    const paths = RP_DRAWINGS.flatMap((d) => (d.imagePath === null ? [] : [d.imagePath]))
    expect(gtSignedUrls).toHaveBeenCalledWith(paths)
    expect(screen.getByTestId('url')).toHaveTextContent(`https://signed/${RP_DRAWINGS[0].imagePath}`)
    expect(screen.getByTestId('nodes')).toHaveTextContent('1')
    expect(Number(screen.getByTestId('leaves').textContent)).toBeGreaterThan(0)
  })

  it('reads again on reload, keeping the pages up meanwhile', async () => {
    renderAt(ID)
    await screen.findByTestId('code')
    loadPackageData.mockResolvedValue({ ...DAILY_RP, pkg: { ...DAILY_RP.pkg, code: 'MOI' } })
    await userEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
    await waitFor(() => expect(screen.getByTestId('code')).toHaveTextContent('MOI'))
    expect(loadPackageData).toHaveBeenCalledTimes(2)
  })

  it('says a failed refresh and keeps the pages up', async () => {
    renderAt(ID)
    await screen.findByTestId('code')
    loadPackageData.mockRejectedValue(new Error('Mất kết nối'))
    await userEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
    expect(await screen.findByText('Mất kết nối')).toBeInTheDocument()
    expect(screen.getByTestId('code')).toHaveTextContent(DAILY_RP.pkg.code)
  })

  it('shows the not-found page for a package that does not exist or cannot be read', async () => {
    loadPackageData.mockRejectedValue(new Error(GT_MSG.packageNotFound))
    renderAt(ID)
    expect(await screen.findByText('Không tìm thấy trang')).toBeInTheDocument()
    expect(screen.queryByTestId('code')).toBeNull()
  })

  it('shows the not-found page for an address that is no package id, without asking', async () => {
    renderAt('khong-phai-goi')
    expect(await screen.findByText('Không tìm thấy trang')).toBeInTheDocument()
    expect(loadPackageData).not.toHaveBeenCalled()
  })

  it('says a failed read as it is', async () => {
    loadPackageData.mockRejectedValue(new Error('Mất kết nối'))
    renderAt(ID)
    expect(await screen.findByText('Không tải được gói thầu')).toBeInTheDocument()
    expect(screen.getByText('Mất kết nối')).toBeInTheDocument()
  })

  it('keeps an unchanged drawing\'s URL across reloads and signs only new or moved images', async () => {
    let n = 0
    gtSignedUrls.mockImplementation(async (paths: string[]) => new Map(paths.map((p) => [p, `https://signed/${p}#${++n}`])))
    renderAt(ID)
    await screen.findByTestId('code')
    const first = screen.getByTestId('url').textContent
    const added = { ...RP_DRAWINGS[0], id: 'dr-2', seq: 2, imagePath: `${DAILY_RP.pkg.id}/dr-2.png` }
    loadPackageData.mockResolvedValue({ ...DAILY_RP, pkg: { ...DAILY_RP.pkg, code: 'MOI' }, drawings: [...RP_DRAWINGS, added] })
    await userEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
    await waitFor(() => expect(screen.getByTestId('code')).toHaveTextContent('MOI'))
    expect(screen.getByTestId('url')).toHaveTextContent(first as string)
    expect(gtSignedUrls).toHaveBeenCalledTimes(2)
    expect(gtSignedUrls).toHaveBeenLastCalledWith([added.imagePath])

    const moved = { ...RP_DRAWINGS[0], imagePath: `${DAILY_RP.pkg.id}/khac.png` }
    loadPackageData.mockResolvedValue({ ...DAILY_RP, pkg: { ...DAILY_RP.pkg, code: 'MOI2' }, drawings: [moved, added] })
    await userEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
    await waitFor(() => expect(screen.getByTestId('code')).toHaveTextContent('MOI2'))
    expect(gtSignedUrls).toHaveBeenLastCalledWith([moved.imagePath])
    expect(screen.getByTestId('url')).toHaveTextContent(`https://signed/${moved.imagePath}#3`)
  })

  it('signs a kept URL again once it is 50 minutes old', async () => {
    const t0 = Date.parse('2026-12-14T08:00:00Z')
    const now = vi.spyOn(Date, 'now').mockReturnValue(t0)
    try {
      let n = 0
      gtSignedUrls.mockImplementation(async (paths: string[]) => new Map(paths.map((p) => [p, `https://signed/${p}#${++n}`])))
      renderAt(ID)
      await screen.findByTestId('code')
      now.mockReturnValue(t0 + 49 * 60_000)
      await userEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
      await waitFor(() => expect(loadPackageData).toHaveBeenCalledTimes(2))
      expect(gtSignedUrls).toHaveBeenCalledTimes(1)
      now.mockReturnValue(t0 + 50 * 60_000)
      await userEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
      await waitFor(() =>
        expect(screen.getByTestId('url')).toHaveTextContent(`https://signed/${RP_DRAWINGS[0].imagePath}#2`))
      expect(gtSignedUrls).toHaveBeenCalledTimes(2)
    } finally {
      now.mockRestore()
    }
  })

  it('applies only the latest reload when an earlier one answers last', async () => {
    renderAt(ID)
    await screen.findByTestId('code')
    let answerOld: (d: unknown) => void = () => {}
    let answerNew: (d: unknown) => void = () => {}
    loadPackageData
      .mockImplementationOnce(() => new Promise((resolve) => { answerOld = resolve }))
      .mockImplementationOnce(() => new Promise((resolve) => { answerNew = resolve }))
    await userEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
    await userEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
    answerNew({ ...DAILY_RP, pkg: { ...DAILY_RP.pkg, code: 'MOI' } })
    await waitFor(() => expect(screen.getByTestId('code')).toHaveTextContent('MOI'))
    answerOld({ ...DAILY_RP, pkg: { ...DAILY_RP.pkg, code: 'CU' } })
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.getByTestId('code')).toHaveTextContent('MOI')
  })

  it('does not sign anything when no drawing has an image', async () => {
    loadPackageData.mockResolvedValue({ ...DAILY_RP, drawings: [] })
    renderAt(ID)
    await screen.findByTestId('code')
    await waitFor(() => expect(screen.getByTestId('url')).toHaveTextContent('none'))
    expect(gtSignedUrls).not.toHaveBeenCalled()
  })
})
