import { ArrowLeftOutlined, EllipsisOutlined, LogoutOutlined, MenuFoldOutlined, MenuUnfoldOutlined } from '@ant-design/icons'
import { Button, ConfigProvider, Drawer, Layout, Menu, Spin, Tooltip } from 'antd'
import { Suspense, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth, type Role } from '../../auth/AuthProvider'
import { ConsequenceModal } from '../../components/ConsequenceModal'
import { TypeScaleProvider } from '../../components/typeScale'
import { LOGIN_PATH } from '../../config'
import { countPackages } from '../../lib/goithauApi/packages'
import { initialsOf } from '../../lib/initials'
import { adminTheme, fieldTheme, fieldType, palette, space, type } from '../../theme'
import { FieldAccountTrigger } from '../gs/FieldAccountTrigger'
import { FIELD_SAFE_AREA_BOTTOM, FIELD_TAB_BAR_SPACE, useFieldPhone } from '../gs/fieldSections'
import { GtShellContext } from './gtShell'
import {
  GT_HREF, gtBackLink, gtMoreTabs, gtPackageIdOf, gtPhoneTabs, gtSectionOf, gtSectionsFor, gtSinglePackage, gtTabOf,
  type GtSection,
} from './gtSections'

const OPEN_WIDTH = 240
const COLLAPSED_WIDTH = 66
/** antd's lg: below it the sider starts collapsed, leaving the page its two columns (R8-OV-3). */
const SIDER_OPEN_FROM = '(min-width: 992px)'
/** The phone's top bar: a 48 px field control and 8 px either side, as FieldHeader. */
const TOP_BAR_HEIGHT = 64

const GT_ROLE_LABEL: Record<Role, string> = {
  admin: 'Quản trị viên',
  gs: 'GS',
  viewer: 'Visitor',
  storekeeper: 'Thủ kho',
  contractor: 'Nhà thầu',
}

const ellipsis: CSSProperties = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }

const sectionHref = (s: GtSection) => (s.path === '' ? GT_HREF : `${GT_HREF}/${s.path}`)

const pageFallback = <Spin style={{ display: 'block', margin: '25vh auto' }} />

type BackLink = { label: string; to: string } | null

/**
 * The phone's way back (R-NAV, GT-NAV-3): from inside a package, the list --
 * unless the caller is a contractor whose list is that one package; elsewhere,
 * the role's way out.
 */
function phoneBackLink(role: Role, inPackage: boolean, packageCount: number | null): BackLink {
  if (inPackage && !gtSinglePackage(role, packageCount)) return { label: 'Gói thầu', to: GT_HREF }
  return gtBackLink(role)
}

/**
 * The shell of `/goi-thau` (GT-NAV-1), VatTuLayout's model, one for every
 * role. From 768 px a left Sider on the admin theme and type scale: the way
 * back out (R-NAV) above the sections the role sees, the account and Đăng
 * xuất at its foot. Below 768 px the field's frame on the field theme (48 px
 * controls): a top bar with the way back, the page's title and the account,
 * and inside a package a bottom bar of its tabs (GT-NAV-4). Each page ends
 * itself with the copyright line (GtPage). How many packages the caller
 * reads is asked once here, for every page under it.
 */
export function GoiThauLayout() {
  const phone = useFieldPhone()
  const { profile } = useAuth()
  const role: Role = profile?.role ?? 'viewer'
  const { pathname } = useLocation()
  // A section the role cannot see is no section: its address shows the not-found page.
  const section = gtSectionsFor(role).find((s) => s.key === gtSectionOf(pathname)?.key)
  const packageId = gtPackageIdOf(pathname)
  const [pageTitle, setPageTitle] = useState<string | null>(null)
  const [packageCount, setPackageCount] = useState<number | null>(null)
  const [packageReady, setPackageReady] = useState(false)
  const shell = useMemo(() => ({ setTitle: setPageTitle, packageCount, setPackageReady }), [packageCount])

  useEffect(() => {
    let live = true
    countPackages().then(
      (n) => { if (live) setPackageCount(n) },
      // Unknown stays unknown: the pages read their own lists and say what failed.
      () => {},
    )
    return () => {
      live = false
    }
  }, [])

  // Only under a package that was read: an unknown or unreadable id is the not-found page, no tabs.
  const tabBar = phone && packageId !== undefined && packageReady

  /*
    One tree on both sides of 768 px, as VatTuLayout: only the frame around
    the page changes and the page -- the content, always the second child --
    stays mounted.
  */
  return (
    <ConfigProvider theme={phone ? fieldTheme : adminTheme}>
      <TypeScaleProvider value={phone ? fieldType : type}>
        <Layout hasSider={!phone} style={{ minHeight: '100vh', paddingBottom: tabBar ? FIELD_TAB_BAR_SPACE : undefined }}>
          {phone
            ? (
              <GtTopBar
                title={pageTitle ?? section?.label ?? 'Gói thầu'}
                back={phoneBackLink(role, packageId !== undefined, packageCount)}
              />
            )
            : <GtSider role={role} section={section} back={gtBackLink(role)} />}
          <Layout.Content style={{ minWidth: 0, background: palette.bgApp, display: 'flex', flexDirection: 'column' }}>
            <GtShellContext.Provider value={shell}>
              <Suspense fallback={pageFallback}>
                <Outlet />
              </Suspense>
            </GtShellContext.Provider>
          </Layout.Content>
          {tabBar && <GtTabBar role={role} packageId={packageId as string} pathname={pathname} />}
        </Layout>
      </TypeScaleProvider>
    </ConfigProvider>
  )
}

/** The desktop's left rail: the way back, the sections, the account and Đăng xuất. */
function GtSider({ role, section, back }: { role: Role; section: GtSection | undefined; back: BackLink }) {
  const { profile, signOut } = useAuth()
  const navigate = useNavigate()
  // Only the first state: the reader's toggle rules afterwards, whatever the width.
  const [collapsed, setCollapsed] = useState(() => (
    typeof window.matchMedia === 'function' && !window.matchMedia(SIDER_OPEN_FROM).matches
  ))
  const [confirmingOut, setConfirmingOut] = useState(false)

  return (
    <>
      <Layout.Sider
        theme="light"
        width={OPEN_WIDTH}
        collapsedWidth={COLLAPSED_WIDTH}
        collapsed={collapsed}
        style={{
          borderRight: `1px solid ${palette.borderCard}`,
          position: 'sticky',
          top: 0,
          height: '100vh',
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <div
            style={
              collapsed
                ? { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 11, padding: '18px 0 14px' }
                : { display: 'flex', alignItems: 'center', gap: 11, padding: '20px 16px 16px' }
            }
          >
            <span style={{ width: 30, height: 30, borderRadius: 9, background: palette.accent, flex: 'none' }} />
            {!collapsed && (
              <span style={{ fontSize: 14, fontWeight: 600, letterSpacing: '-0.01em', lineHeight: 1.25, flex: 1, minWidth: 0 }}>
                Construction Management
              </span>
            )}
            <Button
              type="text"
              aria-label={collapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setCollapsed((v) => !v)}
            />
          </div>

          {back !== null && (
            <SiderLink to={back.to} label={back.label} icon={<ArrowLeftOutlined aria-hidden />} collapsed={collapsed} />
          )}

          <Menu
            mode="inline"
            inlineCollapsed={collapsed}
            selectedKeys={section ? [section.key] : []}
            style={{ borderInlineEnd: 0, padding: collapsed ? '4px 0' : '4px 12px', overflowY: 'auto' }}
            items={gtSectionsFor(role).map((s) => {
              const Icon = s.icon
              return { key: s.key, icon: <Icon />, label: <Link to={sectionHref(s)}>{s.label}</Link> }
            })}
          />

          <div
            style={
              collapsed
                ? {
                  marginTop: 'auto',
                  padding: '14px 0 16px',
                  borderTop: `1px solid ${palette.borderCard}`,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 10,
                }
                : {
                  marginTop: 'auto',
                  padding: '14px 16px 16px',
                  borderTop: `1px solid ${palette.borderCard}`,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 11,
                }
            }
          >
            <span
              style={{
                width: 34,
                height: 34,
                borderRadius: 10,
                background: palette.accent,
                color: '#fff',
                ...type.micro,
                lineHeight: '34px',
                textAlign: 'center',
                flex: 'none',
              }}
            >
              {initialsOf(profile?.fullName ?? '')}
            </span>
            {!collapsed && (
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ ...type.bodyStrong, lineHeight: 1.3, ...ellipsis }}>{profile?.fullName}</div>
                <div style={{ ...type.caption, lineHeight: 1.3, color: palette.textTertiary, marginTop: 2 }}>
                  {GT_ROLE_LABEL[role]}
                </div>
              </div>
            )}
            <Tooltip title="Đăng xuất" placement="right">
              <Button aria-label="Đăng xuất" icon={<LogoutOutlined />} onClick={() => setConfirmingOut(true)} />
            </Tooltip>
          </div>
        </div>
      </Layout.Sider>

      <ConsequenceModal
        open={confirmingOut}
        tag="Xác nhận"
        title="Đăng xuất?"
        description="Phiên làm việc hiện tại kết thúc:"
        items={[{ label: profile?.fullName ?? '', meta: GT_ROLE_LABEL[role] }]}
        consequences={['Thay đổi chưa lưu ở màn đang mở bị mất']}
        okText="Vẫn đăng xuất"
        onCancel={() => setConfirmingOut(false)}
        onOk={() => void signOut().then(() => navigate(LOGIN_PATH, { replace: true }))}
      />
    </>
  )
}

/** A way out of Gói thầu in the rail, named by its label; a collapsed rail shows the icon and the label as a tooltip. */
function SiderLink({ to, label, icon, collapsed }: { to: string; label: string; icon: ReactNode; collapsed: boolean }) {
  return (
    <Tooltip title={collapsed ? label : undefined} placement="right">
      <Link
        to={to}
        aria-label={label}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: collapsed ? 'center' : 'flex-start',
          gap: space.sm,
          margin: collapsed ? '0 0 4px' : '0 12px 4px',
          padding: collapsed ? '8px 0' : '8px 12px',
          ...type.body,
          color: palette.textSecondary,
          textDecoration: 'none',
        }}
      >
        {icon}
        {!collapsed && label}
      </Link>
    </Tooltip>
  )
}

/** One item of the bottom bar: icon over label, the open tab marked by colour and a top rule (GS-06). */
function tabStyle(active: boolean): CSSProperties {
  return {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    padding: 0,
    // The "Thêm" item is a button: no frame of its own, as VatTuLayout's.
    background: 'none',
    border: 0,
    cursor: 'pointer',
    textDecoration: 'none',
    whiteSpace: 'nowrap',
    ...type.caption,
    color: active ? palette.accent : palette.textSecondary,
    borderTop: `2px solid ${active ? palette.accent : 'transparent'}`,
  }
}

/** One link of the "Thêm" sheet: a 48 px row, the open tab in the accent. */
function sheetLinkStyle(active: boolean): CSSProperties {
  return {
    display: 'flex',
    alignItems: 'center',
    gap: space.md,
    minHeight: 48,
    paddingInline: space.xl,
    ...(active ? fieldType.bodyStrong : fieldType.body),
    color: active ? palette.accent : palette.text,
    textDecoration: 'none',
  }
}

/** The phone's top bar: the way back, the page's title, the account. */
function GtTopBar({ title, back }: { title: string; back: BackLink }) {
  return (
    <Layout.Header
      style={{
        background: palette.bgContainer,
        borderBottom: `1px solid ${palette.borderCard}`,
        display: 'flex',
        flexWrap: 'nowrap',
        alignItems: 'center',
        gap: space.sm,
        paddingInline: space.md,
        height: TOP_BAR_HEIGHT,
        lineHeight: 'normal',
        overflow: 'hidden',
      }}
    >
      {back !== null && (
        <Link
          to={back.to}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: space.xs,
            flex: 'none',
            ...fieldType.body,
            color: palette.accent,
            textDecoration: 'none',
          }}
        >
          <ArrowLeftOutlined aria-hidden />
          {back.label}
        </Link>
      )}
      <h1 style={{ ...type.pageTitle, ...ellipsis, margin: 0, minWidth: 0, color: palette.text }}>{title}</h1>
      <FieldAccountTrigger consequences={[]} />
    </Layout.Header>
  )
}

/**
 * The phone's bottom bar of a package's tabs (GT-NAV-5, R3-PHONE): the
 * role's four, then "Thêm" opening a bottom sheet of the other tabs the
 * role sees (R8-ROLE-3: no Lịch sử or Cấu hình but the admin's) -- the
 * VatTuLayout pattern. "Thêm" reads as the open page while one of those is.
 */
function GtTabBar({ role, packageId, pathname }: { role: Role; packageId: string; pathname: string }) {
  const [moreOpen, setMoreOpen] = useState(false)
  const open = gtTabOf(pathname)
  const rest = gtMoreTabs(role)
  const onRest = open !== undefined && rest.some((t) => t.key === open.key)
  const tabHref = (path: string) => `${GT_HREF}/${packageId}/${path}`

  return (
    <>
      <nav
        aria-label="Điều hướng"
        style={{
          position: 'fixed',
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 10,
          display: 'flex',
          height: FIELD_TAB_BAR_SPACE,
          paddingBottom: `calc(${FIELD_SAFE_AREA_BOTTOM})`,
          boxSizing: 'border-box',
          background: palette.bgContainer,
          borderTop: `1px solid ${palette.borderCard}`,
        }}
      >
        {gtPhoneTabs(role).map((t) => {
          if (t === 'more') {
            return (
              <button
                key="more"
                type="button"
                aria-haspopup="dialog"
                aria-expanded={moreOpen}
                aria-current={onRest ? 'page' : undefined}
                onClick={() => setMoreOpen(true)}
                style={tabStyle(onRest)}
              >
                <EllipsisOutlined aria-hidden style={{ fontSize: 20 }} />
                Thêm
              </button>
            )
          }
          const active = open?.key === t.key
          const Icon = t.icon
          return (
            <Link key={t.key} to={tabHref(t.path)} aria-current={active ? 'page' : undefined} style={tabStyle(active)}>
              <span aria-hidden style={{ fontSize: 20, lineHeight: 1 }}><Icon /></span>
              <span style={{ ...ellipsis, maxWidth: '100%' }}>{t.label}</span>
            </Link>
          )
        })}
      </nav>

      <Drawer
        title="Thêm"
        placement="bottom"
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        height="auto"
        destroyOnHidden
        styles={{
          content: { maxHeight: '80vh', display: 'flex', flexDirection: 'column' },
          body: {
            flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: `${space.sm}px 0`,
            paddingBottom: `calc(${space.lg}px + env(safe-area-inset-bottom, 0px))`,
          },
        }}
      >
        <nav aria-label="Các mục khác" style={{ display: 'flex', flexDirection: 'column' }}>
          {rest.map((t) => {
            const Icon = t.icon
            const active = open?.key === t.key
            return (
              <Link
                key={t.key}
                to={tabHref(t.path)}
                aria-current={active ? 'page' : undefined}
                onClick={() => setMoreOpen(false)}
                style={sheetLinkStyle(active)}
              >
                <span aria-hidden style={{ fontSize: 18, lineHeight: 1 }}><Icon /></span>
                {t.label}
              </Link>
            )
          })}
        </nav>
      </Drawer>
    </>
  )
}
